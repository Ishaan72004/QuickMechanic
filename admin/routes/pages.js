const express = require('express');
const router  = express.Router();
const db      = require('../../shared/database');

function admin(req, res, next) {
  if (!req.session.admin) return res.redirect('/login');
  res.locals.user = req.session.admin;
  next();
}
router.use(admin);

router.get('/dashboard', (req, res) => {
  res.render('dashboard', {
    requests:         db.getAllRequests(),
    stats:            db.getStats(),
    payments:         db.getAllPayments().slice(0, 8),
    ratings:          db.getAllRatings().slice(0, 6),
    topIssues:        db.getTopIssues(),
    revenueTrend:     db.getRevenueByDay(),
    requestTrend:     db.getRequestTrend(),
    vehicleBreakdown: db.getVehicleBreakdown(),
    avgRating:        db.getAverageRating(),
  });
});

router.get('/requests', (req, res) => {
  res.render('requests', { requests: db.getAllRequests() });
});

router.get('/request/:id', (req, res) => {
  const request = db.getRequestById(req.params.id);
  if (!request) return res.status(404).render('404');
  res.render('detail', {
    request,
    payment: db.getPaymentByRequest(request.id),
    rating:  db.getRatingByRequest(request.id),
  });
});

router.get('/users', (req, res) => {
  const users    = db.getAllUsers();
  const requests = db.getAllRequests();
  res.render('users', {
    users: users.map(u => ({ ...u, request_count: requests.filter(r => r.user_id == u.id).length })),
  });
});

router.get('/payments', (req, res) => {
  res.render('payments', { payments: db.getAllPayments() });
});

router.get('/ratings', (req, res) => {
  res.render('ratings', { ratings: db.getAllRatings(), avgRating: db.getAverageRating() });
});

// ── API: Live dashboard poll (backup for Socket.IO) ──────
router.get('/api/live', (req, res) => {
  res.json({
    requests: db.getAllRequests().slice(0, 20).map(r => ({
      id: r.id, name: r.name, vehicle_type: r.vehicle_type,
      problem: (r.problem||'').substring(0, 40),
      status: r.status, urgency: r.urgency, price: r.price,
      payment_status: r.payment_status, created_at: r.created_at,
    })),
    stats: db.getStats(),
    ts: Date.now(),
  });
});

// ── STATUS UPDATE ────────────────────────────────────────
router.post('/update-status', (req, res) => {
  const { id, status } = req.body;
  if (!id || !['Pending','Accepted','Completed'].includes(status))
    return res.status(400).json({ success: false, error: 'Invalid input' });

  const request = db.getRequestById(id);
  if (!request) return res.status(404).json({ success: false, error: 'Not found' });

  db.updateStatus(id, status);

  if (request.user_id) {
    if (status === 'Accepted') {
      db.createNotification({ user_id: request.user_id, request_id: id, type: 'accepted',
        title: '🔧 Mechanic Accepted!', message: `Mechanic is heading to you for Request #${id}.` });
    } else if (status === 'Completed') {
      db.createNotification({ user_id: request.user_id, request_id: id, type: 'completed',
        title: '✅ Repair Completed!', message: `Request #${id} done. Pay ₹${request.price}.` });
    }
  }

  // Push to customer via Socket.IO bridge
  const push = req.app.get('pushCustomerStatusChange');
  if (push) push(id, status);

  // Also push updated dashboard to all admin clients
  const io = req.app.get('io');
  if (io) {
    io.emit('dashboard_update', {
      requests: db.getAllRequests().slice(0, 20).map(r => ({
        id: r.id, name: r.name, vehicle_type: r.vehicle_type,
        problem: (r.problem||'').substring(0, 40),
        status: r.status, urgency: r.urgency, price: r.price,
        payment_status: r.payment_status, created_at: r.created_at,
      })),
      stats: db.getStats(),
    });
  }

  res.json({ success: true, id: parseInt(id), status });
});

module.exports = router;
