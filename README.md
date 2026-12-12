# daily-rock

A personal platform for systematically listening to rock music, one song a day, starting from classic rock and expanding over time. Tracks ratings, notes, and listening history for each song; supports a read-only share link for friends.

Stack: Rust (Axum) on Cloudflare Workers + D1 for the backend, and a Next.js (PWA) static export for the frontend. In production one Cloudflare Worker serves both (see [Deploy](#deploy)).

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

## Deploy

Daily Rock ships as **one Cloudflare Worker named `daily-rock`** on its `*.workers.dev` address (free plan, no custom domain). The Worker serves the static frontend (`frontend/out`, from `next build`) and the Rust API at the same origin, so a single Cloudflare Access application on that hostname protects everything and the browser sends the Access cookie to `/api/*` without CORS. Why: [ADR 0007](docs/adr/0007-single-worker-static-export.md).

### One-time setup

1. **Sign in to Cloudflare**: `npx wrangler login` (from `frontend/`).
2. **Create the remote database tables** (the D1 database `daily_rock_db` is already in `backend/wrangler.toml`):

   ```bash
   cd backend
   npx wrangler d1 migrations apply daily_rock_db --remote
   ```

3. **Deploy** from `frontend/` (builds the export, then deploys the Worker with the assets; it also runs the Rust build):

   ```bash
   cd frontend
   npm run deploy
   ```

   Wrangler prints the address, `https://daily-rock.<your-subdomain>.workers.dev`.
4. **Put Cloudflare Access in front of it**: in the Zero Trust dashboard (Workers & Pages > `daily-rock` > Settings > Domains & Routes, enable Cloudflare Access on the `workers.dev` row), then add a policy that allows only your email. Copy the application's **Audience (AUD) tag** and your **team domain** (`<team>.cloudflareaccess.com`).
5. **Give the Worker those two values as secrets** (see [Cloudflare Access](#cloudflare-access); until they are set every API request answers `500`, so the data is never exposed):

   ```bash
   cd backend
   npx wrangler secret put ACCESS_TEAM_DOMAIN
   npx wrangler secret put ACCESS_AUD
   ```

   Never put `ACCESS_*` values in `wrangler.toml`, and never set `ACCESS_DISABLED` on the deployed Worker.

### Later deploys

Run `npm run deploy` from `frontend/` again. If the Rust code adds a migration, apply it first with the `d1 migrations apply ... --remote` command above.

> **Do not run `wrangler deploy` on its own** (for example from `backend/`). The frontend is attached with `--assets` on the command line, not in `wrangler.toml`, so a plain `wrangler deploy` uploads the API only and **removes the frontend** from the live Worker. Always deploy with `npm run deploy`. (`npx wrangler dev` in `backend/` still works for backend-only development.)

`--assets` is resolved against `--cwd` (`backend/`), which is why the path is `../frontend/out`.

> **Building on Windows:** Next 16.3 writes the static export's per-segment prefetch files (`out/history/__next.history/__PAGE__.txt`) with backslash paths, so the browser's prefetch for them answers `404` (see the Worker log). Navigation still works because the router falls back to the full page payload; a build on Linux (CI, WSL) produces the flat names the router asks for.

### Try the shipped build locally

```bash
cd frontend
npm run build
npx wrangler dev --cwd ../backend --assets ../frontend/out --port 3001
```

This is what CI runs the E2E tests against: the export and the API on one origin (with `ACCESS_DISABLED=true` in `backend/.dev.vars`).

## Service Worker

Production builds register a small hand-written service worker (`frontend/public/sw.js`) that caches the app shell and static assets, and keeps each History entry page (`/history/entry?id=<ratingId>`) after it has been opened. It never touches `/api/*` and is not registered under `npm run dev`. In production the Worker serves `sw.js` with `Cache-Control: no-cache` through `frontend/public/_headers`; `next dev` sets the same header in `next.config.ts`.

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

To run the full end-to-end integration tests (using Playwright, which automatically starts the servers). The backend needs `backend/.dev.vars` with `ACCESS_DISABLED=true` (see [Cloudflare Access](#cloudflare-access)):

```bash
cd frontend
npm run test:e2e
```

- **Locally** it starts `wrangler dev` on `:8787` and `next dev` on `:3001` (reusing them if already running).
- **With `CI=1`** it tests what ships: run `npm run build` first, then Playwright starts a single `wrangler dev` that serves `frontend/out` and the API on `:3001`. The PWA specs only run in this mode.
- Set `E2E_PORT` to use another port than `3001`.
