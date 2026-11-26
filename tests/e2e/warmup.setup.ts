import { test as setup, type Page } from "@playwright/test";
import { signUpOwner } from "./helpers";

/**
 * The dev server compiles routes on first request and may trigger full page
 * reloads while doing so, which makes the first interaction with a cold route
 * flaky. This setup project (runs before all specs, after the web server is
 * up) compiles every route once so the real tests run against warm routes.
 */
async function settle(page: Page, url: string) {
  await page.goto(url);
  await page.waitForLoadState("networkidle");
  // A second load after compilation finishes is stable.
  await page.goto(url);
  await page.waitForLoadState("networkidle");
}

setup("warm up all routes", async ({ page }) => {
  setup.setTimeout(300_000);
  for (const url of ["/", "/login", "/register", "/check-email", "/forgot-password", "/reset-password", "/verify-email?token=warmup-token-000000000000", "/invite?token=warmup-token-000000000000"]) {
    await settle(page, url);
  }

  const run = Date.now().toString(36);
  const slug = `warm-${run}`;
  await signUpOwner(page, "Warmup Owner", `warmup-${run}@e2e.test`, `Warmup ${run}`, slug);
  for (const path of ["dashboard", "team", "branches", "settings", "settings/permissions"]) {
    await settle(page, `/${slug}/${path}`);
  }
  await settle(page, "/workspaces?notice=switch");
  await settle(page, "/onboarding");
});
