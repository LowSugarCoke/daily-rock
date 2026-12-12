# 0007: One Worker Serves the Static Frontend and the API Behind One Access App

## Status
Accepted (2026-12-12).

## Context
Daily Rock is a single-owner app: only the owner may read or write data, enforced by Cloudflare Access plus the backend's own token check (`backend/src/access/`). The first plan was a Vercel frontend calling a separate Worker API, but the target is **Cloudflare's free plan with no custom domain**, so the only addresses are `*.workers.dev` hostnames:

- Cloudflare Access can protect a `workers.dev` hostname, but a Vercel site is not behind it, and without a zone of our own the frontend and the API cannot share a parent domain. Two origins would also need CORS and cookies sent across sites, and the Access cookie would not reach the API reliably.
- The frontend is client-only: every page fetches `/api/*` from the browser (history, daily selection, ratings). It has no server rendering, no server actions and no route handlers that need a Node runtime.

## Decision
Ship **one Cloudflare Worker, `daily-rock`, on `workers.dev`**, serving both the frontend and the API at the same origin, behind **one Access application** on that hostname.

- **Frontend as a static export.** `next.config.ts` is phase-aware: `next dev` keeps the `/api` rewrites to the local backend and the `sw.js` headers; production builds use `output: "export"` and `images.unoptimized` (there is no image optimizer without a Next server). The export lands in `frontend/out`.
- **Worker assets.** The export is attached with Workers Static Assets. Requests that match a file are answered from the assets; everything else, including `/api/*`, runs the Rust Worker. Static asset requests are free and unmetered, so the Worker only runs for API calls.
- **Assets are passed on the command line** (`wrangler deploy --assets ../frontend/out`, wrapped by `npm run deploy`), not in `wrangler.toml`. An `[assets]` block pointing at a directory that does not exist makes plain `wrangler dev` fail, which would break backend-only local development and the backend CI job. The cost: a bare `wrangler deploy` drops the frontend, which the README warns about.
- **No dynamic route.** A static export cannot prerender `/history/[ratingId]`, so an entry lives at `/history/entry?id=<ratingId>` (`useSearchParams` inside a Suspense boundary). The service worker treats `/history/entry` navigations as network-first and keeps each opened entry per full URL.
- **`sw.js` caching** is set by `frontend/public/_headers` (the Workers assets mechanism), since Next headers do not exist in an export.
- **Secrets.** `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` are Worker secrets, never in `wrangler.toml`. Until they are set the API fails closed with `500`.
- **CI tests what ships.** The E2E job builds the export and starts one `wrangler dev` serving `frontend/out` plus the API on one port. Local runs still use `wrangler dev` and `next dev` for fast feedback.

## Alternatives considered
- **Vercel for the frontend, Worker for the API:** two origins, no shared parent domain without a zone, and Vercel cannot sit behind Cloudflare Access. Rejected.
- **OpenNext (`@opennextjs/cloudflare`) to run Next on Workers:** adds an adapter and a Node-compat runtime layer, a bigger Worker bundle and a second build pipeline, to provide server features this client-only app does not use. It would also still need to be combined with the Rust API in one Worker or sit behind a second hostname. Rejected as unnecessary weight.
- **Cloudflare Pages with Functions:** Pages is a separate product on a `pages.dev` hostname; the API (a Rust Worker) would again be a second origin. Workers Static Assets gives the same static hosting inside the Worker we already have.

## Consequences
- One deploy, one origin, one Access policy; no CORS code and no cross-site cookies.
- Server-only Next features (rewrites, headers, image optimization, route handlers, dynamic routes without known params, server actions) cannot be used. If the app ever needs them, revisit this decision.
- The Worker script is the Rust API; the frontend is data uploaded next to it, so a frontend-only change still needs a full `npm run deploy` (the Rust build is cached).
- `next start` no longer applies; the shipped build is exercised with `wrangler dev --assets`.
