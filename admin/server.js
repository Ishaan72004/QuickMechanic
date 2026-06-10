const express    = require('express');
const session    = require('express-session');
const path       = require('path');
const http       = require('http');
const { Server } = require('socket.io');
const db         = require('../shared/database');

const app    = express();
const server = http.createServer(app);
const io     = new Server(server, { cors: { origin: '*' } });

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/customer-uploads', express.static(path.join(__dirname, '..', 'customer', 'public', 'uploads')));
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('io', io);

app.use(session({
  name: 'qm_admin', secret: 'admin-secret-qm-2025',
  resave: false, saveUninitialized: false,
  cookie: { maxAge: 1000*60*60*24*7, httpOnly: true, sameSite: 'lax' },
}));

app.use((req, res, next) => {
  res.locals.user  = req.session.admin || null;
  res.locals.flash = req.session.flash || null;
  req.session.flash = null;
  next();
});

app.use('/', require('./routes/auth'));
app.use('/', require('./routes/pages'));
app.use((req, res) => res.status(404).render('404'));

// ── REPAIR TIMERS ─────────────────────────────────────────
// Tracks when a mechanic ARRIVED (proximity-based), then waits for the
// actual repair time before auto-completing
const arrivedAt     = {}; // requestId → timestamp when mechanic reached customer
const repairStarted = {}; // requestId → true once repair countdown began

// ── MAIN 10s TICK ─────────────────────────────────────────
setInterval(() => {
  try {
    const requests = db.getAllRequests();
    const now      = Date.now();

    requests.forEach(r => {
      // ── Pending → Accepted after 20s (quick demo accept) ──
      if (r.status === 'Pending') {
        const age = (now - new Date(r.created_at).getTime()) / 1000;
        if (age > 20) {
          db.updateStatus(r.id, 'Accepted');
          if (r.user_id) {
            db.createNotification({
              user_id: r.user_id, request_id: r.id, type: 'accepted',
              title: '🔧 Mechanic Accepted!',
              message: `Mechanic Rajesh Kumar accepted Request #${r.id} and is on the way!`,
            });
          }
          pushCustomerStatus(r.id, 'Accepted');
          console.log(`  ⚡ Auto-accepted #${r.id}`);
        }
      }

      // ── Accepted: check if mechanic has arrived (proximity < 0.002°) ──
      if (r.status === 'Accepted' && r.mechanic_lat != null) {
        const dLat = Math.abs(r.latitude  - r.mechanic_lat);
        const dLng = Math.abs(r.longitude - r.mechanic_lng);
        const dist  = Math.sqrt(dLat**2 + dLng**2);
        const arrived = dist < 0.002; // ~200m threshold

        if (arrived && !arrivedAt[r.id]) {
          arrivedAt[r.id] = now;
          console.log(`  🎯 Mechanic arrived at #${r.id} — repair countdown starts (20s)`);

          // Tell customer mechanic is REPAIRING now
          pushCustomerEvent(r.id, 'repair_started', {
            requestId: r.id,
            repairTime: 20, // 20s demo countdown
          });

          if (r.user_id) {
            db.createNotification({
              user_id: r.user_id, request_id: r.id, type: 'repair_started',
              title: '🔧 Repair In Progress!',
              message: `Rajesh Kumar has started repairing your ${r.vehicle_type}. Est. ~20 min.`,
            });
          }
        }

        // Auto-complete ONLY after mechanic has been repairing for estimated_time seconds
        // (using seconds as proxy for real minutes — keeps demo meaningful but not instant)
        if (arrivedAt[r.id] && !repairStarted[r.id]) {
          const repairSec = 20; // FIXED: 20s for all repairs in demo
          const elapsed   = (now - arrivedAt[r.id]) / 1000;
          if (elapsed >= repairSec) {
            repairStarted[r.id] = true;
            db.updateStatus(r.id, 'Completed');
            if (r.user_id) {
              db.createNotification({
                user_id: r.user_id, request_id: r.id, type: 'completed',
                title: '✅ Repair Completed!',
                message: `Your ${r.vehicle_type} has been repaired. Please pay ₹${r.price}.`,
              });
            }
            pushCustomerStatus(r.id, 'Completed');
            delete arrivedAt[r.id];
            console.log(`  ✅ Repair done on #${r.id} after ${Math.round(elapsed)}s`);
          } else {
            // Emit repair progress tick to customer via socket only (no DB notification)
            const pct = Math.round((elapsed / repairSec) * 100);
            pushRepairProgress(r.id, pct, Math.round(elapsed), repairSec);
          }
        }
      }

      // Cleanup stale entries
      if (r.status === 'Completed') {
        delete arrivedAt[r.id];
        delete repairStarted[r.id];
      }
    });

    // Push live dashboard to all admin sockets
    const stats = db.getStats();
    io.emit('dashboard_update', {
      requests: requests.slice(0, 20).map(r => ({
        id: r.id, name: r.name, vehicle_type: r.vehicle_type,
        problem: (r.problem||'').substring(0, 40),
        status: r.status, urgency: r.urgency, price: r.price,
        payment_status: r.payment_status, created_at: r.created_at,
      })),
      stats,
      activity: buildActivity(requests),
    });

  } catch(e) { console.error('Tick error:', e.message); }
}, 10000);

function buildActivity(requests) {
  return requests.slice(0, 5).map(r => ({
    id: r.id, name: r.name, vehicle_type: r.vehicle_type,
    status: r.status, urgency: r.urgency, created_at: r.created_at,
  }));
}

function pushCustomerStatus(requestId, status) {
  const body = JSON.stringify({ requestId: parseInt(requestId), status });
  const req  = http.request({
    hostname: 'localhost', port: 3000,
    path: '/api/internal/status-update', method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'x-internal-key': 'qm-internal-2025' },
  });
  req.on('error', () => {}); req.write(body); req.end();
}

function pushCustomerEvent(requestId, event, data) {
  const body = JSON.stringify({ requestId: parseInt(requestId), event, data });
  const req  = http.request({
    hostname: 'localhost', port: 3000,
    path: '/api/internal/event', method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'x-internal-key': 'qm-internal-2025' },
  });
  req.on('error', () => {}); req.write(body); req.end();
}

function pushRepairProgress(requestId, pct, elapsed, total) {
  const body = JSON.stringify({ requestId: parseInt(requestId), event: 'repair_progress', data: { requestId: parseInt(requestId), pct, elapsed, total } });
  const req  = http.request({
    hostname: 'localhost', port: 3000,
    path: '/api/internal/event', method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'x-internal-key': 'qm-internal-2025' },
  });
  req.on('error', () => {}); req.write(body); req.end();
}

app.set('pushCustomerStatusChange', pushCustomerStatus);

io.on('connection', socket => {
  socket.on('join_admin', () => socket.join('admins'));
});

db.initDB().then(() => {
  server.listen(3001, () => {
    console.log('🟣 Admin App     →  http://localhost:3001');
    console.log('   ⚡ Auto-accept: 20s | Repair: waits for arrival + est. time');
  });
}).catch(e => { console.error('DB Error:', e.message); process.exit(1); });
