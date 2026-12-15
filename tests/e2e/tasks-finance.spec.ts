import { expect, test, type Browser, type Page } from "@playwright/test";
import { resetRateLimits, setAgencyGstin, setAgencyPlan, signUpOwner } from "./helpers";

/**
 * Phase 5 — tasks in "My work", explicit finance setup, GST invoices with
 * instalments, payments, receipts, refunds, expenses and reports.
 */

const run = Date.now().toString(36);
const owner = { name: "Finance Owner", email: `fin-owner-${run}@e2e.test`, agency: `Finance Agency ${run}`, slug: `e2e-fin-${run}` };
const outsider = { name: "Finance Outsider", email: `fin-out-${run}@e2e.test`, agency: `Finance Outsider ${run}`, slug: `e2e-fin-out-${run}` };

async function newPage(browser: Browser): Promise<Page> {
  return (await browser.newContext()).newPage();
}

/** Today + n days, IST, as YYYY-MM-DD. */
function istDate(days = 0) {
  return new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
}

async function moveLead(page: Page, status: string) {
  await page.getByRole("button", { name: "Move to" }).click();
  await page.getByRole("menuitem", { name: status, exact: true }).click();
  await expect(page.getByText(`Moved to ${status}`)).toBeVisible();
}

test.describe.serial("Phase 5 — tasks, finance & reports", () => {
  let page: Page;
  let studentUrl = "";
  let invoiceUrl = "";

  test.beforeAll(async ({ browser }) => {
    await resetRateLimits();
    page = await newPage(browser);
    await signUpOwner(page, owner.name, owner.email, owner.agency, owner.slug);
    await setAgencyPlan(owner.slug, "PRO");
  });

  test.afterAll(async () => {
    await page.context().close();
  });

  test("a task appears in My work next to follow-ups and can be completed", async () => {
    await page.goto(`/${owner.slug}/tasks`);
    await expect(page.getByText("No open tasks")).toBeVisible();
    await page.getByRole("button", { name: "New task" }).click();
    const dialog = page.getByRole("dialog", { name: "New task" });
    await dialog.getByLabel("Title").fill("Call the bank about the education loan");
    await dialog.getByLabel(/Priority/).click();
    await page.getByRole("option", { name: "High" }).click();
    await dialog.getByLabel(/^Due/).fill(`${istDate(0)}T23:30`);
    await dialog.getByRole("button", { name: "Create task" }).click();
    await expect(page.getByText("Task created")).toBeVisible();
    await expect(page.getByTestId("task-row")).toContainText("Call the bank about the education loan");

    await page.goto(`/${owner.slug}/follow-ups`);
    await expect(page.getByRole("heading", { name: "Follow-ups & tasks" })).toBeVisible();
    const today = page.getByRole("region", { name: /^Today/ });
    await expect(today.getByTestId("task-row")).toContainText("Call the bank");
    await page.getByRole("button", { name: "Complete Call the bank about the education loan" }).click();
    const done = page.getByRole("dialog", { name: /Complete/ });
    await done.getByLabel(/Completion note/).fill("Loan letter requested");
    await done.getByRole("button", { name: "Mark done" }).click();
    await expect(page.getByText("Task completed")).toBeVisible();
    await page.goto(`/${owner.slug}/tasks?status=DONE`);
    await expect(page.getByTestId("task-row")).toContainText("Loan letter requested");
  });

  test("finance needs an explicit, accountant-confirmed GST setup and services with their own rates", async () => {
    await page.goto(`/${owner.slug}/finance`);
    await expect(page.getByText(/Before the first invoice/)).toBeVisible();
    await setAgencyGstin(owner.slug, "03AAAAA0000A1Z5");
    await page.goto(`/${owner.slug}/settings/finance`);
    const save = page.getByRole("button", { name: "Save finance settings" });
    await expect(save).toBeDisabled();
    await page.getByLabel(/Registered under GST — charge GST/).check();
    await page.getByLabel("Document heading").fill("Tax Invoice");
    await expect(save).toBeDisabled(); // still needs the accountant confirmation
    await page.getByRole("checkbox", { name: "Accountant has reviewed this setup" }).check();
    await save.click();
    await expect(page.getByText("Finance settings saved")).toBeVisible();

    await page.getByRole("button", { name: "Add service" }).click();
    const svc = page.getByRole("dialog", { name: "Add a service" });
    await svc.getByLabel("Name").fill("Visa file processing");
    await svc.getByLabel("SAC code").fill("999293");
    await svc.getByLabel("GST rate %").fill("18");
    await svc.getByLabel("Default price").fill("25000");
    await svc.getByRole("button", { name: "Save service" }).click();
    await expect(page.getByText("Service saved")).toBeVisible();
    await expect(page.getByText("SAC 999293 · GST 18%")).toBeVisible();
  });

  test("a GST invoice with instalments is drafted, issued with a number, and becomes read-only", async () => {
    await page.goto(`/${owner.slug}/leads/new`);
    await page.getByLabel("Full name").fill("Gurpreet Singh");
    await page.getByLabel("Phone", { exact: true }).fill("98140 77777");
    await page.getByRole("button", { name: "Create lead" }).click();
    await expect(page).toHaveURL(/\/leads\/[0-9a-f-]{36}$/);
    for (const s of ["Contacted", "Qualified", "Interested"]) await moveLead(page, s);
    await page.getByRole("button", { name: "Convert to student" }).click();
    await page.getByRole("dialog", { name: "Convert to student" }).getByRole("button", { name: "Convert to student" }).click();
    await expect(page).toHaveURL(/\/students\/[0-9a-f-]{36}\?converted=1/);
    studentUrl = page.url().split("?")[0]!;

    await page.goto(`${studentUrl}?tab=fees`);
    await page.getByRole("link", { name: "New invoice" }).click();
    await page.getByLabel("Service for item 1").click();
    await page.getByRole("option", { name: /Visa file processing/ }).click();
    await expect(page.getByTestId("invoice-totals")).toContainText("₹29,500.00"); // 25,000 + 9% CGST + 9% SGST
    await page.getByRole("button", { name: "Add instalment" }).click();
    await page.getByRole("button", { name: "Add instalment" }).click();
    await page.getByLabel("Due date 1").fill(istDate(10));
    await page.getByLabel("Amount 1 (INR)").fill("20000");
    await page.getByLabel("Due date 2").fill(istDate(40));
    await page.getByLabel("Amount 2 (INR)").fill("9500");
    await expect(page.getByText("Scheduled ₹29,500.00 of ₹29,500.00")).toBeVisible();
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page).toHaveURL(/\/finance\/invoices\/[0-9a-f-]{36}$/);
    invoiceUrl = page.url();
    await expect(page.getByRole("heading", { name: "Draft invoice" })).toBeVisible();

    await page.getByRole("button", { name: "Issue invoice" }).click();
    await page.getByRole("dialog", { name: "Issue this invoice?" }).getByRole("button", { name: "Issue invoice" }).click();
    await expect(page.getByText("Invoice issued")).toBeVisible();
    await expect(page.getByRole("heading", { name: /^INV\/\d\d-\d\d\/0001$/ })).toBeVisible();
    await expect(page.getByTestId("invoice-summary")).toContainText("CGST");
    await expect(page.getByRole("link", { name: "Edit draft" })).toHaveCount(0);

    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download PDF" }).click();
    expect((await download).suggestedFilename()).toMatch(/^INV-\d\d-\d\d-0001\.pdf$/);
  });

  test("partial payment updates the instalments; receipt, refund and void rules", async () => {
    await page.goto(invoiceUrl);
    await page.getByRole("button", { name: "Record payment" }).click();
    const pay = page.getByRole("dialog", { name: "Record a payment" });
    await pay.getByLabel("Amount (INR)").fill("29500.01");
    await pay.getByRole("button", { name: "Record payment" }).click();
    await expect(page.getByText(/more than the outstanding balance/)).toBeVisible();
    await pay.getByLabel("Amount (INR)").fill("20000");
    await pay.getByLabel(/Reference/).fill("UTR123456");
    await pay.getByRole("button", { name: "Record payment" }).click();
    await expect(page.getByText("Payment recorded")).toBeVisible();
    await expect(page.getByText("Partially paid", { exact: true }).first()).toBeVisible();
    const instalments = page.getByTestId("instalment");
    await expect(instalments.nth(0)).toContainText("Paid");
    await expect(instalments.nth(1)).toContainText("Pending");

    const receipt = page.waitForEvent("download");
    await page.getByTestId("payment-row").getByRole("link", { name: "Receipt" }).click();
    expect((await receipt).suggestedFilename()).toMatch(/^RCPT-\d\d-\d\d-0001\.pdf$/);

    await page.getByRole("button", { name: /^Refund RCPT/ }).click();
    const refund = page.getByRole("dialog", { name: /Refund from RCPT/ });
    await refund.getByLabel("Amount (INR)").fill("1000");
    await refund.getByLabel("Reason").fill("Courier fee waived");
    await refund.getByRole("button", { name: "Record refund" }).click();
    await expect(page.getByText("Refund recorded")).toBeVisible();
    await expect(page.getByTestId("invoice-summary")).toContainText("Balance due₹10,500.00");

    await page.getByRole("button", { name: "Void" }).click();
    const voidDialog = page.getByRole("dialog", { name: /^Void INV/ });
    await expect(voidDialog.getByText(/still holds payments — refund them first/)).toBeVisible();
    await expect(voidDialog.getByRole("button", { name: "Void invoice" })).toBeDisabled();
    await page.keyboard.press("Escape");
  });

  test("expenses and reports reconcile; the dashboard shows real figures", async () => {
    await page.goto(`/${owner.slug}/finance?tab=expenses`);
    await page.getByRole("button", { name: "Record expense" }).click();
    const exp = page.getByRole("dialog", { name: "Record an expense" });
    await exp.getByLabel("Description").fill("Office rent");
    await exp.getByLabel("Amount (INR)").fill("5000");
    await exp.getByRole("button", { name: "Record expense" }).click();
    await expect(page.getByText("Expense recorded")).toBeVisible();
    await expect(page.getByTestId("expense-row")).toContainText("₹5,000.00");

    await page.goto(`/${owner.slug}/reports?tab=collections`);
    await expect(page.getByText("Net collections").first()).toBeVisible();
    await expect(page.locator("tfoot")).toContainText("₹19,000.00"); // 20,000 − 1,000
    await page.goto(`/${owner.slug}/reports?tab=gst`);
    await expect(page.locator("tfoot")).toContainText("₹25,000.00");
    await expect(page.locator("tfoot")).toContainText("₹2,250.00");
    const csv = page.waitForEvent("download");
    await page.getByRole("link", { name: "Export CSV" }).click();
    expect((await csv).suggestedFilename()).toMatch(/^gst_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/);
    await page.goto(`/${owner.slug}/reports?tab=expenses`);
    await expect(page.getByText("₹14,000.00")).toBeVisible(); // net = 19,000 − 5,000

    await page.goto(`/${owner.slug}/dashboard`);
    await expect(page.getByText("Collected this month")).toBeVisible();
    await expect(page.getByText("Outstanding", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Net collections, last 6 months" })).toBeVisible();
  });

  test("another agency gets 404 on the invoice, its PDF and finance pages", async ({ browser }) => {
    const other = await newPage(browser);
    await signUpOwner(other, outsider.name, outsider.email, outsider.agency, outsider.slug);
    expect((await other.goto(invoiceUrl))?.status()).toBe(404);
    expect((await other.goto(invoiceUrl.replace(owner.slug, outsider.slug)))?.status()).toBe(404);
    const invoiceId = invoiceUrl.split("/").pop()!;
    expect((await other.request.get(`/api/agencies/${owner.slug}/invoices/${invoiceId}/pdf`)).status()).toBe(404);
    expect((await other.request.get(`/api/agencies/${outsider.slug}/invoices/${invoiceId}/pdf`)).status()).toBe(404);
    expect((await other.goto(`/${owner.slug}/finance`))?.status()).toBe(404);
    await other.context().close();
  });
});
