import { execSync } from "node:child_process";
import "dotenv/config";
import pg from "pg";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    dbAvailable: boolean;
  }
}

/**
 * Checks that TEST_DATABASE_URL is reachable and applies migrations to it.
 * If it is not reachable, integration suites are skipped (reported as such),
 * never silently passed.
 */
export default async function setup(project: TestProject) {
  const url = process.env.TEST_DATABASE_URL;
  let available = false;

  if (url) {
    const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 3000 });
    try {
      await client.connect();
      await client.query("SELECT 1");
      available = true;
    } catch (err) {
      console.warn(`\n⚠ Integration tests SKIPPED: TEST_DATABASE_URL unreachable (${(err as Error).message})\n`);
    } finally {
      await client.end().catch(() => undefined);
    }
  } else {
    console.warn("\n⚠ Integration tests SKIPPED: TEST_DATABASE_URL is not set\n");
  }

  if (available) {
    execSync("npx prisma migrate deploy", {
      stdio: "inherit",
      env: { ...process.env, DATABASE_URL: url },
    });
  }

  project.provide("dbAvailable", available);
}
