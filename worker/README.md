# Mwathe persistent trading worker

This is the first backend foundation for moving Deriv market-feed ownership out of browser tabs.

## Runtime requirements

- A persistent Node.js worker host (not a serverless function that may be suspended).
- Redis with TLS enabled for production.
- Node.js 22 or newer.
- `REDIS_URL`.
- `SESSION_ENCRYPTION_KEY`: base64-encoded 32-byte key. Generate with `openssl rand -base64 32`.
- `ALLOWED_ORIGINS`: comma-separated exact HTTPS origins allowed to open the worker WebSocket (for example, the production app origin and the approved preview origin).

Deploy this directory as a background worker using the included Render Blueprint. Keep Redis private to the worker network where possible. Restrict the worker WebSocket endpoint with TLS and an application-level origin/access policy before production use.

## Current capabilities

- Maintains Deriv OTP/WebSocket connections after the browser UI disconnects.
- Requests history plus live tick subscriptions for the 13 configured volatility symbols.
- Reconnects with exponential backoff.
- Encrypts stored Deriv tokens at rest using AES-256-GCM.
- Stores resumable session metadata in Redis and restores feeds after worker restart.
- Exposes `GET /health` for process health.

## Important implementation boundary

This foundation moves feed ownership and session continuity to a persistent process. It does **not yet execute trades** and must not be presented as a production trading engine. The existing React systems still own strategy evaluation and order execution until their strategy/state transitions, proposal validation, purchase, settlement, recovery ledger and risk controls are migrated and tested in the worker. Do not enable unattended real-money execution based on this feed service alone.

Before production:
1. Add authenticated browser-to-worker session bootstrap/resume and persist the returned session credentials securely in the app.
2. Add per-account authorization, session revocation, origin restrictions, rate limits and audit logging.
3. Migrate each system's independent strategy and trade lifecycle without sharing or flattening its strategy rules.
4. Add durable idempotent order intents and settlement/recovery persistence; reconcile open contracts on reconnect.
5. Run demo-only integration and restart tests before enabling real accounts.
