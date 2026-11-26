import "dotenv/config";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);
/**
 * Optional: use an installed browser ("chrome" | "msedge") instead of the
 * bundled Chromium, e.g. when `playwright install` cannot download.
 */
function browserChannel() {
  return process.env.E2E_BROWSER_CHANNEL ? { channel: process.env.E2E_BROWSER_CHANNEL } : {};
}

export const MAIL_OUTBOX_DIR = path.resolve(__dirname, "test-results", "mail-outbox");

/**
 * E2E tests run against a dev server backed by TEST_DATABASE_URL.
 * Emails are written to MAIL_OUTBOX_DIR so tests can follow links.
 */
export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    {
      // Compiles every route once on the dev server before the real specs run.
      name: "warmup",
      testMatch: /warmup.setup.ts/,
      retries: 2,
      use: { ...devices["Desktop Chrome"], ...browserChannel() },
    },
    {
      name: "chromium",
      dependencies: ["warmup"],
      use: { ...devices["Desktop Chrome"], ...browserChannel() },
    },
  ],
  webServer: {
    command: `npx next dev --port ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    // Always start a fresh server unless explicitly asked: a stale dev server
    // (old code, interrupted runs) causes confusing failures.
    reuseExistingServer: process.env.E2E_REUSE_SERVER === "1",
    timeout: 180_000,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "",
      APP_URL: `http://localhost:${PORT}`,
      MAIL_OUTBOX_DIR,
      RESEND_API_KEY: "",
    },
  },
});
