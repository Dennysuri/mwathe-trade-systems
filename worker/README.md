# Mwathe persistent trading worker

This is the first backend foundation for moving Deriv market-feed ownership out of browser tabs.

## Runtime requirements

- A persistent Node.js worker host (not a serverless function that may be suspended).
- Redis with TLS enabled for production.
- Node.js 22 or newer.
- `REDIS_URL`.
- `SESSION_ENCRYPTION_KEY`: base64-encoded 32-byte key. Generate with `openssl rand -base64 32`.
- `ALLOWED_ORIGINS`: comma-separated exact HTTPS origins allowed to open the worker WebSocket.
- `WORKER_BOOTSTRAP_SECRET`: random secret of at least 32 characters, shared only between the Vercel API environment and the worker.
- `WORKER_INTERNAL_URL`: public HTTPS base URL of the worker, configured only in the Vercel server environment.
- `DERIV_REDIRECT_URI`: exact registered HTTPS OAuth callback URL, e.g. `https://mwathe-trade-systems-gamma.vercel.app/callback`.

Deploy this directory as a background worker using the included Render Blueprint. Keep Redis private to the worker network where possible. Expose the worker only through HTTPS/WSS. Never expose `WORKER_BOOTSTRAP_SECRET` to browser code.

## Current capabilities

- Maintains Deriv OTP/WebSocket connections after the browser UI disconnects.
- Requests history plus live tick subscriptions for the 13 configured volatility symbols.
- Reconnects with exponential backoff.
- Encrypts stored Deriv tokens at rest using AES-256-GCM.
- Stores resumable session metadata in Redis and restores feeds after worker restart.
- Creates sessions only through a server-to-server bootstrap protected by a shared secret; the worker verifies the selected account against Deriv's authenticated accounts endpoint before storing it.
- Binds each session to the verified Deriv account ID; direct browser `session.start` token submission is rejected.
- Broadcasts historical tick batches separately from live tick updates.
- Exposes `GET /health` for process health.

## Important implementation boundary

This foundation moves feed ownership and session continuity to a persistent process. It does **not yet execute trades** and must not be presented as a production trading engine. The existing React systems still own strategy evaluation and order execution until their strategy/state transitions, proposal validation, purchase, settlement, recovery ledger and risk controls are migrated and tested in the worker. Do not enable unattended real-money execution based on this feed service alone.

Before enabling this path in the app:
1. Configure `WORKER_BOOTSTRAP_SECRET` on the worker and the same secret plus `WORKER_INTERNAL_URL` and `DERIV_REDIRECT_URI` in Vercel's server-only environment variables.
2. Migrate the frontend balance/account service to use the returned worker session and worker WebSocket. Do not store the Deriv OAuth access token in browser storage.
3. Persist the worker session key with an appropriate secure browser session strategy; it is a bearer credential.
4. Add rate limits and audit logging to the bootstrap endpoint and session operations.
5. Run demo-only authentication, 13-market history/live feed, disconnect/reconnect and worker restart tests before enabling real accounts.
6. Migrate each trading system independently; this worker currently does not execute trades.
