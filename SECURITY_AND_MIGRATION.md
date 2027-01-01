# Backend audit remediation

## Implemented

- Guest login requires a persisted, random installation credential. Only its SHA-256 digest is stored server-side; the digest is excluded from API responses. Registration is serialized, including PostgreSQL registration across instances.
- Public IDs cannot authenticate, leaderboard rows omit identity IDs, and room statistics omit room codes. An occupied WebSocket role cannot be replaced, including a waiting host. The legacy relay has the same occupied-role guard.
- Bearer sessions expire after 30 days, only three tokens are retained per account, and previously unowned legacy tokens no longer authenticate.
- Shop, stock, chest, daily and mission writes use row-locked transactions (per-player locks in JSON fallback), including concurrent duplicate-claim protection.
- Astra catalog values match Android's 28 entries. Default decks contain five Astras. All 28 Astras use finite stock; Normal Arrow remains unlimited and supports levels 1–5. Deals/chests cannot grant locked Astras. The ten-bow catalog supports purchasing and equipping owned bows. Swarna chests have an authoritative 12-gem price and decrement the correct chest count.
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
- Room occupancy and reconnect reservations use private per-role tokens. Authenticated ranked matchmaking and a trusted match validator are still required before ranked launch. A room code remains an invitation secret for joining an open slot.
- Production AdMob IDs, callback registration, live callback validation, release consent/configuration, and real-device ad/microphone testing are separate release requirements. Production client preparation wiring is implemented; its live callback behavior remains unverified.

## Verification

Run `npm test` from the backend repository root. Eight test groups cover credentials/private data, original-byte ECDSA verification and tampering, duplicate/ad-cap settlement, stale/unprepared callbacks, exact Astra catalog parity, and an isolated HTTP/WebSocket server. Integration checks cover identity takeover attempts, bare-header rejection, forged sync/reward requests, concurrent daily claims, authoritative chest price/counts, strict chest eligibility, and waiting-host hijack rejection. Tests use a temporary local JSON database and never mutate production services.

## Backend review — 2027-01-01

- Retained the V4.7.18 economy, five-Astra starter deck, bow purchasing/equipping, version 488 metadata, and 120-coin refill/shortfall rewards.
- Restored the AdMob unit-ID matcher, dependency lockfile (including PostgreSQL), and Docker runtime modules. Docker copies only the catalog and excludes local databases, environment files and Git history from its build context.
- Retained existing request/connection limits, profile normalization, token cleanup, certificate verification defaults and private session filtering.
- Request bodies are parsed before player locks are acquired. JSON fallback mutations now use a copy, so declined or failed transactions leave saved data unchanged and failed locks do not cause unhandled rejections.
- Both WebSocket handlers ignore null, array and primitive JSON messages. Integration coverage verifies both handlers still answer ping afterward.
- Executed: all eight tests passed, including isolated HTTP/WebSocket integration, JSON transaction rollback/concurrency, and Android Astra catalog parity. JavaScript syntax and Git whitespace checks passed.
- Not verified: live PostgreSQL, live AdMob callbacks, Railway deployment, or a Docker build (Docker daemon access was unavailable).

## Backend review — Android 4.8.3 (build 496)

- Updated version metadata, coin/gem prices and the complete 250-stage campaign. Campaign data is exported by executing the actual Android CampaignSagaCatalog with its stage model and difficulty enum. The old approximation differed in opponents, rewards and arc boundaries. Regenerate with powershell -File scripts/export-android-campaign.ps1; the exporter requires JDK 17 and cached Kotlin 2.1 compiler jars. The source fingerprint test detects changes to the Android campaign source when it is present.
- Supreme Mahastras require a cleared milestone, progression past the milestone, or existing stock, matching Android. Arriving at a milestone without clearing it does not unlock the Astra. Invalid catalog IDs and non-boolean useGems values return errors without changing the wallet.
- Restored prior database rollback, lock cleanup, TLS defaults, session filtering, token cleanup, bounded request handling, ad-unit matching, connection limits and Docker runtime files that had been overwritten. The PostgreSQL dependency remains in the lockfile, and Docker includes the exported campaign JSON.
- Reconnects reserve roles for 15 seconds. Every direct-room or matchmade player receives a private room_session packet containing room, role and reconnectToken. A rejoin must supply its own token through X-Room-Reconnect-Token (preferred) or reconnectToken in the WebSocket URL. The token is not sent to the rival or public statistics. Untokened rejoin=1 no longer bypasses occupancy checks. Intentional leave ends the room immediately; expired grace timers remove the abandoned room.
- Android compatibility requirement: the current OnlineRoomClient rejoin request does not retain/send this token. Initial joins remain supported; automatic reconnect will be rejected until the client handles room_session and returns its token. No Android files were changed or pushed by this backend review.
- Executed: all 11 Node tests passed, including failed-write rollback, HTTP/WebSocket integration, malformed messages, gem purchases, catalog/campaign checks, credentialed reconnects, unauthorized active/vacant-role attempts, matchmade token isolation, intentional departure and 15-second expiry.
- Not verified: a live PostgreSQL database, production AdMob callbacks, a Docker image build, Android reconnect integration, or Railway deployment. Offline match payouts still return UNVERIFIED_OFFLINE_RESULT; this review does not enable authoritative campaign/ranked rewards.
