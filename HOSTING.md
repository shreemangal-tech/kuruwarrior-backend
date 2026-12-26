# Kurukshetra: Astra Duel — Unified Backend & P2P Relay Hosting Guide

Single Node.js 18+ server combining the **Authoritative Economy REST API** (`/api/*`) and the **Real-Time P2P WebSocket Duel Relay** (`/ws`).

## 1. Run Locally (PC / Laptop on Same Wi-Fi)
```bash
cd backend-server
npm install
npm start
```

Server starts at `http://0.0.0.0:41980` (WebSocket relay at `ws://0.0.0.0:41980/ws`).
- **Android Emulator**: Default URL in app is `http://10.0.2.2:41980`.
- **Real Android Phone (Same Wi-Fi)**: Find your PC IP (`ipconfig` / `ifconfig`, e.g. `192.168.1.12`), open **Shastragar -> Server & Daily**, enter `http://192.168.1.12:41980`, and tap **Connect & Sync**.

## 2. Free Cloud Hosting (Render.com — 2 Minutes)
1. Push `backend-server/` (or the whole repo) to GitHub.
2. Open [Render](https://dashboard.render.com/) -> **New +** -> **Web Service** (or **Blueprint** to auto-import `backend-server/render.yaml`).
3. Configure:
   - **Root Directory**: `backend-server`
   - **Build Command**: `npm install`
   - **Start Command**: `node server.js`
   - **Health Check Path**: `/health`
4. Copy your live HTTPS URL (e.g. `https://kurukshetra-astra-duel-api.onrender.com`) — the Android app automatically converts it to `wss://<your-app>.onrender.com/ws` for Online P2P duels.

## 3. Docker / VPS Deployment (Railway, Fly.io, DigitalOcean)
```bash
cd backend-server
docker build -t kuru-api .
docker run -d -p 41980:41980 -v $(pwd)/data:/app/data kuru-api
```

## 4. Endpoints & WebSocket Reference
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/health` | Server health, catalog counts & live P2P telemetry |
| `GET` | `/api/rooms/stats` | Active P2P duel rooms & peer status |
| `WS` | `/ws?room=XXXXX&role=host\|join` | Real-time P2P duel relay (`hello`, `matched`, `match_start`, `fire`, `split`, `shield`, `move`, `dhanush`, `rematch`) |
| `POST` | `/api/auth/guest` | Guest/Device login & Bearer token |
| `GET` | `/api/player/profile` | Wallet, stars, inventory, upgrades |
| `GET` | `/api/campaign/levels` | All 24 Kurukshetra Campaign stages |
| `POST` | `/api/campaign/complete` | Validate win/loss, award coins/gems/stars, unlock next stage |
| `GET` | `/api/shop/catalog` | All 28 Astras, Heroes, Upgrades, Daily rewards |
| `POST` | `/api/shop/buy-astra` | Buy 1x or 3x Astra charges (enforces unlock level & max carry) |
| `POST` | `/api/shop/buy-daily-deal` | Claim Guru Drona's Daily 40% OFF Astra deal |
| `POST` | `/api/battle/consume-astra` | Deduct 1 Astra charge on fire |
| `POST` | `/api/shop/unlock-hero` | Unlock Bhishma / Karna / Ashwatthama (Coins or `useGems: true`) |
| `POST` | `/api/shop/upgrade` | Permanent Bow / Armor / Tapas upgrade |
| `POST` | `/api/daily/claim` | Claim 7-day Daily Sankalp reward |
| `POST` | `/api/chest/open` | Open earned Divya Peti (Bronze / Swarna chest) |
| `POST` | `/api/missions/claim` | Claim daily mission reward (`win_2`, `headshot_3`, `astra_3`) |
| `GET` | `/api/leaderboard` | Top 20 Yoddhas by Campaign Stars |
