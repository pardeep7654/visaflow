import { expect, test } from "@playwright/test";
import { login, logout, onboard, register, resetRateLimits, verify } from "./helpers";

const run = Date.now().toString(36);

test.beforeAll(resetRateLimits);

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
