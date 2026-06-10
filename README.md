# 🔧 QuickMechanic

An Uber-style roadside vehicle repair platform that connects stranded vehicle owners with nearby mechanics through a GPS-enabled web application.

## 🚀 Features

**Customer App (Port 3000)**
- Register/login with secure authentication
- Submit GPS-based repair requests via interactive map
- Real-time repair status tracking (Pending → Accepted → Completed)
- Digital payment simulation (UPI, Card, Cash)
- Printable payment receipts
- MechBot — AI diagnostic chatbot for vehicle issues
- Live mechanic location tracking via WebSockets

**Admin/Mechanic App (Port 3001)**
- Separate mechanic dashboard
- Accept/manage incoming repair requests
- View customer location on map
- Update repair status in real-time

## 🛠️ Tech Stack

| Layer | Technology |
|-------|-----------|
| Backend | Node.js, Express.js |
| Frontend | EJS Templates, CSS, JavaScript |
| Database | SQL.js (SQLite in JavaScript) |
| Authentication | bcryptjs, express-session |
| Maps | Leaflet.js + OpenStreetMap |
| Real-time | WebSockets (Socket.IO) |
| Architecture | Dual Server |

## ⚙️ Installation & Setup

```bash
# Clone the repo
git clone https://github.com/Ishaan72004/QuickMechanic.git
cd QuickMechanic

# Install dependencies
npm install

# Start both servers
node start.js
```

Then open:
- Customer App → http://localhost:3000
- Admin App → http://localhost:3001

## 🏗️ Architecture

QuickMechanic uses a **dual-server architecture** where the customer and admin apps run as separate Express servers on different ports, sharing a single SQLite database. Reload-on-read synchronization keeps data consistent between both apps without requiring a dedicated sync service.

Key design decisions:
- **Separate session cookies** (`qm_customer` and `qm_admin`) to prevent login conflicts between apps
- **Free GPS** using OpenStreetMap instead of paid Google Maps API
- **Pure JavaScript SQLite** (SQL.js) with no native compilation requirements

## 🧪 Testing

35 test cases executed covering:
- Authentication (register, login, logout)
- Repair request lifecycle
- Payment processing
- Map & GPS functionality
- Chatbot responses
- Database synchronization
- Admin operations

**Result: All 35 tests passing ✅**

## 📁 Project Structure

```
QuickMechanic/
├── customer/        # Customer-facing app (Port 3000)
├── admin/           # Admin/mechanic app (Port 3001)
├── shared/          # Shared database and utilities
├── start.js         # Launches both servers
└── package.json
```

## 🤝 Problem Solved

Traditional roadside repair services suffer from no centralized mechanic discovery, cash-only transactions, zero repair tracking, and poor workflow management. QuickMechanic addresses all of these through a single digital platform built entirely with free and open-source technologies.
