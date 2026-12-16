import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { AI_OUTBOX_DIR, MAIL_OUTBOX_DIR, WHATSAPP_OUTBOX_DIR } from "../../playwright.config";
import { resetRateLimits } from "./helpers";

/**
 * Prepares TEST_DATABASE_URL for E2E: applies migrations and seeds the plan
 * catalogue (integration tests truncate this database, including plans).
 * Never touches DATABASE_URL.
 */
export default async function globalSetup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL must be set for E2E tests");
  const env = { ...process.env, DATABASE_URL: url };
  execSync("npx prisma migrate deploy", { stdio: "inherit", env });
  execSync("npx tsx prisma/seed.ts", { stdio: "inherit", env: { ...env, SEED_DEMO: "false" } });
  rmSync(MAIL_OUTBOX_DIR, { recursive: true, force: true });
  rmSync(WHATSAPP_OUTBOX_DIR, { recursive: true, force: true });
  rmSync(AI_OUTBOX_DIR, { recursive: true, force: true });
  await resetRateLimits();
}
