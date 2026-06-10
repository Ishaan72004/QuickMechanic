const express = require('express');
const router  = express.Router();
const db      = require('../../shared/database');

router.get('/',       (req, res) => res.redirect('/dashboard'));
router.get('/login',  (req, res) => {
  if (req.session.admin) return res.redirect('/dashboard');
  res.render('login', { error: null });
});
router.post('/login', (req, res) => {
  const { email, password } = req.body;
  const user = db.getUserByEmail(email);
  if (!user || user.role !== 'admin' || !db.verifyPassword(password, user.password))
    return res.render('login', { error: 'Invalid admin credentials.' });
  req.session.admin = { id: user.id, name: user.name, email: user.email, role: 'admin' };
  res.redirect('/dashboard');
});
router.get('/logout', (req, res) => req.session.destroy(() => res.redirect('/login')));
module.exports = router;
