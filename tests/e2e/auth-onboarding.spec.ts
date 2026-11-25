import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { MAIL_OUTBOX_DIR } from "../../playwright.config";

type OutboxMail = { to: string; template: string; text: string };

async function latestMail(to: string, template: string): Promise<OutboxMail> {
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

function linkFrom(mail: OutboxMail): string {
  const url = mail.text.match(/https?:\/\/\S+/)?.[0];
  if (!url) throw new Error("No link in email");
  return url;
}

const PASSWORD = "E2e-strong-pass-1";
const run = Date.now().toString(36);

async function register(page: Page, name: string, email: string) {
  await page.goto("/register");
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/check-email$/);
}

async function verify(page: Page, email: string) {
  await page.goto(linkFrom(await latestMail(email, "verify-email")));
  await page.getByRole("button", { name: "Verify my email" }).click();
  await expect(page).toHaveURL(/\/login\?verified=1/);
  await expect(page.getByText("Email verified. You can now sign in.")).toBeVisible();
}

async function login(page: Page, email: string, password = PASSWORD) {
  if (!page.url().includes("/login")) await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function onboard(page: Page, agencyName: string, slug: string) {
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

async function logout(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: /Sign out/ }).click();
  await expect(page).toHaveURL(/\/login/);
}

test.beforeAll(async () => {
  await rm(MAIL_OUTBOX_DIR, { recursive: true, force: true });
});

test.describe.serial("Phase 1 flows", () => {
  const ownerA = { name: "Owner A", email: `owner-a-${run}@e2e.test`, agency: `Agency A ${run}`, slug: `e2e-a-${run}` };
  const ownerB = { name: "Owner B", email: `owner-b-${run}@e2e.test`, agency: `Agency B ${run}`, slug: `e2e-b-${run}` };

  test("register → verify → login → onboard → dashboard → logout", async ({ page }) => {
    await register(page, ownerA.name, ownerA.email);

    // Unverified login is refused.
    await login(page, ownerA.email);
    await expect(page.getByText("Please verify your email address")).toBeVisible();

    await verify(page, ownerA.email);

    // Wrong password is rejected generically.
    await login(page, ownerA.email, "Wrong-password-9");
    await expect(page.getByText("Incorrect email or password.")).toBeVisible();

    // Correct login with no agency → onboarding.
    await login(page, ownerA.email);
    await onboard(page, ownerA.agency, ownerA.slug);

    // Dashboard shows real tenant data.
    await expect(page.getByRole("heading", { name: ownerA.agency })).toBeVisible();
    await expect(page.getByText(`${ownerA.agency} is ready.`)).toBeVisible();
    await expect(page.getByText("Free trial")).toBeVisible();
    await expect(page.getByText("Active team members")).toBeVisible();
    await expect(page.getByRole("button", { name: "Account menu" })).toContainText(ownerA.name);

    // Revisiting /workspaces with a single agency goes straight to its dashboard.
    await page.goto("/workspaces");
    await expect(page).toHaveURL(new RegExp(`/${ownerA.slug}/dashboard$`));

    await logout(page);

    // After logout the dashboard is no longer reachable.
    await page.goto(`/${ownerA.slug}/dashboard`);
    await expect(page).toHaveURL(/\/login\?callbackUrl=/);
  });

  test("a signed-in member of another agency gets 404 on agency A's dashboard", async ({ page }) => {
    await register(page, ownerB.name, ownerB.email);
    await verify(page, ownerB.email);
    await login(page, ownerB.email);
    await onboard(page, ownerB.agency, ownerB.slug);

    const res = await page.goto(`/${ownerA.slug}/dashboard`);
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page.getByText(ownerA.agency)).toHaveCount(0);

    // Unknown agency slug behaves identically (existence is not disclosed).
    const unknown = await page.goto(`/no-such-agency-${run}/dashboard`);
    expect(unknown?.status()).toBe(404);

    // The agency switcher only lists B's own workspace.
    await page.goto(`/${ownerB.slug}/dashboard`);
    await page.getByRole("button", { name: "Switch agency" }).click();
    await expect(page.getByRole("menuitem", { name: new RegExp(ownerB.agency) })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: new RegExp(ownerA.agency) })).toHaveCount(0);
  });

  test("anonymous visitors to an agency workspace are sent to sign in", async ({ page }) => {
    await page.goto(`/${ownerA.slug}/dashboard`);
    await expect(page).toHaveURL(new RegExp(`/login\\?callbackUrl=%2F${ownerA.slug}%2Fdashboard`));
  });
});
