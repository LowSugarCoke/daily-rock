# daily-rock

A personal platform for systematically listening to rock music, one song a day, starting from classic rock and expanding over time. Tracks ratings, notes, and listening history for each song; supports a read-only share link for friends.

Stack: Rust (Axum) on Cloudflare Workers + D1 for the backend, Next.js (PWA) on Vercel for the frontend.

## Project Structure

- `frontend/` - Next.js (App Router, TypeScript, Vanilla CSS)
- `backend/` - Rust (Axum, Cloudflare Workers, `workers-rs` SDK)

## Local Development

To run the full stack locally:

### 1. Start the Rust Backend

The backend runs on Cloudflare Wrangler on port `8787` by default. The API checks a Cloudflare Access token on every request (see [Cloudflare Access](#cloudflare-access)), so for local development turn the check off first:

```bash
cd backend
cp .dev.vars.example .dev.vars   # sets ACCESS_DISABLED=true (git-ignored)
npx wrangler dev
```

Without `.dev.vars` every API request except `GET /api/health` answers `500`: the backend refuses to run unprotected.

### 2. Start the Next.js Frontend

The frontend runs on port `3000` by default. It proxies any `/api/*` requests to the local backend:

```bash
cd frontend
npm run dev
```

Visit [http://localhost:3000](http://localhost:3000) in your browser. The page will fetch `GET /api/health` from the backend and display the connection status dynamically.

## Cloudflare Access

Only the owner may read or write data. Cloudflare Access sits in front of the app and adds a signed token (the `Cf-Access-Jwt-Assertion` header) to every request. The backend checks that token on every `/api/*` route except `GET /api/health`, so the data stays private even if someone finds the Worker URL.

| Request | Answer |
| --- | --- |
| Valid token | The request goes on to the handler |
| No token, bad signature, wrong app, or expired token | `401` with the JSON body `"Unauthorized"` (the reason is never returned) |
| Cloudflare's public keys cannot be downloaded | `503` (the cause is logged) |
| Variables below missing | `500` (logged) |

The backend downloads Cloudflare's public keys from `https://<ACCESS_TEAM_DOMAIN>/cdn-cgi/access/certs` on the first request that needs them, keeps them in memory, and downloads them again when a token names a key it does not know (at most once every 30 seconds after a successful download, or every 10 seconds after a failed one).

### Variables

| Variable | Where | Meaning |
| --- | --- | --- |
| `ACCESS_TEAM_DOMAIN` | Worker variable | Your Access team domain, for example `dailyrock.cloudflareaccess.com` |
| `ACCESS_AUD` | Worker variable | The Application Audience (AUD) tag of the Access application, from the application's overview in the Zero Trust dashboard |
| `ACCESS_DISABLED` | `backend/.dev.vars` only | Exactly `true` turns the check off. For local development and CI; never set it on the deployed Worker |

The two `ACCESS_*` values are deliberately not in `wrangler.toml`: until the owner sets them on the deployed Worker (Cloudflare dashboard, or `npx wrangler secret put ACCESS_AUD`), every API request fails closed with `500` instead of running unprotected.

### Run locally

- **Without the check** (default for development): `cp backend/.dev.vars.example backend/.dev.vars`, which contains `ACCESS_DISABLED=true`. `.dev.vars` is git-ignored and wrangler never deploys it.
- **With the check**: remove `ACCESS_DISABLED` from `.dev.vars` and set `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`. Requests then need a real token, so use this only to confirm the setup; calling the API without one answers `401`.
- **CI** writes `ACCESS_DISABLED=true` into `backend/.dev.vars` before the E2E backend starts.

## Service Worker

Production builds register a small hand-written service worker (`frontend/public/sw.js`) that caches the app shell and static assets. It never touches `/api/*` and is not registered under `npm run dev`.

## Running Tests

We follow Test-Driven Development (TDD) across the entire stack.

### 1. Backend Tests

To run the Rust backend unit and integration tests:

```bash
cd backend
cargo test
```

### 2. Frontend Unit Tests

To run the Next.js unit tests (using Vitest + React Testing Library):

```bash
cd frontend
npm run test
```

### 3. End-to-End (E2E) Tests

To run the full end-to-end integration tests (using Playwright, which automatically spins up both the wrangler and Next.js servers). The backend needs `backend/.dev.vars` with `ACCESS_DISABLED=true` (see [Cloudflare Access](#cloudflare-access)):

```bash
cd frontend
npm run test:e2e
```
