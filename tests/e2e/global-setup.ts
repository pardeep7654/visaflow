import { execSync } from "node:child_process";

/**
 * Prepares TEST_DATABASE_URL for E2E: applies migrations and seeds the plan
 * catalogue (integration tests truncate this database, including plans).
 * Never touches DATABASE_URL.
 */
export default function globalSetup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL must be set for E2E tests");
  const env = { ...process.env, DATABASE_URL: url };
  execSync("npx prisma migrate deploy", { stdio: "inherit", env });
  execSync("npx tsx prisma/seed.ts", { stdio: "inherit", env: { ...env, SEED_DEMO: "false" } });
}
