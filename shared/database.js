const initSqlJs = require('sql.js');
const bcrypt    = require('bcryptjs');
const fs        = require('fs');
const path      = require('path');

const DB_PATH = path.join(__dirname, '..', 'database.sqlite.json');
let SQL = null, db = null;

async function initDB() {
  SQL = await initSqlJs();
  reload();
  createTables();
  seedAdmin();
  save();
  return db;
}

function reload() {
  if (!SQL) return;
  if (fs.existsSync(DB_PATH)) {
    const saved = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    db = new SQL.Database(Buffer.from(saved.db, 'base64'));
  } else {
    db = new SQL.Database();
  }
}

function save() {
  if (!db) return;
  fs.writeFileSync(DB_PATH, JSON.stringify({ db: Buffer.from(db.export()).toString('base64') }));
}

function qryUnsafe(sql, p=[]) {
  const res = db.exec(sql, p);
  if (!res.length) return [];
  const {columns,values} = res[0];
  return values.map(row => Object.fromEntries(columns.map((c,i)=>[c,row[i]])));
}

function createTables() {
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT DEFAULT 'customer',
    phone TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    name TEXT NOT NULL,
    vehicle_type TEXT NOT NULL,
    problem TEXT NOT NULL,
    location_text TEXT NOT NULL,
    latitude REAL DEFAULT 20.5937,
    longitude REAL DEFAULT 78.9629,
    urgency TEXT DEFAULT 'normal',
    status TEXT DEFAULT 'Pending',
    price REAL DEFAULT 300,
    estimated_time INTEGER DEFAULT 30,
    payment_status TEXT DEFAULT 'unpaid',
    payment_id TEXT,
    mechanic_lat REAL DEFAULT NULL,
    mechanic_lng REAL DEFAULT NULL,
    image_path TEXT DEFAULT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id)
  )`);

  // Migration-safe column additions
  const cols = qryUnsafe("PRAGMA table_info(requests)").map(c => c.name);
  if (!cols.includes('estimated_time')) db.run("ALTER TABLE requests ADD COLUMN estimated_time INTEGER DEFAULT 30");
  if (!cols.includes('mechanic_lat'))   db.run("ALTER TABLE requests ADD COLUMN mechanic_lat REAL DEFAULT NULL");
  if (!cols.includes('mechanic_lng'))   db.run("ALTER TABLE requests ADD COLUMN mechanic_lng REAL DEFAULT NULL");
  if (!cols.includes('image_path'))     db.run("ALTER TABLE requests ADD COLUMN image_path TEXT DEFAULT NULL");

  db.run(`CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL,
    user_id INTEGER,
    amount REAL NOT NULL,
    method TEXT NOT NULL,
    status TEXT DEFAULT 'success',
    transaction_id TEXT,
    upi_id TEXT,
    card_last4 TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (request_id) REFERENCES requests(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS ratings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER UNIQUE NOT NULL,
    user_id INTEGER,
    stars INTEGER NOT NULL CHECK(stars BETWEEN 1 AND 5),
    comment TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (request_id) REFERENCES requests(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    request_id INTEGER,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    read INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id)
  )`);
}

function seedAdmin() {
  const exists = qryUnsafe("SELECT id FROM users WHERE email='admin@quickmechanic.in'");
  if (!exists.length) {
    db.run(`INSERT INTO users (name,email,password,role,phone) VALUES (?,?,?,?,?)`,
      ['Admin','admin@quickmechanic.in',bcrypt.hashSync('admin123',10),'admin','+91-9800000000']);
    console.log('  ✅ Admin: admin@quickmechanic.in / admin123');
  }
}

function qry(sql, p=[]) {
  const res = db.exec(sql, p);
  if (!res.length) return [];
  const {columns,values} = res[0];
  return values.map(row => Object.fromEntries(columns.map((c,i)=>[c,row[i]])));
}

function read(sql, p=[]) { reload(); return qry(sql, p); }
function run(sql, p=[])  { db.run(sql, p); save(); }

// ── USERS ────────────────────────────────────────────────
function createUser({name,email,password,phone}) {
  reload();
  run(`INSERT INTO users (name,email,password,phone) VALUES (?,?,?,?)`,
    [name,email,bcrypt.hashSync(password,10),phone||'']);
  return read('SELECT * FROM users WHERE email=?',[email])[0];
}
function getUserByEmail(email) { return read('SELECT * FROM users WHERE email=?',[email])[0]||null; }
function getUserById(id)       { return read('SELECT * FROM users WHERE id=?',[id])[0]||null; }
function verifyPassword(p,h)   { return bcrypt.compareSync(p,h); }
function getAllUsers()          { return read('SELECT id,name,email,role,phone,created_at FROM users ORDER BY id DESC'); }

// ── SMART PRICING ────────────────────────────────────────
function priceFor(problem, urgency='normal', vehicle_type='Car') {
  const p = (problem||'').toLowerCase();
  let base = 300;
  if (p.includes('puncture')||p.includes('tyre')||p.includes('tire')||p.includes('flat')) base = 100;
  else if (p.includes('battery')||p.includes('charging'))       base = 500;
  else if (p.includes('brake')||p.includes('brakes'))           base = 400;
  else if (p.includes('engine')||p.includes('oil'))             base = 350;
  else if (p.includes('ac')||p.includes('air condition')||p.includes('cooling')) base = 800;
  else if (p.includes('clutch'))                                base = 600;
  else if (p.includes('suspension')||p.includes('shock'))       base = 550;

  const urgencyMult   = urgency === 'urgent' ? 1.5 : 1.0;
  const vehicleFactor = {'Bike':0.7,'Scooter':0.75,'Auto':0.85,'Car':1.0,'SUV':1.2,'Truck':1.5}[vehicle_type] || 1.0;
  return Math.round(base * urgencyMult * vehicleFactor);
}

function estimatedTime(problem, urgency='normal') {
  const p = (problem||'').toLowerCase();
  let base = 30;
  if (p.includes('puncture')||p.includes('flat'))   base = 20;
  else if (p.includes('battery'))                    base = 25;
  else if (p.includes('brake'))                      base = 45;
  else if (p.includes('engine')||p.includes('oil')) base = 60;
  else if (p.includes('ac')||p.includes('cooling')) base = 90;
  else if (p.includes('clutch'))                    base = 75;
  return urgency === 'urgent' ? Math.round(base * 0.7) : base;
}

// ── REQUESTS ─────────────────────────────────────────────
function createRequest({user_id,name,vehicle_type,problem,location_text,latitude,longitude,urgency,image_path}) {
  reload();
  const price = priceFor(problem, urgency, vehicle_type);
  const est   = estimatedTime(problem, urgency);
  const offset = 0.03 + Math.random() * 0.04;
  const mLat   = (parseFloat(latitude)||20.5937) + offset;
  const mLng   = (parseFloat(longitude)||78.9629) + offset;
  run(`INSERT INTO requests
    (user_id,name,vehicle_type,problem,location_text,latitude,longitude,urgency,price,estimated_time,mechanic_lat,mechanic_lng,image_path)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [user_id||null, name, vehicle_type, problem, location_text,
     parseFloat(latitude)||20.5937, parseFloat(longitude)||78.9629,
     urgency||'normal', price, est, mLat, mLng, image_path||null]);
  return read('SELECT * FROM requests ORDER BY id DESC LIMIT 1')[0];
}

function getAllRequests()        { return read(`SELECT r.*,u.email AS user_email,u.phone AS user_phone FROM requests r LEFT JOIN users u ON r.user_id=u.id ORDER BY r.id DESC`); }
function getRequestById(id)     { return read(`SELECT r.*,u.name AS user_name,u.email AS user_email,u.phone AS user_phone FROM requests r LEFT JOIN users u ON r.user_id=u.id WHERE r.id=?`,[id])[0]||null; }
function getRequestsByUser(uid) { return read('SELECT * FROM requests WHERE user_id=? ORDER BY id DESC',[uid]); }
function updateStatus(id,status){ reload(); run('UPDATE requests SET status=? WHERE id=?',[status,id]); }
function updateMechanicPos(id,lat,lng){ reload(); run('UPDATE requests SET mechanic_lat=?,mechanic_lng=? WHERE id=?',[lat,lng,id]); }

// ── PAYMENTS ─────────────────────────────────────────────
function createPayment({request_id,user_id,amount,method,upi_id,card_last4}) {
  reload();
  const txn = 'TXN'+Date.now()+Math.floor(Math.random()*9999).toString().padStart(4,'0');
  run(`INSERT INTO payments (request_id,user_id,amount,method,status,transaction_id,upi_id,card_last4) VALUES (?,?,?,?,'success',?,?,?)`,
    [request_id,user_id||null,amount,method,txn,upi_id||null,card_last4||null]);
  run('UPDATE requests SET payment_status=?,payment_id=? WHERE id=?',['paid',txn,request_id]);
  return read('SELECT * FROM payments WHERE transaction_id=?',[txn])[0];
}
function getPaymentByRequest(rid){ return read('SELECT * FROM payments WHERE request_id=? ORDER BY id DESC LIMIT 1',[rid])[0]||null; }
function getAllPayments()         { return read(`SELECT p.*,r.name,r.vehicle_type,r.problem FROM payments p JOIN requests r ON p.request_id=r.id ORDER BY p.id DESC`); }

// ── RATINGS ──────────────────────────────────────────────
function createRating({request_id,user_id,stars,comment}) {
  reload();
  run(`INSERT OR REPLACE INTO ratings (request_id,user_id,stars,comment) VALUES (?,?,?,?)`,
    [request_id,user_id||null,stars,comment||'']);
  return read('SELECT * FROM ratings WHERE request_id=?',[request_id])[0];
}
function getRatingByRequest(rid) { return read('SELECT * FROM ratings WHERE request_id=?',[rid])[0]||null; }
function getAllRatings()          { return read(`SELECT rt.*,r.name,r.vehicle_type,r.problem,u.name AS user_name FROM ratings rt JOIN requests r ON rt.request_id=r.id LEFT JOIN users u ON rt.user_id=u.id ORDER BY rt.id DESC`); }
function getAverageRating()      { return read("SELECT ROUND(AVG(stars),1) AS avg, COUNT(*) AS total FROM ratings")[0]; }

// ── NOTIFICATIONS ────────────────────────────────────────
function createNotification({user_id,request_id,type,title,message}) {
  reload();
  run(`INSERT INTO notifications (user_id,request_id,type,title,message) VALUES (?,?,?,?,?)`,
    [user_id,request_id||null,type,title,message]);
}
function getNotificationsByUser(uid) { return read('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 20',[uid]); }
function getUnreadCount(uid)         { return read("SELECT COUNT(*) AS c FROM notifications WHERE user_id=? AND read=0",[uid])[0]?.c||0; }
function markAllRead(uid)            { reload(); run('UPDATE notifications SET read=1 WHERE user_id=?',[uid]); }

// ── ANALYTICS ────────────────────────────────────────────
function getStats() {
  reload();
  return {
    total:      qry('SELECT COUNT(*) AS c FROM requests')[0].c,
    pending:    qry("SELECT COUNT(*) AS c FROM requests WHERE status='Pending'")[0].c,
    accepted:   qry("SELECT COUNT(*) AS c FROM requests WHERE status='Accepted'")[0].c,
    completed:  qry("SELECT COUNT(*) AS c FROM requests WHERE status='Completed'")[0].c,
    revenue:    qry("SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE status='success'")[0].s,
    users:      qry("SELECT COUNT(*) AS c FROM users WHERE role='customer'")[0].c,
    avg_rating: qry("SELECT ROUND(AVG(stars),1) AS r FROM ratings")[0].r || 0,
  };
}
function getTopIssues()      { return read(`SELECT problem, COUNT(*) AS count FROM requests GROUP BY problem ORDER BY count DESC LIMIT 8`); }
function getRevenueByDay()   { return read(`SELECT DATE(created_at) AS day, COALESCE(SUM(amount),0) AS revenue FROM payments WHERE status='success' GROUP BY DATE(created_at) ORDER BY day ASC LIMIT 14`); }
function getRequestTrend()   { return read(`SELECT DATE(created_at) AS day, COUNT(*) AS count FROM requests GROUP BY DATE(created_at) ORDER BY day ASC LIMIT 14`); }
function getVehicleBreakdown(){ return read(`SELECT vehicle_type, COUNT(*) AS count FROM requests GROUP BY vehicle_type ORDER BY count DESC`); }

module.exports = {
  initDB, save,
  createUser, getUserByEmail, getUserById, verifyPassword, getAllUsers,
  createRequest, getAllRequests, getRequestById, getRequestsByUser,
  updateStatus, updateMechanicPos, priceFor, estimatedTime,
  createPayment, getPaymentByRequest, getAllPayments,
  createRating, getRatingByRequest, getAllRatings, getAverageRating,
  createNotification, getNotificationsByUser, getUnreadCount, markAllRead,
  getStats, getTopIssues, getRevenueByDay, getRequestTrend, getVehicleBreakdown,
};
