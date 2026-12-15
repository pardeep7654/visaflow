import { createHmac } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_CRON_SECRET, WHATSAPP_OUTBOX_DIR } from "../../playwright.config";
import { resetRateLimits, setAgencyPlan, signUpOwner } from "./helpers";

/**
 * Phase 6 — in-app notifications, preferences, agency channel settings,
 * WhatsApp Cloud API setup (mock Graph API), client messages, webhooks,
 * delivery log and tenant isolation. Nothing is sent to real email or Meta.
 */

const run = Date.now().toString(36);
const owner = { name: "Notify Owner", email: `ntf-owner-${run}@e2e.test`, agency: `Notify Agency ${run}`, slug: `e2e-ntf-${run}` };
const outsider = { name: "Notify Outsider", email: `ntf-out-${run}@e2e.test`, agency: `Notify Outsider ${run}`, slug: `e2e-ntf-out-${run}` };
const client = { name: "Gurpreet Singh", phone: "98140 77777", wa: "919814077777", email: `gurpreet-${run}@e2e.test` };
const wa = { phoneNumberId: "1098765432101", waba: "2098765432102", token: `EAAGe2eTestAccessToken${run}9876`, secret: `e2e-app-secret-${run}-0123456789` };

type WaOutbox = { id: string; phoneNumberId: string; to: string; template: string; language: string; params: string[] };

async function waMessagesTo(to: string): Promise<WaOutbox[]> {
  const files = (await readdir(WHATSAPP_OUTBOX_DIR).catch(() => [] as string[])).sort();
  const all = await Promise.all(files.map(async (f) => JSON.parse(await readFile(path.join(WHATSAPP_OUTBOX_DIR, f), "utf8")) as WaOutbox));
  return all.filter((m) => m.to === to);
}

async function newPage(browser: Browser): Promise<Page> {
  return (await browser.newContext()).newPage();
}

/** Processes the notification queue the way a scheduler would. */
async function runCron(page: Page) {
  const res = await page.request.post("/api/cron/notifications", { headers: { Authorization: `Bearer ${E2E_CRON_SECRET}` } });
  expect(res.status()).toBe(200);
}

function istDate(days = 0) {
  return new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
}

async function moveLead(page: Page, status: string) {
  await page.getByRole("button", { name: "Move to" }).click();
  await page.getByRole("menuitem", { name: status, exact: true }).click();
  await expect(page.getByText(`Moved to ${status}`)).toBeVisible();
}

async function moveApplication(page: Page, status: string) {
  await page.getByRole("button", { name: /Move to/ }).click();
  await page.getByRole("menuitem", { name: status }).click();
  await expect(page.getByText(`Moved to ${status}`)).toBeVisible();
}

async function recordConsent(page: Page, option: string) {
  await page.getByLabel("Consent", { exact: true }).click();
  await page.getByRole("option", { name: option }).click();
  await page.getByLabel("How it was given").click();
  await page.getByRole("option", { name: "Verbal (in person / call)" }).click();
  await page.getByRole("button", { name: "Record consent" }).click();
  await expect(page.getByText("Consent recorded")).toBeVisible();
}

test.describe.serial("Phase 6 — notifications, WhatsApp & automation", () => {
  let page: Page;
  let verifyToken = "";
  let webhookPath = "";
  let studentUrl = "";

  test.beforeAll(async ({ browser }) => {
    await resetRateLimits();
    page = await newPage(browser);
    await signUpOwner(page, owner.name, owner.email, owner.agency, owner.slug);
    await setAgencyPlan(owner.slug, "PRO");
  });

  test.afterAll(async () => {
    await page.context().close();
  });

  test("the cron endpoint needs the secret; queued notifications reach the bell and the notification centre", async () => {
    expect((await page.request.post("/api/cron/notifications")).status()).toBe(404);
    expect((await page.request.post("/api/cron/notifications", { headers: { Authorization: "Bearer wrong-secret-0123456789" } })).status()).toBe(404);
    await runCron(page);

    await page.goto(`/${owner.slug}/dashboard`);
    await expect(page.getByTestId("unread-count")).toHaveText("1");
    await page.getByRole("button", { name: /^Notifications/ }).click();
    await expect(page.getByRole("list", { name: "Latest notifications" })).toContainText(`Welcome to ${owner.agency} on VisaFlow`);
    await page.keyboard.press("Escape");

    await page.goto(`/${owner.slug}/notifications`);
    await expect(page.getByTestId("notification-row")).toHaveCount(1);
    await expect(page.getByTestId("notification-row").getByLabel("Unread")).toBeVisible();
    await page.getByRole("button", { name: "Mark all read" }).first().click();
    await expect(page.getByText("All notifications marked as read")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("notification-row").getByLabel("Read", { exact: true })).toBeVisible();
    await expect(page.getByTestId("unread-count")).toHaveCount(0);
  });

  test("members choose their own channels per category", async () => {
    await page.goto(`/${owner.slug}/notifications/preferences`);
    const tasksEmail = page.getByLabel("Tasks by Email");
    await expect(tasksEmail).toBeChecked();
    await tasksEmail.click();
    await page.getByRole("button", { name: "Save preferences" }).click();
    await expect(page.getByText("Preferences saved")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Tasks by Email")).not.toBeChecked();
    await expect(page.getByLabel("Tasks by In-app")).toBeChecked();
  });

  test("WhatsApp: connect, verify token shown once, secrets never shown, webhook handshake, template mapping", async () => {
    await page.goto(`/${owner.slug}/settings/whatsapp`);
    await page.getByLabel("Phone number ID").fill(wa.phoneNumberId);
    await page.getByLabel("WhatsApp Business Account ID").fill(wa.waba);
    await page.getByLabel("Access token").fill(wa.token);
    await page.getByLabel("App secret").fill(wa.secret);
    await page.getByRole("switch", { name: "Enable WhatsApp" }).click();
    await page.getByRole("button", { name: "Connect WhatsApp" }).click();
    await expect(page.getByText("WhatsApp connected")).toBeVisible();
    verifyToken = (await page.getByTestId("verify-token").innerText()).trim();
    expect(verifyToken.length).toBeGreaterThanOrEqual(20);
    webhookPath = new URL((await page.locator("code", { hasText: "/api/webhooks/whatsapp/" }).innerText()).trim()).pathname;
    await expect(page.getByText(`Access token: ••••${wa.token.slice(-4)}`)).toBeVisible();
    // Secrets are never rendered back, not even in the (cleared) inputs.
    await expect(page.getByLabel("Access token (leave blank to keep)")).toHaveValue("");
    await page.reload();
    await expect(page.getByTestId("verify-token")).toHaveCount(0);
    const html = await page.content();
    for (const secret of [wa.token, wa.secret, verifyToken]) expect(html).not.toContain(secret);
    await expect(page.getByText(/Not verified yet/)).toBeVisible();

    // Meta's subscription handshake.
    const q = (token: string) => `${webhookPath}?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(token)}&hub.challenge=4242`;
    expect((await page.request.get(q("wrong-token"))).status()).toBe(403);
    const ok = await page.request.get(q(verifyToken));
    expect(ok.status()).toBe(200);
    expect(await ok.text()).toBe("4242");
    await page.reload();
    await expect(page.getByText(/Verified by Meta/)).toBeVisible();

    // Map the approved status-update template.
    await page.getByRole("button", { name: "Map a template" }).click();
    const dialog = page.getByRole("dialog", { name: "Map an approved template" });
    await dialog.getByLabel("Template name").fill("application_update");
    await dialog.getByLabel("Variables in order").fill("client_name, reference, status");
    await dialog.getByRole("button", { name: "Save mapping" }).click();
    await expect(page.getByText("Template mapping saved")).toBeVisible();
    await expect(page.getByText("application_update")).toBeVisible();
  });

  test("agency channel controls and reminder timings are saved", async () => {
    await page.goto(`/${owner.slug}/settings/notifications`);
    for (const label of ["WhatsApp", "Email clients", "WhatsApp clients"]) {
      const sw = page.getByRole("switch", { name: label, exact: true });
      await expect(sw).not.toBeChecked();
      await sw.click();
    }
    await page.getByLabel("Document expiry reminders (days before)").fill("45, 7, 7");
    await page.getByRole("button", { name: "Save notification settings" }).click();
    await expect(page.getByText("Notification settings saved")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("switch", { name: "WhatsApp clients", exact: true })).toBeChecked();
    await expect(page.getByLabel("Document expiry reminders (days before)")).toHaveValue("45, 7");
  });

  test("a client-visible status change sends an approved template via the Cloud API (mock) and is logged", async () => {
    await page.goto(`/${owner.slug}/leads/new`);
    await page.getByLabel("Full name").fill(client.name);
    await page.getByLabel("Phone", { exact: true }).fill(client.phone);
    await page.getByLabel(/^Email/).fill(client.email);
    await page.getByRole("button", { name: "Create lead" }).click();
    await expect(page).toHaveURL(/\/leads\/[0-9a-f-]{36}$/);
    const leadUrl = page.url();
    await page.goto(`${leadUrl}?tab=consent`);
    await recordConsent(page, "WhatsApp messages");
    await recordConsent(page, "Email messages");
    await page.goto(leadUrl);
    for (const s of ["Contacted", "Qualified", "Interested"]) await moveLead(page, s);
    await page.getByRole("button", { name: "Convert to student" }).click();
    await page.getByRole("dialog", { name: "Convert to student" }).getByRole("button", { name: "Convert to student" }).click();
    await expect(page).toHaveURL(/\/students\/[0-9a-f-]{36}\?converted=1/);
    studentUrl = page.url().split("?")[0]!;

    await page.goto(`${studentUrl}?tab=applications`);
    await page.getByRole("link", { name: "New application" }).click();
    await page.getByLabel("Submission deadline").fill(istDate(10));
    await page.getByRole("button", { name: "Create application" }).click();
    await expect(page).toHaveURL(/\/applications\/[0-9a-f-]{36}$/);
    await expect(page.getByText("Submission deadline")).toBeVisible();
    await moveApplication(page, "Ready to submit");
    await moveApplication(page, "Submitted");

    await runCron(page);
    const sent = await waMessagesTo(client.wa);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ phoneNumberId: wa.phoneNumberId, template: "application_update", language: "en", params: [client.name, "APP-000001", "Submitted"] });

    await page.goto(`/${owner.slug}/settings/notification-logs?channel=WHATSAPP`);
    const row = page.getByTestId("delivery-row").filter({ hasText: "client.application_status" });
    await expect(row).toContainText("Sent");
    await expect(row).toContainText("+91"); // masked
    await expect(row).not.toContainText(client.wa.slice(2, 8));

    await page.goto(`${studentUrl}?tab=whatsapp`);
    await expect(page.getByTestId("whatsapp-message")).toHaveCount(1);
    await expect(page.getByTestId("whatsapp-message")).toContainText("Sent by agency");
  });

  test("signed webhooks update delivery status; a STOP reply withdraws WhatsApp consent", async () => {
    const [msg] = await waMessagesTo(client.wa);
    const post = (body: unknown, secret: string | null) => {
      const raw = JSON.stringify(body);
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (secret) headers["X-Hub-Signature-256"] = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
      return page.request.post(webhookPath, { data: raw, headers });
    };
    const value = (v: Record<string, unknown>) => ({ object: "whatsapp_business_account", entry: [{ id: wa.waba, changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: wa.phoneNumberId }, ...v } }] }] });

    const delivered = value({ statuses: [{ id: msg!.id, status: "delivered", recipient_id: client.wa, timestamp: "1700000000" }] });
    expect((await post(delivered, null)).status()).toBe(401);
    expect((await post(delivered, "not-the-app-secret-000000")).status()).toBe(401);
    expect((await post(delivered, wa.secret)).status()).toBe(200);

    await page.goto(`/${owner.slug}/settings/notification-logs?channel=WHATSAPP`);
    await expect(page.getByTestId("delivery-row").filter({ hasText: "client.application_status" })).toContainText("Delivered");

    const stop = value({ contacts: [{ wa_id: client.wa }], messages: [{ id: `wamid.IN${run}`, from: client.wa, timestamp: "1700000100", type: "text", text: { body: "STOP" } }] });
    expect((await post(stop, wa.secret)).status()).toBe(200);
    expect((await post(stop, wa.secret)).status()).toBe(200); // retried by Meta → processed once

    await page.goto(`/${owner.slug}/settings/notification-logs?tab=consents`);
    // Both the lead's consent and the copy made at conversion are withdrawn.
    await expect(page.getByText("opted out by replying STOP")).toHaveCount(2);
    await page.goto(`${studentUrl}?tab=whatsapp`);
    await expect(page.getByTestId("whatsapp-message")).toHaveCount(2);
    await expect(page.getByTestId("whatsapp-message").filter({ hasText: "Reply from client" })).toContainText("STOP");
  });

  test("another agency gets 404 on the settings pages, the bell API; unknown webhook keys are refused", async ({ browser }) => {
    const other = await newPage(browser);
    await signUpOwner(other, outsider.name, outsider.email, outsider.agency, outsider.slug);
    for (const p of ["notifications", "settings/notifications", "settings/whatsapp", "settings/notification-logs"]) {
      expect((await other.goto(`/${owner.slug}/${p}`))?.status()).toBe(404);
    }
    expect((await other.request.get(`/api/agencies/${owner.slug}/notifications`)).status()).toBe(404);
    expect((await other.request.get(`/api/agencies/${outsider.slug}/notifications`)).status()).toBe(200);
    expect((await other.request.get("/api/webhooks/whatsapp/not-a-real-key?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1")).status()).toBe(403);
    // The outsider's own settings show no trace of the first agency's WhatsApp setup.
    await other.goto(`/${outsider.slug}/settings/whatsapp`);
    await expect(other.getByRole("button", { name: "Connect WhatsApp" })).toBeVisible();
    await expect(other.locator("body")).not.toContainText(wa.phoneNumberId);
    await other.context().close();
  });
});
