import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { AI_OUTBOX_DIR, E2E_CRON_SECRET } from "../../playwright.config";
import { resetRateLimits, setAgencyPlan, signUpOwner } from "./helpers";

/**
 * Phase 7 — AI assistant (opt-in, plan-gated, redacted, human-reviewed) via the
 * real Anthropic SDK against a local mock Messages API, and automation rules
 * run by the scheduler endpoint. Nothing is sent to Anthropic.
 */

const run = Date.now().toString(36);
const owner = { name: "AI Owner", email: `ai-owner-${run}@e2e.test`, agency: `AI Agency ${run}`, slug: `e2e-ai-${run}` };
const client = { name: "Jaspreet Sandhu", phone: "98141 23456", email: `jaspreet-${run}@e2e.test` };

async function aiRequestsSent(): Promise<string[]> {
  const files = (await readdir(AI_OUTBOX_DIR).catch(() => [] as string[])).sort();
  return Promise.all(files.map((f) => readFile(path.join(AI_OUTBOX_DIR, f), "utf8")));
}

async function createLead(page: Page, lead: { name: string; phone: string; email?: string }) {
  await page.goto(`/${owner.slug}/leads/new`);
  await page.getByLabel("Full name").fill(lead.name);
  await page.getByLabel("Phone", { exact: true }).fill(lead.phone);
  if (lead.email) await page.getByLabel(/^Email/).fill(lead.email);
  await page.getByRole("button", { name: "Create lead" }).click();
  await expect(page).toHaveURL(/\/leads\/[0-9a-f-]{36}/);
  return page.url().split("?")[0]!;
}

test.describe.serial("Phase 7 — AI assistant & automation", () => {
  let page: Page;
  let leadUrl = "";

  test.beforeAll(async ({ browser }) => {
    await resetRateLimits();
    page = await (await browser.newContext()).newPage();
    await signUpOwner(page, owner.name, owner.email, owner.agency, owner.slug);
  });

  test.afterAll(async () => {
    await page.context().close();
  });

  test("AI is off by default and plan-gated; the owner turns it on after accepting the data notice", async () => {
    leadUrl = await createLead(page, client);
    await page.goto(`${leadUrl}?tab=ai`);
    await expect(page.getByText(/included in the Growth and Pro plans/)).toBeVisible();

    await setAgencyPlan(owner.slug, "GROWTH");
    await page.goto(`/${owner.slug}/settings/ai`);
    await expect(page.getByText(/Phone numbers, email addresses, passport numbers/)).toBeVisible();
    await page.getByLabel("Turn on the AI assistant").click();
    const save = page.getByRole("button", { name: "Save" });
    await expect(save).toBeDisabled(); // notice not yet accepted
    await page.getByLabel(/I have read the notice above/).click();
    await save.click();
    await expect(page.getByText("AI settings saved")).toBeVisible();
    await expect(page.getByText(/Accepted on/)).toBeVisible();
  });

  test("summaries and priority suggestions are reviewed by staff; contact details never leave the server", async () => {
    await page.goto(`${leadUrl}?tab=ai`);
    await page.getByRole("button", { name: "Summarise" }).click();
    await expect(page.getByText("E2E summary: enquiry about studying in Canada.")).toBeVisible();
    await expect(page.getByText("AI draft — review").first()).toBeVisible();

    const sent = (await aiRequestsSent()).join("\n");
    expect(sent).toContain(client.name);
    for (const secret of ["98141", "23456", client.email]) expect(sent).not.toContain(secret);

    await page.getByRole("button", { name: "Suggest priority" }).click();
    await expect(page.getByText(/score 88\/100/)).toBeVisible();
    await page.getByRole("button", { name: "Apply priority" }).click();
    await expect(page.getByText("Priority updated")).toBeVisible();
    await expect(page.getByText("Urgent").first()).toBeVisible();

    await page.getByRole("button", { name: "Draft a message" }).click();
    await page.getByLabel("Language").selectOption("pa");
    await page.getByRole("button", { name: "Write draft" }).click();
    await expect(page.getByLabel("Draft message")).toHaveValue(/E2E draft/);

    await page.goto(`/${owner.slug}/settings/ai`);
    await expect(page.getByTestId("ai-request")).toHaveCount(3);
    await expect(page.getByTestId("ai-usage")).toContainText("of 10,00,000 tokens");
  });

  test("an automation rule assigns a task to new leads when the scheduler runs", async () => {
    await page.goto(`/${owner.slug}/settings/automation`);
    await page.getByRole("link", { name: "New rule" }).click();
    await page.getByLabel("Rule name").fill("Call new leads");
    await page.getByLabel("Action 1").selectOption("CREATE_TASK");
    await page.getByLabel("Task title").fill("First call to new enquiry");
    await page.getByRole("button", { name: "Save rule" }).click();
    await expect(page.getByText("Rule saved")).toBeVisible();
    await expect(page.getByTestId("automation-rule")).toContainText("Call new leads");

    const url = await createLead(page, { name: "Navdeep Gill", phone: "98142 34567" });
    const res = await page.request.post("/api/cron/notifications", { headers: { Authorization: `Bearer ${E2E_CRON_SECRET}` } });
    expect(res.status()).toBe(200);
    expect((await res.json()).automation).toMatchObject({ success: 1 });

    await page.goto(`${url}?tab=follow-ups`);
    await expect(page.getByText("First call to new enquiry")).toBeVisible();
    await page.goto(`/${owner.slug}/settings/automation?tab=runs`);
    await expect(page.getByTestId("automation-run").first()).toContainText("Done");
    await expect(page.getByTestId("automation-run").first()).toContainText("Navdeep Gill");
  });
});
