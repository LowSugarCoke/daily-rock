import { defineConfig, devices } from "@playwright/test";

// Port the app is served on. Override with E2E_PORT if 3001 is taken.
const port = Number(process.env.E2E_PORT ?? 3001);

/**
 * CI tests what ships: `npm run build` produces the static export in out/, and
 * one `wrangler dev` serves it together with the API on a single origin, like
 * the deployed Worker (see docs/adr/0007-single-worker-static-export.md).
 *
 * Locally, `wrangler dev` (API on :8787) and `next dev` (the app on :3001,
 * proxying /api to :8787) are started, so changes show up without a build.
 *
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testDir: "./e2e",
  /* The specs share one local database (api.spec rates the current daily selection,
     home.spec reads it), so run them one after the other. */
  fullyParallel: false,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: process.env.CI ? "github" : "list",
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: `http://localhost:${port}`,

    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },

  /* Configure projects for major browsers */
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],

  /* Run the servers before starting the tests */
  webServer: process.env.CI
    ? [
        {
          // frontend/out is built by `npm run build`. `--env web` is the
          // deploy configuration of backend/wrangler.toml, which attaches
          // ../frontend/out as static assets (with the app's 404 page).
          command: `npx wrangler dev --cwd ../backend --env web --port ${port}`,
          port,
          reuseExistingServer: false,
          timeout: 120000,
        },
      ]
    : [
        {
          command: "npx wrangler dev --cwd ../backend",
          port: 8787,
          reuseExistingServer: true,
          timeout: 120000,
        },
        {
          command: `npm run dev -- -p ${port}`,
          port,
          reuseExistingServer: true,
          timeout: 120000,
        },
      ],
});
