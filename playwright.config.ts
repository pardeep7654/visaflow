import "dotenv/config";
import os from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);
const MAIL_PORT = Number(process.env.E2E_MAIL_PORT ?? 3199);

/**
 * Optional: use an installed browser ("chrome" | "msedge") instead of the
 * bundled Chromium, e.g. when `playwright install` cannot download.
 */
function browserChannel() {
  return process.env.E2E_BROWSER_CHANNEL ? { channel: process.env.E2E_BROWSER_CHANNEL } : {};
}

/** All Playwright output lives outside the project folder. */
export const E2E_OUTPUT_DIR = path.join(os.tmpdir(), "visaflow-e2e");
export const MAIL_OUTBOX_DIR = path.join(E2E_OUTPUT_DIR, "mail-outbox");

/**
 * E2E runs against a PRODUCTION build (`next build` + `next start`) backed by
 * TEST_DATABASE_URL. The dev server's hot-reload machinery intermittently put
 * pages into reload loops under Playwright; a production server has no file
 * watcher or HMR, is deterministic, and tests the real production bundle.
 *
 * Email goes through the real Resend SDK, pointed at a local mock of the
 * Resend API (RESEND_BASE_URL — an official SDK setting) that writes each
 * message to MAIL_OUTBOX_DIR. E2E exercises the same email code path as production.
 */
export default defineConfig({
  testDir: "tests/e2e",
  outputDir: path.join(E2E_OUTPUT_DIR, "results"),
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], ...browserChannel() } }],
  webServer: [
    {
      command: "npx tsx tests/e2e/mock-email-server.ts",
      url: `http://localhost:${MAIL_PORT}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { E2E_MAIL_PORT: String(MAIL_PORT) },
    },
    {
      command: `npm run build && npx next start --port ${PORT}`,
      url: `http://localhost:${PORT}/api/health`,
      // Always a fresh server: never test against a stale one.
      reuseExistingServer: false,
      timeout: 600_000,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        DATABASE_URL: process.env.TEST_DATABASE_URL ?? "",
        APP_URL: `http://localhost:${PORT}`,
        RESEND_API_KEY: "re_e2e_mock_key",
        RESEND_BASE_URL: `http://localhost:${MAIL_PORT}`,
        EMAIL_FROM: "VisaFlow E2E <no-reply@e2e.test>",
      },
    },
  ],
});
