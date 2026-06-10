const express = require('express');
const router  = express.Router();
const db      = require('../../shared/database');

function auth(req, res, next) {
  if (!req.session.user) return res.redirect('/login?next=' + encodeURIComponent(req.path));
  next();
}

router.get('/',          (req, res) => res.render('home',  { stats: db.getStats() }));
router.get('/about',     (req, res) => res.render('about'));

router.get('/dashboard', auth, (req, res) => {
  const requests      = db.getRequestsByUser(req.session.user.id);
  const notifications = db.getNotificationsByUser(req.session.user.id);
  const unread        = db.getUnreadCount(req.session.user.id);
  res.render('dashboard', { requests, notifications, unread });
});

router.get('/request', auth, (req, res) => {
  res.render('request', { error: null });
});

router.post('/request', auth, (req, res) => {
  const upload = req.app.get('upload');
  upload.single('vehicle_image')(req, res, (err) => {
    const { name, vehicle_type, problem, location_text, urgency, latitude, longitude } = req.body;
    if (!name || !vehicle_type || !problem || !location_text)
      return res.render('request', { error: 'Please fill in all required fields.' });

    const image_path = req.file ? `/uploads/${req.file.filename}` : null;
    const r = db.createRequest({
      user_id: req.session.user.id, name, vehicle_type, problem,
      location_text, urgency, latitude, longitude, image_path,
    });

    // Create a welcome notification
    db.createNotification({
      user_id:    req.session.user.id,
      request_id: r.id,
      type:       'submitted',
      title:      '🔧 Request Submitted!',
      message:    `Your repair request #${r.id} has been submitted. A mechanic will accept soon.`,
    });

    res.redirect('/status/' + r.id);
  });
});

router.get('/status/:id', auth, (req, res) => {
  const request = db.getRequestById(req.params.id);
  if (!request) return res.status(404).render('404');
  if (request.user_id != req.session.user.id) return res.status(403).render('403');
  const payment = db.getPaymentByRequest(request.id);
  const rating  = db.getRatingByRequest(request.id);
  res.render('status', { request, payment, rating });
});

router.get('/payment-success/:id', auth, (req, res) => {
  const request = db.getRequestById(req.params.id);
  const payment = db.getPaymentByRequest(req.params.id);
  if (!request || !payment) return res.redirect('/dashboard');
  if (request.user_id != req.session.user.id) return res.status(403).render('403');
  res.render('payment-success', { request, payment, rating: db.getRatingByRequest(request.id) });
});

// ── RATING SUBMISSION ────────────────────────────────────
router.post('/rate/:id', auth, (req, res) => {
  const request = db.getRequestById(req.params.id);
  if (!request || request.user_id != req.session.user.id) return res.status(403).json({ error: 'Forbidden' });
  if (request.status !== 'Completed') return res.status(400).json({ error: 'Can only rate completed requests' });

  const stars   = parseInt(req.body.stars);
  const comment = (req.body.comment || '').substring(0, 300);
  if (isNaN(stars) || stars < 1 || stars > 5) return res.status(400).json({ error: 'Invalid rating' });

  db.createRating({ request_id: request.id, user_id: req.session.user.id, stars, comment });
  res.json({ success: true });
});

// ── NOTIFICATIONS MARK READ ──────────────────────────────
router.post('/notifications/read', auth, (req, res) => {
  db.markAllRead(req.session.user.id);
  res.json({ success: true });
});

module.exports = router;
