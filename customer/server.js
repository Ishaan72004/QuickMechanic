const express    = require('express');
const session    = require('express-session');
const path       = require('path');
const http       = require('http');
const { Server } = require('socket.io');
const multer     = require('multer');
const fs         = require('fs');
const db         = require('../shared/database');

let fetchFn;
try { fetchFn = require('node-fetch'); } catch(e) { fetchFn = global.fetch; }

const app    = express();
const server = http.createServer(app);
const io     = new Server(server, { cors: { origin: '*' } });

const uploadsDir = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadsDir),
    filename:    (req, file, cb) => cb(null, `req_${Date.now()}${path.extname(file.originalname)}`),
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, ['image/jpeg','image/png','image/webp','image/gif'].includes(file.mimetype)),
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('upload', upload);
app.set('io', io);

app.use(session({
  name: 'qm_customer', secret: 'cust-secret-qm-2025',
  resave: false, saveUninitialized: false,
  cookie: { maxAge: 1000*60*60*24*30, httpOnly: true, sameSite: 'lax' },
}));

app.use((req, res, next) => {
  res.locals.user  = req.session.user  || null;
  res.locals.flash = req.session.flash || null;
  req.session.flash = null;
  next();
});

app.use('/',    require('./routes/auth'));
app.use('/',    require('./routes/payment'));
app.use('/',    require('./routes/pages'));
app.use('/api', require('./routes/api'));

io.on('connection', socket => {
  socket.on('join_request', id => socket.join(`request_${id}`));
  socket.on('disconnect', () => {});
});

// ── POLYLINE DECODER (OSRM/Google format, precision 5) ───
function decodePoly(encoded) {
  const pts = []; let idx=0, lat=0, lng=0;
  while (idx < encoded.length) {
    let shift=0, result=0, byte;
    do { byte = encoded.charCodeAt(idx++)-63; result |= (byte&0x1f)<<shift; shift+=5; } while (byte>=0x20);
    lat += (result&1) ? ~(result>>1) : result>>1;
    shift=result=0;
    do { byte = encoded.charCodeAt(idx++)-63; result |= (byte&0x1f)<<shift; shift+=5; } while (byte>=0x20);
    lng += (result&1) ? ~(result>>1) : result>>1;
    pts.push([lat/1e5, lng/1e5]);
  }
  return pts;
}

async function fetchRoute(fromLat, fromLng, toLat, toLng) {
  const url = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=polyline`;
  try {
    const res = await fetchFn(url, { timeout: 4000 });
    if (!res.ok) return null;
    const data = await res.json();
    if (data.code !== 'Ok' || !data.routes?.[0]) return null;
    return decodePoly(data.routes[0].geometry);
  } catch(e) { return null; }
}

// Linear interpolation fallback, dense enough for smooth animation
function straightRoute(fromLat, fromLng, toLat, toLng, steps=80) {
  const pts = [];
  for (let i=0; i<=steps; i++)
    pts.push([fromLat+(toLat-fromLat)*(i/steps), fromLng+(toLng-fromLng)*(i/steps)]);
  return pts;
}

// Ensure minimum point density for smooth animation
function ensureDensity(pts, minPts=60) {
  if (pts.length >= minPts) return pts;
  const out = [];
  for (let i=0; i<pts.length-1; i++) {
    const segs = Math.ceil(minPts/pts.length);
    for (let s=0; s<segs; s++)
      out.push([pts[i][0]+(pts[i+1][0]-pts[i][0])*(s/segs), pts[i][1]+(pts[i+1][1]-pts[i][1])*(s/segs)]);
  }
  out.push(pts[pts.length-1]);
  return out;
}

// ── ROUTE CACHE ───────────────────────────────────────────
const routeCache  = {}; // id → {points, step, totalPts}
const arrivedFired = new Set(); // ids that already got arrived:true emitted

// ── DEMO-SPEED GPS SIMULATION ─────────────────────────────
// 800ms interval × 7 steps/tick = ~60 steps in ~7 seconds
// Teacher sees mechanic zoom across the map in seconds!
setInterval(async () => {
  try {
    const active = db.getAllRequests().filter(r => r.status === 'Accepted');

    for (const r of active) {
      if (r.mechanic_lat == null) continue;

      if (!routeCache[r.id]) {
        const raw = await fetchRoute(r.mechanic_lat, r.mechanic_lng, r.latitude, r.longitude)
                  || straightRoute(r.mechanic_lat, r.mechanic_lng, r.latitude, r.longitude);
        const pts = ensureDensity(raw);
        routeCache[r.id] = { points: pts, step: 0, totalPts: pts.length };
        console.log(`  🗺️  #${r.id}: ${pts.length} pts → arrives in ~${Math.ceil(pts.length/7*0.8)}s`);
      }

      const cache = routeCache[r.id];

      if (cache.step >= cache.points.length - 1) {
        db.updateMechanicPos(r.id, r.latitude, r.longitude);
        // Only fire arrived event ONCE per request — prevents toast spam
        if (!arrivedFired.has(r.id)) {
          arrivedFired.add(r.id);
          io.to(`request_${r.id}`).emit('mechanic_moved', {
            requestId: r.id, lat: r.latitude, lng: r.longitude,
            arrived: true, distKm: '0.00', etaMin: 0,
            progress: 100, speedKmh: 0, routeRemaining: null,
          });
        }
        continue;
      }

      // 7 steps/tick normally, 10 for urgent — demo fast!
      const advance = r.urgency === 'urgent' ? 10 : 7;
      cache.step = Math.min(cache.step + advance, cache.points.length - 1);
      const [newLat, newLng] = cache.points[cache.step];

      db.updateMechanicPos(r.id, newLat, newLng);

      const dLat     = r.latitude - newLat;
      const dLng     = r.longitude - newLng;
      const distKm   = (Math.sqrt(dLat**2 + dLng**2) * 111).toFixed(2);
      const stepsLeft = cache.points.length - cache.step;
      const etaSec   = Math.round(stepsLeft * 0.8);   // real seconds
      const progress  = Math.round((cache.step / cache.points.length) * 100);
      const speedKmh  = Math.round(28 + Math.random() * 18); // 28-46 km/h display

      io.to(`request_${r.id}`).emit('mechanic_moved', {
        requestId: r.id, lat: newLat, lng: newLng,
        arrived: false, distKm, etaSec, etaMin: Math.ceil(etaSec/60),
        progress, speedKmh,
        routeRemaining: (cache.step % 3 === 0) ? cache.points.slice(cache.step) : null,
      });
    }

    // Cleanup
    Object.keys(routeCache).forEach(id => {
      const r = db.getRequestById(id);
      if (!r || r.status !== 'Accepted') {
        delete routeCache[id];
        arrivedFired.delete(parseInt(id));
      }
    });
  } catch(e) { /* silent */ }
}, 800);

app.use((req, res) => res.status(404).render('404'));

db.initDB().then(() => {
  server.listen(3000, () => {
    console.log('🟠 Customer App  →  http://localhost:3000');
    console.log('   🔌 Socket.IO + OSRM road tracking (DEMO SPEED: ~10s arrival)');
    console.log('   📁 Image uploads at /uploads/');
  });
}).catch(e => { console.error('DB Error:', e.message); process.exit(1); });
