# Kurukshetra: Astra Duel — Unified PostgreSQL Backend & P2P Relay Hosting Guide

Single Node.js 18+ server combining the **PostgreSQL-Backed Economy REST API** (`/api/*`) and the **Real-Time P2P WebSocket Duel Relay** (`/ws`).
Monetization model: **Google Ads (AdMob) + Gameplay-Earned Points/Coins Only** (zero real-money backend purchases).

## 1. Railway Production Setup with PostgreSQL (Recommended — Scales to 1 Lakh+ Users)
1. Open your Railway Project (`kurukshetra-astra-duel-api-production`).
2. Click **+ New** → **Database** → **Add PostgreSQL**.
3. Open your Node.js Backend service → **Variables** → add:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}` (Railway auto-links this via Reference Variable).
4. Redeploy `backend-server/` (`npm install` installs `pg` + `ws`, `node server.js` auto-creates `players` & `auth_tokens` tables and leaderboard indexes on startup).
5. Verify by opening `https://kurukshetra-astra-duel-api-production.up.railway.app/health`:
   - Confirm `"storage": "postgresql"` and `"monetizationMode": "ads_and_gameplay_only"`.

*(Note: If you already had players in `data/db.json`, the server automatically imports them into PostgreSQL once on first boot if the `players` table is empty.)*

## 2. Run Locally (PC / Laptop — Zero Setup JSON Fallback)
```bash
cd backend-server
npm install
npm start
```
Without `DATABASE_URL`, the server automatically runs in local `data/db.json` fallback mode on `http://0.0.0.0:41980` (`ws://0.0.0.0:41980/ws`).

## 3. Optional Railway Environment Variables (Force/Soft App Updates)
- `MIN_VERSION_CODE` (default `400`) — forces Play Store update modal for older APKs
- `LATEST_VERSION_CODE` (default `496`) — shows optional update prompt
- `LATEST_VERSION_NAME` (default `4.8.3`)
- `MAINTENANCE_MODE` (`true` / `false`)
- `PG_POOL_MAX` (default `20` connections)

## 4. Endpoints & WebSocket Reference
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/health` | Server health, `storage` (`postgresql`), `monetizationMode`, live P2P stats |
| `GET` | `/api/app/version` | Android version check, force/soft update & maintenance flags |
| `GET` | `/api/rooms/stats` | Active P2P duel rooms & peer status |
| `WS` | `/ws?room=XXXXX&role=host\|join` | Real-time P2P duel relay & level-based matchmaking |
| `POST` | `/api/auth/guest` | Guest/Device login & Bearer token (stored in PostgreSQL `auth_tokens`) |
| `GET` | `/api/player/profile` | Gameplay-earned wallet, stars, inventory, upgrades |
| `POST` | `/api/player/sync` | Store an unverified offline backup; trusted wallet is unchanged |
| `POST` | `/api/campaign/complete` | Disabled pending trusted match validation (409) |
| `POST` | `/api/battle/quick-duel` | Disabled pending trusted match validation (409) |
| `POST` | `/api/battle/matsya` | Disabled pending trusted match validation (409) |
| `POST` | `/api/ads/reward` | Direct claims rejected (409); verified callbacks settle rewards |
| `POST` | `/api/shop/buy-astra` | Unlock 1x/3x Astra charges using gameplay-earned coins |
| `POST` | `/api/shop/unlock-hero` | Unlock heroes using gameplay-earned coins/gems |
| `POST` | `/api/shop/upgrade` | Permanent Bow / Armor / Tapas upgrade using gameplay-earned coins |
| `POST` | `/api/daily/claim` | Claim 7-day Daily Sankalp reward |
| `POST` | `/api/chest/open` | Open earned Divya Peti chest |
| `POST` | `/api/missions/claim` | Claim daily mission reward |
| `GET` | `/api/leaderboard` | Indexed Top 20 Yoddhas by Campaign Stars (instant at 1 Lakh+ users) |

For AdMob preparation/callback setup, reconnect token requirements, campaign regeneration and verification limits, see [SECURITY_AND_MIGRATION.md](SECURITY_AND_MIGRATION.md).
