const express = require('express');
const router  = express.Router();
const db      = require('../../shared/database');

let fetchFn;
try { fetchFn = require('node-fetch'); } catch(e) { fetchFn = global.fetch; }

// ── ANTHROPIC API KEY ─────────────────────────────────────
// Load from: 1) env ANTHROPIC_API_KEY, 2) ../config.json, 3) set via /api/set-key
const fs   = require('fs');
const path = require('path');
let _apiKey = process.env.ANTHROPIC_API_KEY || '';

// Try loading from config file on startup
try {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '../../config.json'), 'utf8'));
  if (cfg.anthropicKey) _apiKey = cfg.anthropicKey;
} catch(e) {}

function getApiKey() { return _apiKey; }
function setApiKey(key) {
  _apiKey = key;
  try {
    fs.writeFileSync(path.join(__dirname, '../../config.json'), JSON.stringify({ anthropicKey: key }, null, 2));
  } catch(e) {}
}

// ══════════════════════════════════════════════════════════
// MECHBOT — SMART LOCAL ENGINE (free, no API, multi-turn)
// ══════════════════════════════════════════════════════════

// Price calculator
function calcPrice(problem, urgency, vehicle) {
  const p = (problem||'').toLowerCase();
  let base = 300;
  if (p.includes('puncture')||p.includes('tyre')||p.includes('flat')||p.includes('tire')) base = 100;
  else if (p.includes('battery')||p.includes('start')||p.includes('charging'))             base = 500;
  else if (p.includes('brake'))                                                              base = 400;
  else if (p.includes('engine')||p.includes('oil')||p.includes('overheat'))                base = 350;
  else if (p.includes('ac')||p.includes('cooling')||p.includes('air condition'))            base = 800;
  else if (p.includes('clutch'))                                                             base = 600;
  else if (p.includes('suspension')||p.includes('shock'))                                   base = 550;
  else if (p.includes('electrical')||p.includes('light')||p.includes('wiring'))             base = 400;
  else if (p.includes('fuel')||p.includes('petrol')||p.includes('diesel'))                  base = 350;
  const urgMult = urgency === 'urgent' ? 1.5 : 1.0;
  const vFactor = {Bike:0.7,Scooter:0.75,Auto:0.85,Car:1.0,SUV:1.2,Truck:1.5}[vehicle]||1.0;
  return Math.round(base * urgMult * vFactor);
}

function calcTime(problem) {
  const p = (problem||'').toLowerCase();
  if (p.includes('puncture')||p.includes('flat'))  return 20;
  if (p.includes('battery'))                         return 25;
  if (p.includes('brake'))                           return 45;
  if (p.includes('engine')||p.includes('oil'))      return 60;
  if (p.includes('ac'))                             return 90;
  if (p.includes('clutch'))                         return 75;
  return 30;
}

function detectCategory(msg) {
  const m = (msg||'').toLowerCase();
  if (m.includes('puncture')||m.includes('tyre')||m.includes('flat')||m.includes('tire'))   return 'puncture';
  if (m.includes('battery')||m.includes("won't start")||m.includes('wont start')||m.includes('not starting')||m.includes('dead')||m.includes('jump')) return 'battery';
  if (m.includes('brake')||m.includes('brakes')||m.includes('stopping'))                    return 'brakes';
  if (m.includes('overheat')||m.includes('temperature')||m.includes('radiator'))            return 'overheating';
  if (m.includes('engine')||m.includes('noise')||m.includes('vibrat')||m.includes('knock')) return 'engine';
  if (m.includes('oil')||m.includes('leak')||m.includes('fluid'))                           return 'oil';
  if (m.includes('ac ')||m.includes('a/c')||m.includes('cooling')||m.includes('air con')||m.includes('not cool')) return 'ac';
  if (m.includes('clutch')||m.includes('gear'))                                              return 'clutch';
  if (m.includes('electric')||m.includes('light')||m.includes('horn')||m.includes('wiring')) return 'electrical';
  if (m.includes('fuel')||m.includes('petrol')||m.includes('diesel')||m.includes('mileage')) return 'fuel';
  if (m.includes('suspension')||m.includes('shock')||m.includes('rough ride'))              return 'suspension';
  return null;
}

function detectVehicle(msg) {
  const m = (msg||'').toLowerCase();
  if (m.includes('scooter')||m.includes('activa')||m.includes('scooty')||m.includes('vespa'))  return 'Scooter';
  if (m.includes('bike')||m.includes('motorcycle')||m.includes('pulsar')||m.includes('bullet')||m.includes('yamaha')||m.includes('splendor')||m.includes('ktm')||m.includes('royal enfield')) return 'Bike';
  if (m.includes('auto')||m.includes('rickshaw')||m.includes('tuk'))                           return 'Auto';
  if (m.includes('suv')||m.includes('xuv')||m.includes('fortuner')||m.includes('creta')||m.includes('innova')||m.includes('safari')||m.includes('scorpio')||m.includes('harrier')) return 'SUV';
  if (m.includes('truck')||m.includes('lorry')||m.includes('commercial'))                      return 'Truck';
  if (m.includes('car')||m.includes('swift')||m.includes('sedan')||m.includes('hatchback')||m.includes('alto')||m.includes('wagonr')||m.includes('baleno')||m.includes('i20')||m.includes('nexon')||m.includes('maruti')||m.includes('hyundai')||m.includes('tata')) return 'Car';
  return null;
}

function detectUrgency(msg) {
  const m = (msg||'').toLowerCase();
  if (m.includes('urgent')||m.includes('emergency')||m.includes('asap')||m.includes('immediately')||m.includes('highway')||m.includes('stranded')||m.includes('stuck')) return 'urgent';
  return 'normal';
}

const followUpQ = {
  puncture:    'Is it **completely flat** or slowly losing air? Which tyre — front or rear?',
  battery:     'When you turn the key, does it **crank slowly** (rrr-rrr) or is it **completely silent**?',
  brakes:      'Is it **squealing**, **grinding**, or does the pedal feel **soft and spongy**?',
  overheating: 'Did it happen while **driving or stopped**? Is the temperature gauge in the red?',
  engine:      'Any **smoke**? What color — white, black, or blue? Any **knocking or rattling**?',
  oil:         'Is there a **puddle under the car**, or did your **oil warning light** turn on?',
  ac:          'Is it blowing **warm air** or **no airflow at all**? Any strange smell?',
  clutch:      'Is it **slipping** (revs go high but car moves slowly) or **hard/stiff to press**?',
  electrical:  'What exactly isn\'t working — **headlights, horn, windows**, or something else?',
  fuel:        'Is the engine **cutting out**, giving **low mileage**, or is there a **fuel smell**?',
  suspension:  'Does it **bounce excessively**, pull to **one side**, or make noise on bumps?',
};

const safetyWarning = {
  brakes:      '⚠️ **Do NOT drive** until brakes are fixed — serious safety risk!',
  overheating: '⚠️ **Turn off the engine now.** Do not open the radiator cap while hot!',
  oil:         '⚠️ **Stop driving** if the oil light is on — engine damage happens fast!',
  electrical:  '⚠️ If you smell **burning**, stop immediately to avoid fire.',
};

const diagText = {
  puncture:    'Tyre puncture — patch or replace depending on damage.',
  battery:     'Battery failure — jump-start or replacement.',
  brakes:      'Brake system issue — pad inspection and replacement if needed.',
  overheating: 'Cooling system — coolant, thermostat, or radiator check.',
  engine:      'Engine issue — diagnostic scan and inspection.',
  oil:         'Oil leak or low oil — immediate check and repair.',
  ac:          'AC system — gas refill, compressor or filter diagnosis.',
  clutch:      'Clutch wear — adjustment or replacement.',
  electrical:  'Electrical fault — fuse, wiring or component check.',
  fuel:        'Fuel system — injector, pump or filter check.',
  suspension:  'Suspension — shock absorber or linkage inspection.',
};

const basePrices = {puncture:100,battery:500,brakes:400,overheating:350,engine:350,oil:350,ac:800,clutch:600,electrical:400,fuel:350,suspension:550};

function buildDiagnosis(cat, vehicle, urgency) {
  const base   = basePrices[cat]||300;
  const vMult  = {Bike:0.7,Scooter:0.75,Auto:0.85,Car:1.0,SUV:1.2,Truck:1.5}[vehicle]||1.0;
  const uMult  = urgency==='urgent'?1.5:1.0;
  const total  = Math.round(base * vMult * uMult);
  const time   = calcTime(cat);
  const warn   = safetyWarning[cat] ? `\n\n${safetyWarning[cat]}` : '';
  const vLabel = vehicle||'Car';
  const uLabel = urgency==='urgent'?' × 1.5 (urgent)':'';

  return `**Diagnosis:** ${diagText[cat]||'General vehicle issue.'}${warn}

**Price Breakdown:**
Base ₹${base} × ${vMult} (${vLabel})${uLabel} = **₹${total}**

⏱️ **Repair time:** ~${time} minutes
🏍️ **Mechanic arrives:** 20–40 min after booking${urgency==='urgent'?'\n🔴 URGENT — priority dispatch activated!':''}

[Book a mechanic now →](/request) — Rajesh Kumar will be at your location! 🔧`;
}

function smartReply(message, history) {
  const msg = (message||'').trim();
  const m   = msg.toLowerCase();

  // Rebuild state from history
  let cat='', veh='', urg='normal', askedFollowUp=false, askedVehicle=false;
  history.forEach(h => {
    if (h.role==='user') {
      const c=detectCategory(h.content); if(c) cat=c;
      const v=detectVehicle(h.content);  if(v) veh=v;
      if(detectUrgency(h.content)==='urgent') urg='urgent';
    }
    if (h.role==='assistant') {
      const content = h.content||'';
      if (content.includes('Bike, Car')||content.includes('vehicle type')||content.includes('what type of vehicle')||content.includes('which vehicle')) askedVehicle=true;
      const fq = followUpQ[cat]||'';
      if (fq && content.includes(fq.substring(0,15))) askedFollowUp=true;
    }
  });
  const curCat = detectCategory(msg); if(curCat) cat=curCat;
  const curVeh = detectVehicle(msg);  if(curVeh) veh=curVeh;
  if(detectUrgency(msg)==='urgent') urg='urgent';

  // ── GREETINGS ──────────────────────────────────────────
  if (m.match(/^(hi|hello|hey|namaste|hii|helo|yo|sup|howdy)[\s!?.]*$/)) {
    return '👋 **Namaste!** I\'m MechBot — your vehicle repair expert.\n\nDescribe what\'s wrong with your vehicle and I\'ll **diagnose the issue**, give you a **price estimate**, and get a mechanic to you in 20–40 minutes! 🔧\n\nWhat\'s happening with your vehicle?';
  }

  // ── THANKS ────────────────────────────────────────────
  if (m.includes('thank')||m.includes('dhanyavad')||m.includes('shukriya')||m.match(/^ok(ay)?\.?$/)||m.match(/^great[!.]?$/)) {
    return '😊 Glad I could help! Drive safe. If you need anything else, just ask 🔧';
  }

  // ── BOOK / SEND MECHANIC ──────────────────────────────
  if ((m.includes('book')||m.includes('send mechanic')||m.includes('i want')||m.includes('let\'s go')||m.includes('fix it')||m.includes('yes book')||m.includes('proceed')) && !m.includes('?')) {
    const price = cat ? calcPrice(cat, urg, veh||'Car') : null;
    return `[🔧 Book Mechanic Now →](/request)\n\n${price?`Estimated: **₹${price}**\n\n`:''}Mechanic arrives in **20–40 min**. ${urg==='urgent'?'🔴 Select URGENT for priority!':''}`;
  }

  // ── TRACKING ─────────────────────────────────────────
  if (m.includes('status')||m.includes('track')||m.includes('where is')||m.includes('mechanic coming')||m.includes('how far')) {
    return '📍 Track your mechanic live on your **[Dashboard →](/dashboard)**\n\nYou\'ll see the mechanic\'s GPS location moving toward you on the map in real time!';
  }

  // ── PAYMENT ──────────────────────────────────────────
  if (m.includes('pay')||m.includes('payment')||m.includes('upi')||m.includes('gpay')||m.includes('phonepe')||m.includes('how to pay')||m.includes('cost me')) {
    return '💳 Pay **only after the repair is done** — not before!\n\n**Accepted:** 📱 UPI (GPay, PhonePe, Paytm, BHIM) · 💳 Card · 💵 Cash\n\nGo to your **[Dashboard →](/dashboard)** after the job to pay securely.';
  }

  // ── GENERAL PRICING ──────────────────────────────────
  if ((m.includes('price')||m.includes('cost')||m.includes('how much')||m.includes('rate')||m.includes('charge')||m.includes('fees')) && !cat) {
    return '💰 **QuickMechanic Prices:**\n\n🔧 Puncture — **₹100**\n🔋 Battery — **₹500**\n🛑 Brakes — **₹400**\n⚙️ Engine/Oil — **₹350**\n❄️ AC — **₹800**\n🔩 Clutch — **₹600**\n\n*+50% for urgent · SUV ×1.2 · Bike ×0.7*\n\nTell me your **problem + vehicle** for an exact quote!';
  }

  // ── SPECIFIC PRICING (have context) ──────────────────
  if ((m.includes('price')||m.includes('cost')||m.includes('how much')) && cat && veh) {
    return buildDiagnosis(cat, veh, urg);
  }

  // ── ETA ───────────────────────────────────────────────
  if (m.includes('how long')||m.includes('how fast')||m.includes('eta')||m.includes('arrive')||m.includes('wait')) {
    return '⏱️ **Mechanic arrives in 20–40 minutes** after booking.\n\nRepair times:\nPuncture 20min · Battery 25min · Brakes 45min · Engine 60min · AC 90min · Clutch 75min\n\n🔴 Urgent = priority dispatch + faster arrival!';
  }

  // ── EMERGENCY ────────────────────────────────────────
  if (m.includes('urgent')||m.includes('emergency')||m.includes('stranded')||m.includes('highway')||m.includes('stuck on road')||m.includes('side of road')) {
    urg = 'urgent';
    const price = cat ? calcPrice(cat, 'urgent', veh||'Car') : null;
    return `🚨 **Emergency!** We\'ll send a mechanic immediately.\n\n${price?`Urgent ${cat}: **₹${price}** (50% surcharge included)\n\n`:''  }[🔴 Book URGENT →](/request)\n\nSelect **"Urgent"** for priority dispatch — faster arrival guaranteed!`;
  }

  // ── HINGLISH ─────────────────────────────────────────
  if (m.includes('bhai')||m.includes('yaar')||m.includes('kya hai')||m.includes('kitna')||m.includes('karo')||m.includes('bhejo')||m.includes('kab aayega')) {
    if (cat && veh) return buildDiagnosis(cat, veh, urg);
    if (cat) return `${followUpQ[cat]||'Aur batao kya problem hai?'}\n\nAur vehicle kaunsa hai — Bike, Car, SUV? (price iske hisaab se hoga) 🔧`;
    return 'Haan bhai, bolo! Kya problem hai gaadi mein? Batao toh main price nikalta hoon aur mechanic bhejta hoon 💪';
  }

  // ── ABOUT SERVICE ─────────────────────────────────────
  if (m.includes('what do you')||m.includes('what can')||m.includes('services')||m.includes('what is quick')||m.includes('about')) {
    return '🚗 **QuickMechanic** fixes your vehicle **at your location** — home, office, or roadside!\n\n**Services:** Punctures · Battery · Brakes · Engine · Oil · AC · Clutch · Electrical · Suspension · and more\n\n**How it works:**\n1. Submit request with your location\n2. Mechanic accepts in ~20s\n3. Track mechanic live on map\n4. Repair done at your spot\n5. Pay after completion ✅';
  }

  // ── PROBLEM DETECTED — ask vehicle ───────────────────
  if (cat && !veh && !askedVehicle) {
    const q = followUpQ[cat]||'';
    return `${q ? q+'\n\n' : ''}Also — what type of vehicle? **Bike, Scooter, Car, SUV, Auto, or Truck?**`;
  }

  // ── PROBLEM + VEHICLE — ask diagnostic follow-up ─────
  if (cat && veh && !askedFollowUp && followUpQ[cat]) {
    return followUpQ[cat];
  }

  // ── HAVE FULL CONTEXT — give diagnosis ───────────────
  if (cat && veh) {
    return buildDiagnosis(cat, veh, urg);
  }

  // ── GOT VEHICLE ONLY ─────────────────────────────────
  if (curVeh && !cat) {
    return `Got it — a **${curVeh}**! 🔧 What\'s the problem? Describe what\'s happening and I\'ll give you a price estimate instantly.`;
  }

  // ── ANSWERED VEHICLE AFTER BEING ASKED ───────────────
  if (askedVehicle && curVeh && cat) {
    return buildDiagnosis(cat, curVeh, urg);
  }

  // ── FOLLOWUP ANSWER (user gave detail) ───────────────
  if (cat && veh && askedFollowUp) {
    return buildDiagnosis(cat, veh, urg);
  }

  // ── DEFAULT ───────────────────────────────────────────
  return '🤔 Tell me what\'s wrong with your vehicle and I\'ll diagnose it!\n\nExamples:\n*"My car battery is dead"*\n*"Puncture on my bike front tyre"*\n*"AC not cooling in my SUV"*\n*"Brakes making grinding sound"*';
}

function mdToHtml(text) {
  return text
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" style="color:#f97316;font-weight:600;text-decoration:underline;text-underline-offset:2px;">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/⚠️([^\n<]+)/g, '<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:6px 10px;margin:4px 0;font-size:0.88em;">⚠️ <strong>$1</strong></div>')
    .replace(/\n\n/g, '<br><br>')
    .replace(/\n/g, '<br>');
}

// ── CHAT ENDPOINT (FREE — no API needed) ─────────────────
router.post('/chat', (req, res) => {
  const { message, history = [] } = req.body;
  if (!message?.trim()) return res.json({ reply: 'Please describe your vehicle issue.' });
  const reply = smartReply(message.trim(), history.slice(-14));
  res.json({ reply: mdToHtml(reply) });
});


// ── POLL STATUS ──────────────────────────────────────────
router.get('/status/:id', (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: 'Unauthorized' });
  const r = db.getRequestById(req.params.id);
  if (!r) return res.status(404).json({ error: 'Not found' });
  if (r.user_id != req.session.user.id) return res.status(403).json({ error: 'Forbidden' });
  res.json({ status: r.status, payment_status: r.payment_status, mechanic_lat: r.mechanic_lat, mechanic_lng: r.mechanic_lng, price: r.price, estimated_time: r.estimated_time });
});

// ── PRICE PREVIEW ────────────────────────────────────────
router.get('/price-preview', (req, res) => {
  const { problem, urgency, vehicle_type } = req.query;
  res.json({ price: db.priceFor(problem||'', urgency||'normal', vehicle_type||'Car'), time: db.estimatedTime(problem||'', urgency||'normal') });
});

// ── NOTIFICATIONS ────────────────────────────────────────
router.get('/notifications', (req, res) => {
  if (!req.session.user) return res.status(401).json([]);
  res.json({ notifications: db.getNotificationsByUser(req.session.user.id), unread: db.getUnreadCount(req.session.user.id) });
});

// ── INTERNAL BRIDGE ──────────────────────────────────────
router.post('/internal/status-update', (req, res) => {
  if (req.headers['x-internal-key'] !== 'qm-internal-2025') return res.status(403).json({ error: 'Forbidden' });
  const { requestId, status } = req.body;
  const io = req.app.get('io');
  if (io) io.to(`request_${requestId}`).emit('status_changed', { requestId, status });
  res.json({ success: true });
});

// ── API KEY SETUP ENDPOINTS ──────────────────────────────

// Page to enter API key
router.get('/set-key-page', (req, res) => {
  const hasKey = !!getApiKey();
  const masked = hasKey ? 'sk-ant-***' + getApiKey().slice(-6) : '';
  res.send(`
    <!DOCTYPE html><html><head>
    <meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>MechBot API Key Setup</title>
    <link href="https://fonts.googleapis.com/css2?family=Sora:wght@600;800&family=DM+Sans:wght@400;600&display=swap" rel="stylesheet">
    <style>
      *{box-sizing:border-box;margin:0;padding:0}
      body{font-family:'DM Sans',sans-serif;background:#fafaf9;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;}
      .card{background:white;border-radius:20px;padding:40px;max-width:480px;width:100%;box-shadow:0 20px 60px rgba(0,0,0,0.1);}
      h1{font-family:'Sora',sans-serif;font-weight:800;font-size:1.4rem;color:#1c1917;margin-bottom:6px;}
      p{color:#78716c;font-size:0.88rem;margin-bottom:20px;line-height:1.6;}
      label{display:block;font-size:0.75rem;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#78716c;margin-bottom:6px;}
      input{width:100%;border:1.5px solid #e7e5e4;border-radius:10px;padding:11px 14px;font-size:0.9rem;font-family:'DM Sans',sans-serif;outline:none;color:#1c1917;margin-bottom:14px;}
      input:focus{border-color:#f97316;}
      button{width:100%;background:linear-gradient(135deg,#f97316,#ea580c);color:white;border:none;border-radius:10px;padding:13px;font-size:0.95rem;font-weight:700;cursor:pointer;font-family:'Sora',sans-serif;}
      button:hover{opacity:0.92;}
      .status{padding:10px 14px;border-radius:10px;font-size:0.82rem;font-weight:600;margin-bottom:16px;}
      .ok{background:#f0fdf4;border:1px solid #86efac;color:#166534;}
      .warn{background:#fef3c7;border:1px solid #fde68a;color:#92400e;}
      .step{background:#f5f5f4;border-radius:10px;padding:14px;margin-bottom:14px;font-size:0.82rem;color:#78716c;line-height:1.7;}
      code{background:#e7e5e4;padding:2px 6px;border-radius:4px;font-family:monospace;color:#1c1917;}
      a{color:#f97316;text-decoration:none;font-weight:600;}
    </style>
    </head><body>
    <div class="card">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:20px;">
        <div style="width:40px;height:40px;background:linear-gradient(135deg,#f97316,#ea580c);border-radius:10px;display:flex;align-items:center;justify-content:center;font-size:1.2rem;">🔧</div>
        <h1>MechBot API Key Setup</h1>
      </div>

      ${hasKey
        ? '<div class="status ok">✅ API key is configured: ' + masked + '</div>'
        : '<div class="status warn">⚠️ No API key set — MechBot running in offline fallback mode</div>'}

      <p>MechBot uses the <strong>Claude claude-haiku-4-5-20251001</strong> model by Anthropic.<br>
      Get your key at <a href="https://console.anthropic.com" target="_blank">console.anthropic.com</a> → API Keys.</p>

      <div class="step">
        <strong>Option A — Enter below (saves to config.json):</strong>
      </div>

      <form method="POST" action="/api/set-key">
        <label>Anthropic API Key</label>
        <input type="password" name="apiKey" placeholder="sk-ant-api03-..." autocomplete="off" required>
        <button type="submit">💾 Save & Activate Key</button>
      </form>

      <div class="step" style="margin-top:16px;">
        <strong>Option B — Environment variable (recommended):</strong><br>
        <code>ANTHROPIC_API_KEY=sk-ant-... npm start</code>
      </div>

      <div style="margin-top:16px;text-align:center;">
        <a href="/">← Back to QuickMechanic</a>
      </div>
    </div>
    </body></html>
  `);
});

// POST: save API key
router.post('/set-key', (req, res) => {
  const key = (req.body.apiKey || '').trim();
  if (!key.startsWith('sk-ant-')) {
    return res.send('<script>alert("Invalid key — must start with sk-ant-");history.back();</script>');
  }
  setApiKey(key);
  console.log('✅ Anthropic API key updated via web UI');
  res.send(`
    <html><head><meta http-equiv="refresh" content="2;url=/api/set-key-page">
    <style>body{font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;background:#f0fdf4;}</style>
    </head><body>
    <div style="text-align:center;">
      <div style="font-size:3rem;margin-bottom:12px;">✅</div>
      <h2 style="color:#166534;font-weight:700;">API Key Saved!</h2>
      <p style="color:#16a34a;margin-top:6px;">MechBot is now powered by Claude AI. Redirecting…</p>
    </div>
    </body></html>
  `);
});

module.exports = router;

// Internal: repair progress + events from admin server
router.post('/internal/event', (req, res) => {
  if (req.headers['x-internal-key'] !== 'qm-internal-2025') return res.status(403).json({ error: 'Forbidden' });
  const { requestId, event, data } = req.body;
  const io = req.app.get('io');
  if (io) io.to(`request_${requestId}`).emit(event, data);
  res.json({ success: true });
});
