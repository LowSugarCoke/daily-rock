# daily-rock

A personal platform for systematically listening to rock music, one song a day, through VH1's "100 Greatest Rock & Roll Songs" (2000) in chronological order, from 1954 to 1991 (see [ADR 0008](docs/adr/0008-vh1-100-greatest-catalog.md) and [the list](docs/catalog/vh1-100.md)). One new song unlocks per calendar day (America/Toronto midnight, DST-aware; a missed day is skipped, not banked; see [ADR 0009](docs/adr/0009-one-song-per-calendar-day.md)). Tracks ratings, notes, and listening history for each song; supports a read-only share link for friends.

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

The frontend is attached through the `web` environment of `backend/wrangler.toml` (`--env web`): it adds the `[assets]` block for `frontend/out` and the app's 404 page for unknown paths. Run every Wrangler command **from `frontend/`** with `--cwd ../backend`, as CI does.

### One-time setup

0. **Prerequisites**: Node.js 24 (the version in `frontend/.nvmrc`, which CI uses), the Rust toolchain (CI uses 1.96.0) with the WebAssembly target, and the frontend dependencies (this also installs Wrangler):

   ```bash
   rustup target add wasm32-unknown-unknown
   cd frontend
   npm ci
   ```

1. **Sign in to Cloudflare**: `npx wrangler login` (from `frontend/`).
2. **Create the remote database tables** (the D1 database `daily_rock_db` is already in `backend/wrangler.toml`):

   ```bash
   cd frontend
   npx wrangler d1 migrations apply daily_rock_db --remote --cwd ../backend
   ```

3. **Deploy** from `frontend/` on Linux, macOS, WSL or from the CI artifact (see [Where to build](#where-to-build)). This builds the export, then deploys the Worker with the assets; it also runs the Rust build:

   ```bash
   cd frontend
   npm run deploy
   # = next build && wrangler deploy --cwd ../backend --env web
   ```

   Wrangler prints the address, `https://daily-rock.<your-subdomain>.workers.dev`. Preview URLs are off (`preview_urls = false` in `wrangler.toml`), and `workers.dev` stays on.
4. **Put Cloudflare Access in front of it**: in the Cloudflare dashboard, open Workers & Pages > `daily-rock` > the **Access** tab ([Cloudflare's guide](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)), select **Protect this Worker behind Access**, choose **All traffic**, and under **Authentication policy** pick a policy that allows only you (**Cloudflare account**, which admits the members of your Cloudflare account, or an Access policy that allows your own email address). Then select **Apply Access**. The Worker-level setting covers `workers.dev` and any preview URL, so there is no second hostname left open. If you ever turn Preview URLs on, they must be behind Access too (the "All traffic" option does that).

   Then copy the application's **Audience (AUD) tag** from Zero Trust > Access > Applications (the application Cloudflare created for `daily-rock`), and note your **team domain**, `<team>.cloudflareaccess.com`.
5. **Give the Worker those two values as secrets**: `ACCESS_AUD` is the AUD tag and `ACCESS_TEAM_DOMAIN` is `<team>.cloudflareaccess.com` (see [Cloudflare Access](#cloudflare-access); until they are set every API request answers `500`, so the data is never exposed). Use `--env web`, as everywhere else:

   ```bash
   cd frontend
   npx wrangler secret put ACCESS_TEAM_DOMAIN --cwd ../backend --env web
   npx wrangler secret put ACCESS_AUD --cwd ../backend --env web
   ```

   Never put `ACCESS_*` values in `wrangler.toml`, and never set `ACCESS_DISABLED` on the deployed Worker.

### Later deploys

Run `npm run deploy` from `frontend/` again (Linux/macOS/WSL), or deploy a CI build (below). If the Rust code adds a migration, apply it first with the `d1 migrations apply ... --remote` command above. Migration 0005 replaces the whole song catalog with the VH1 list and moves existing ratings to the same songs' new ids (see [ADR 0008](docs/adr/0008-vh1-100-greatest-catalog.md)); apply it once, before deploying the matching build.

> **Always deploy with `--env web`.** The frontend assets are only part of that environment, so a plain `wrangler deploy` (for example from `backend/`) uploads the API only and **removes the frontend** from the live Worker. Wrangler warns when no environment is given; do not ignore it. (`npx wrangler dev` in `backend/` still works for backend-only development.)

`--cwd ../backend` makes Wrangler read `backend/wrangler.toml`, which is why the assets path in it is `../frontend/out`.

### Where to build

Next 16.3 on Windows writes the static export's per-segment prefetch files (`out/history/__next.history/__PAGE__.txt`) with backslash paths, so the browser's prefetch for them answers `404`. Navigation still works because the router falls back to the full page payload, but deploy a build made on Linux (CI, WSL), which produces the flat names the router asks for. Either:

- **Build and deploy on Linux/WSL/macOS**: `cd frontend && npm run deploy`, or
- **Deploy the CI build**: Frontend CI uploads the export as the `frontend-out` artifact (kept 7 days). Download the one for the commit you want and deploy it without rebuilding:

  From the repository root:

  ```bash
  rm -rf frontend/out   # PowerShell: Remove-Item -Recurse -Force frontend/out
  gh run download <run-id> -n frontend-out -D frontend/out --repo LowSugarCoke/daily-rock
  cd frontend
  npx wrangler deploy --cwd ../backend --env web
  ```

  (`gh run list --workflow CI --branch <branch>` finds the run id. This is `npm run deploy` without `next build`.)

### Try the shipped build locally

```bash
cd frontend
npm run build
npx wrangler dev --cwd ../backend --env web --port 3001
```

This is what CI runs the E2E tests against: the export and the API on one origin (with `ACCESS_DISABLED=true` in `backend/.dev.vars`). An unknown page such as `/nope` shows the app's 404 page, while `/api/*` always reaches the Rust Worker.

## Service Worker

Production builds register a small hand-written service worker (`frontend/public/sw.js`) that caches the app shell and static assets, and keeps each History entry page (`/history/entry?id=<ratingId>`) after it has been opened. It never touches `/api/*` and is not registered under `npm run dev`. In production the Worker serves `sw.js` with `Cache-Control: no-cache, no-store, must-revalidate` through `frontend/public/_headers`; `next dev` sets the same header in `next.config.ts`.

## iOS Home Screen top edge

iOS 26+ blurs the top of an installed Home Screen web app unless WebKit finds an opaque, full-width fixed/sticky element there ([#64](https://github.com/LowSugarCoke/daily-rock/issues/64), [rexdotsh/ios-pwa-top-blur](https://github.com/rexdotsh/ios-pwa-top-blur)). Keep the app header (AppShell) a full-width, opaque (ackground-color: var(--bg)), `position: sticky` bar with no ackdrop-filter on it or its ancestors, and never make ody a scroll container (use overflow-x: clip, not hidden/uto). src/ios-top-edge.test.ts and 2e/ios-top-edge.spec.ts guard this.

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
- **With `CI=1`** it tests what ships: run `npm run build` first, then Playwright starts a single `wrangler dev --env web` that serves `frontend/out` and the API on `:3001`. The PWA and static-export specs (404 page, caching headers, manifest link) only run in this mode.
- Set `E2E_PORT` to use another port than `3001`.
