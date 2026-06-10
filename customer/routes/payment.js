const express = require('express');
const router  = express.Router();
const db      = require('../../shared/database');

function auth(req, res, next) {
  if (!req.session.user) return res.redirect('/login?next=' + encodeURIComponent(req.path));
  next();
}

router.get('/pay/:id', auth, (req, res) => {
  const request = db.getRequestById(req.params.id);
  if (!request || request.user_id != req.session.user.id) return res.status(404).render('404');
  if (request.payment_status === 'paid') return res.redirect('/payment-success/' + request.id);
  if (request.status !== 'Completed') {
    req.session.flash = { type: 'error', msg: 'Payment is only available after the mechanic marks your repair as Completed.' };
    return res.redirect('/status/' + request.id);
  }
  res.render('payment', { request, error: null });
});

router.post('/pay/:id', auth, (req, res) => {
  const request = db.getRequestById(req.params.id);
  if (!request || request.user_id != req.session.user.id) return res.status(404).render('404');
  if (request.payment_status === 'paid') return res.redirect('/payment-success/' + request.id);
  if (request.status !== 'Completed') {
    req.session.flash = { type: 'error', msg: 'Repair must be completed before payment.' };
    return res.redirect('/status/' + request.id);
  }

  const { method, upi_id, card_number, card_name, card_expiry, card_cvv } = req.body;

  const renderErr = (msg) => res.render('payment', { request, error: msg });

  if (!method) return renderErr('Please select a payment method.');

  if (method === 'upi') {
    if (!upi_id || !upi_id.trim()) return renderErr('Please enter a valid UPI ID (e.g. name@upi).');
    const upiRegex = /^[a-zA-Z0-9._-]+@[a-zA-Z]{2,}$/;
    if (!upiRegex.test(upi_id.trim())) return renderErr('Invalid UPI ID. Example: yourname@gpay or 9876543210@paytm');
    db.createPayment({ request_id: request.id, user_id: req.session.user.id, amount: request.price, method: 'upi', upi_id: upi_id.trim(), card_last4: null });
    return res.redirect('/payment-success/' + request.id);
  }

  if (method === 'card') {
    const digits = (card_number || '').replace(/\s/g, '');
    if (!card_name || !card_name.trim()) return renderErr('Please enter the cardholder name.');
    if (digits.length < 16) return renderErr('Please enter a valid 16-digit card number.');
    if (!card_expiry || card_expiry.length < 5) return renderErr('Please enter a valid expiry date (MM/YY).');
    if (!card_cvv || card_cvv.length < 3) return renderErr('Please enter a valid CVV.');
    db.createPayment({ request_id: request.id, user_id: req.session.user.id, amount: request.price, method: 'card', upi_id: null, card_last4: digits.slice(-4) });
    return res.redirect('/payment-success/' + request.id);
  }

  if (method === 'cash') {
    db.createPayment({ request_id: request.id, user_id: req.session.user.id, amount: request.price, method: 'cash', upi_id: null, card_last4: null });
    return res.redirect('/payment-success/' + request.id);
  }

  return renderErr('Please select a valid payment method.');
});

module.exports = router;
