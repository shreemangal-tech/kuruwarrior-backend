# Backend audit remediation

## Current match-session behavior

The latest implementation adds `/api/match/start` and accepts campaign, quick-duel, and Matsya reward submissions with an owned, unexpired, single-use match token. The earlier statement below that these endpoints always return 409 is superseded: submissions without a valid session still return 409, while valid sessions permit payouts. Tokens do not prove that gameplay occurred or validate client-reported victory, score, health, or combat statistics. Independent gameplay validation remains necessary before treating these payouts as verified results.

The Docker image now includes the security and AdMob verification modules and installs dependencies with `npm ci`. The lockfile includes PostgreSQL and matches package version 4.0.0. Local tests do not establish production PostgreSQL or live AdMob readiness.

## Implemented

- Guest login requires a persisted, random installation credential. Only its SHA-256 digest is stored server-side; the digest is excluded from API responses. Registration is serialized, including PostgreSQL registration across instances.
- Public IDs cannot authenticate, leaderboard rows omit identity IDs, and room statistics omit room codes. An occupied WebSocket role cannot be replaced, including a waiting host. The legacy relay has the same occupied-role guard.
- Bearer sessions expire after 30 days, only three tokens are retained per account, and previously unowned legacy tokens no longer authenticate.
- Shop, stock, chest, daily and mission writes use row-locked transactions (per-player locks in JSON fallback), including concurrent duplicate-claim protection.
- Astra catalog values match Android's 28 entries. Default decks contain five Astras. Tactical charge purchases are rejected. Deals/chests cannot grant locked Mahastras. Swarna chests have an authoritative 12-gem price and decrement the correct chest count.
- Direct client ad claims grant zero. Verified AdMob callbacks require an allowed ad unit, a prepared nonce, a fresh signed timestamp, and an unused transaction. Settlement is atomic, capped at 15/day and 3 gem ads/day; revive is exempt from the coin-ad cooldown.

## Local progress and legacy accounts

`KuruApiClient(context)` stores its installation secret and cloud identity in `kuru_cloud_auth_v2`, separate from the existing local gameplay save. It never deletes the local profile. A legacy cloud ID without an ownership credential cannot safely be claimed. The client creates a fresh cloud ID while retaining the local save. Existing legacy server data is retained for a future verified recovery process.

`POST /api/player/sync` stores an explicitly unverified offline backup and returns `{ok:true, offlineBackupSaved:true, authoritative:false}`. It does not mutate trusted coins, gems, inventory, progression, or trophies. Android must retain its local offline wallet rather than replacing it with the newly created server wallet. The backup is intentionally not exposed in public profile responses.

## SSV integration

1. Configure `ADMOB_REWARDED_AD_UNIT_IDS` as the comma-separated exact `ad_unit` values sent by Google. No IDs or secrets are fabricated by this change.
2. Register the deployed HTTPS callback `/api/ads/ssv` in AdMob.
3. Authenticate and call `POST /api/ads/prepare` with `placement` and optional `baseCoins`. Before showing the ad, set SDK SSV `userId` and `customData` to the returned values. `KuruApiClient.prepareAdReward()` exposes this operation. `MainActivity.showVerifiedRewardedAd` now performs this preparation for production builds, and `AdMobManager` applies both values before showing the rewarded ad. Debug test ads intentionally use local rewards without SSV preparation.
4. Google invokes `GET /api/ads/ssv`. The server verifies the original encoded query bytes with Node's standard ECDSA implementation and Google's HTTPS public keys. Keys are cached for six hours and refreshed on an unknown key ID. Callback transaction IDs and prepared nonces prevent duplicate settlement.

Without configured production ad units, preparation and callbacks return 503. Google callbacks and actual PostgreSQL operation have not been tested against production. Local signature tests use an ephemeral test key only.

Reference: [Google's rewarded SSV verification documentation](https://developers.google.com/admob/android/ssv).

## Remaining architecture/release blockers

- Client-reported campaign, quick-duel, Matsya and ranked results cannot prove a real match occurred. Those authoritative reward endpoints now return `409 UNVERIFIED_OFFLINE_RESULT` instead of minting farmable currency. Local offline gameplay and rewards remain local. A trusted server match lifecycle/result validator is still required before re-enabling cloud payouts or ranked progression. A client-created nonce alone does not provide that proof.
- Consequently full authoritative offline/server reward parity and cloud restore/merge need a versioned migration and verified ledger design. This change does not claim to provide them.
- Room occupancy is protected while connected. Authenticated, reserved-role reconnect tokens and authenticated ranked matchmaking are still needed for secure reconnect and ranked launch. A room code remains an invitation secret for joining an open slot.
- Production AdMob IDs, callback registration, live callback validation, release consent/configuration, and real-device ad/microphone testing are separate release requirements. Production client preparation wiring is implemented; its live callback behavior remains unverified.

## Verification

Run `node --test backend-server/test/*.test.js` from the repository root. Six test groups cover credentials/private data, original-byte ECDSA verification and tampering, duplicate/ad-cap settlement, stale/unprepared callbacks, exact Astra catalog parity, and an isolated HTTP/WebSocket server. Integration checks cover identity takeover attempts, bare-header rejection, forged sync/reward requests, concurrent daily claims, authoritative chest price/counts, strict chest eligibility, and waiting-host hijack rejection. Tests use a temporary local JSON database and never mutate production services.
