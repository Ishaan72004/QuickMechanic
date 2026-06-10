const express = require('express');
const router  = express.Router();
const db      = require('../../shared/database');

router.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/dashboard');
  res.render('auth/login', { error: null, next: req.query.next || '/dashboard' });
});
router.post('/login', (req, res) => {
  const { email, password, next } = req.body;
  const user = db.getUserByEmail(email);
  if (!user || !db.verifyPassword(password, user.password))
    return res.render('auth/login', { error: 'Invalid email or password.', next: next || '/dashboard' });
  if (user.role === 'admin')
    return res.render('auth/login', { error: 'Admins must login at localhost:3001', next: next || '/dashboard' });
  req.session.user = { id: user.id, name: user.name, email: user.email, role: user.role };
  res.redirect(next || '/dashboard');
});

router.get('/register', (req, res) => {
  if (req.session.user) return res.redirect('/dashboard');
  res.render('auth/register', { error: null });
});
router.post('/register', (req, res) => {
  const { name, email, password, confirm_password, phone } = req.body;
  if (!name || !email || !password) return res.render('auth/register', { error: 'All fields required.' });
  if (password !== confirm_password) return res.render('auth/register', { error: 'Passwords do not match.' });
  if (password.length < 6) return res.render('auth/register', { error: 'Password must be 6+ characters.' });
  if (db.getUserByEmail(email)) return res.render('auth/register', { error: 'Email already registered.' });
  try {
    const user = db.createUser({ name, email, password, phone });
    req.session.user = { id: user.id, name: user.name, email: user.email, role: user.role };
    res.redirect('/dashboard');
  } catch(e) { res.render('auth/register', { error: 'Registration failed. Try again.' }); }
});

router.get('/logout', (req, res) => req.session.destroy(() => res.redirect('/login')));
module.exports = router;
