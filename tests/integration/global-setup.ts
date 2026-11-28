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
  let refusal: string | null = null;

  if (url) {
    const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 3000 });
    try {
      await client.connect();
      await client.query("SELECT 1");
      // SAFETY: these tests TRUNCATE every table. Refuse anything that isn't
      // clearly a disposable test database, or that is the app's own database.
      const { rows } = await client.query<{ db: string }>("SELECT current_database() AS db");
      const testDb = rows[0]!.db;
      const appDb = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).pathname.slice(1) : "";
      if (!/_test$/.test(testDb) || testDb === appDb) {
        refusal = `Refusing to run destructive integration tests against database "${testDb}" (must end with "_test" and differ from DATABASE_URL's database).`;
      }
      if (!refusal) {
        console.log(`Integration tests will use disposable database "${testDb}".`);
        available = true;
      }
    } catch (err) {
      console.warn(`\n⚠ Integration tests SKIPPED: TEST_DATABASE_URL unreachable (${(err as Error).message})\n`);
    } finally {
      await client.end().catch(() => undefined);
    }
  } else {
    console.warn("\n⚠ Integration tests SKIPPED: TEST_DATABASE_URL is not set\n");
  }

  // A misconfigured TEST_DATABASE_URL must FAIL the run, never be reported as "skipped".
  if (refusal) throw new Error(refusal);

  if (available) {
    execSync("npx prisma migrate deploy", {
      stdio: "inherit",
      env: { ...process.env, DATABASE_URL: url },
    });
  }

  project.provide("dbAvailable", available);
}
