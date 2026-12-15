import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import { MAIL_OUTBOX_DIR } from "../../playwright.config";

export type OutboxMail = { to: string; template: string; text: string };

export const PASSWORD = "E2e-strong-pass-1";

export async function latestMail(to: string, template: string): Promise<OutboxMail> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const files = (await readdir(MAIL_OUTBOX_DIR).catch(() => [] as string[])).sort().reverse();
    for (const f of files) {
      const mail = JSON.parse(await readFile(path.join(MAIL_OUTBOX_DIR, f), "utf8")) as OutboxMail;
      if (mail.to === to && mail.template === template) return mail;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No ${template} email for ${to}`);
}

export function linkFrom(mail: OutboxMail): string {
  const url = mail.text.match(/https?:\/\/\S+/)?.[0];
  if (!url) throw new Error("No link in email");
  return url;
}

export async function register(page: Page, name: string, email: string) {
  await page.goto("/register");
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/check-email$/);
}

export async function verify(page: Page, email: string) {
  await page.goto(linkFrom(await latestMail(email, "verify-email")));
  await page.getByRole("button", { name: "Verify my email" }).click();
  await expect(page).toHaveURL(/\/login\?verified=1/);
  await expect(page.getByText("Email verified. You can now sign in.")).toBeVisible();
}

export async function login(page: Page, email: string, password = PASSWORD) {
  if (!page.url().includes("/login")) await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function onboard(page: Page, agencyName: string, slug: string) {
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("Agency name").fill(agencyName);
  await page.getByLabel("Workspace URL").fill(slug);
  await expect(page.getByText("Available")).toBeVisible();
  await page.getByLabel("Phone").fill("+91 98140 12345");
  await page.getByLabel("City").fill("Mohali");
  await page.getByLabel("State / UT").click();
  await page.getByRole("option", { name: "Punjab" }).click();
  await page.getByRole("button", { name: "Create agency workspace" }).click();
  await expect(page).toHaveURL(new RegExp(`/${slug}/dashboard`));
}

/** Full sign-up: register → verify → login → onboard. */
export async function signUpOwner(page: Page, name: string, email: string, agencyName: string, slug: string) {
  await register(page, name, email);
  await verify(page, email);
  await login(page, email);
  await onboard(page, agencyName, slug);
}

export async function logout(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: /Sign out/ }).click();
  await expect(page).toHaveURL(/\/login/);
}

/**
 * Test-only: change an agency's plan directly in the TEST database (there is no
 * billing UI until Phase 8). Runs in RLS system mode.
 */
export async function setAgencyPlan(slug: string, plan: "STARTER" | "GROWTH" | "PRO") {
  const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.rls_mode', 'system', true)");
    await client.query(
      `UPDATE "Subscription" SET "planId" = (SELECT id FROM "Plan" WHERE code = $1::"PlanCode")
       WHERE "agencyId" = (SELECT id FROM "Agency" WHERE slug = $2)`,
      [plan, slug],
    );
    await client.query("COMMIT");
  } finally {
    await client.end();
  }
}

/**
 * Test-only: clears rate-limit counters in the TEST database. Every E2E account
 * registers from localhost, so a few runs per hour would otherwise (correctly)
 * hit the production per-IP registration limit.
 */
export async function resetRateLimits() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL must be set for E2E tests");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(`DELETE FROM "RateLimitBucket"`);
  } finally {
    await client.end();
  }
}

async function withTestDb<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.rls_mode', 'system', true)");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } finally {
    await client.end();
  }
}

/** Test-only: change a plan's active-client limit in the TEST database (null = unlimited). */
export async function setPlanActiveClientLimit(plan: "STARTER" | "GROWTH" | "PRO", limit: number | null) {
  await withTestDb((c) => c.query(`UPDATE "Plan" SET "maxActiveClients" = $1 WHERE code = $2::"PlanCode"`, [limit, plan]));
}

/** Test-only read: number of students created from a lead. */
export async function countStudentsForLead(leadId: string): Promise<number> {
  return withTestDb(async (c) => Number((await c.query(`SELECT count(*)::int AS n FROM "Student" WHERE "leadId" = $1::uuid`, [leadId])).rows[0].n));
}

/** Test-only: put a GSTIN on an agency's profile in the TEST database. */
export async function setAgencyGstin(slug: string, gstin: string) {
  await withTestDb((c) => c.query(`UPDATE "Agency" SET "gstin" = $1 WHERE slug = $2`, [gstin, slug]));
}
