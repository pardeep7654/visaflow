import "dotenv/config";
import os from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);
const MAIL_PORT = Number(process.env.E2E_MAIL_PORT ?? 3199);
const S3_PORT = Number(process.env.E2E_S3_PORT ?? 3198);
const WHATSAPP_PORT = Number(process.env.E2E_WHATSAPP_PORT ?? 3197);
const ANTHROPIC_PORT = Number(process.env.E2E_ANTHROPIC_PORT ?? 3196);
/** Shared with the notification spec (calls the cron endpoint like a scheduler would). */
export const E2E_CRON_SECRET = "e2e-cron-secret-0123456789abcdef";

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
export const WHATSAPP_OUTBOX_DIR = path.join(E2E_OUTPUT_DIR, "whatsapp-outbox");
export const AI_OUTBOX_DIR = path.join(E2E_OUTPUT_DIR, "ai-outbox");

/**
 * E2E runs against a PRODUCTION build (`next build` + `next start`) backed by
 * TEST_DATABASE_URL. The dev server's hot-reload machinery intermittently put
 * pages into reload loops under Playwright; a production server has no file
 * watcher or HMR, is deterministic, and tests the real production bundle.
 *
 * Email goes through the real Resend SDK, pointed at a local mock of the
 * Resend API (RESEND_BASE_URL — an official SDK setting) that writes each
 * message to MAIL_OUTBOX_DIR. E2E exercises the same email code path as production.
 *
 * Documents use the real S3 driver (STORAGE_DRIVER=s3) against a local
 * S3-compatible mock (tests/support/mock-s3.ts): presigned direct uploads from
 * the browser, signed downloads and expiry — the production storage path.
 *
 * WhatsApp uses the real Cloud API adapter against a local mock of the Graph
 * API (WHATSAPP_API_BASE_URL); nothing is ever sent to Meta. Notifications are
 * processed by calling the cron endpoint, exactly as a scheduler would.
 *
 * AI uses the real Anthropic SDK against a local mock of the Messages API
 * (ANTHROPIC_BASE_URL, an official SDK setting); nothing is sent to Anthropic.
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
      command: "npx tsx tests/e2e/mock-s3-server.ts",
      url: `http://localhost:${S3_PORT}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { E2E_S3_PORT: String(S3_PORT) },
    },
    {
      command: "npx tsx tests/e2e/mock-whatsapp-server.ts",
      url: `http://localhost:${WHATSAPP_PORT}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { E2E_WHATSAPP_PORT: String(WHATSAPP_PORT) },
    },
    {
      command: "npx tsx tests/e2e/mock-anthropic-server.ts",
      url: `http://localhost:${ANTHROPIC_PORT}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { E2E_ANTHROPIC_PORT: String(ANTHROPIC_PORT) },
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
        STORAGE_DRIVER: "s3",
        S3_BUCKET: "visaflow-e2e",
        S3_REGION: "us-east-1",
        S3_ENDPOINT: `http://127.0.0.1:${S3_PORT}`,
        S3_ACCESS_KEY_ID: "e2e-access-key",
        S3_SECRET_ACCESS_KEY: "e2e-secret-key",
        S3_FORCE_PATH_STYLE: "true",
        WHATSAPP_API_BASE_URL: `http://127.0.0.1:${WHATSAPP_PORT}`,
        WHATSAPP_SEND_ENABLED: "true",
        CRON_SECRET: E2E_CRON_SECRET,
        ANTHROPIC_API_KEY: "sk-ant-e2e-mock-key",
        ANTHROPIC_BASE_URL: `http://127.0.0.1:${ANTHROPIC_PORT}`,
      },
    },
  ],
});
