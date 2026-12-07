import { expect, test, type Browser, type Page } from "@playwright/test";
import { resetRateLimits, signUpOwner } from "./helpers";

/**
 * Phase 4 — universities, applications, checklists and documents, against the
 * production build with the REAL S3 driver (local S3-compatible mock).
 */

const run = Date.now().toString(36);
const owner = { name: "Apps Owner", email: `apps-owner-${run}@e2e.test`, agency: `Apps Agency ${run}`, slug: `e2e-apps-${run}` };
const outsider = { name: "Apps Outsider", email: `apps-out-${run}@e2e.test`, agency: `Apps Outsider ${run}`, slug: `e2e-apps-out-${run}` };

const PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
// A real 1×1 PNG (renders in the preview dialog).
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

async function newPage(browser: Browser): Promise<Page> {
  return (await browser.newContext()).newPage();
}

async function moveLead(page: Page, status: string) {
  await page.getByRole("button", { name: "Move to" }).click();
  await page.getByRole("menuitem", { name: status, exact: true }).click();
  await expect(page.getByText(`Moved to ${status}`)).toBeVisible();
}

async function moveApplication(page: Page, status: string, reason?: string) {
  await page.getByRole("button", { name: /Move to/ }).click();
  await page.getByRole("menuitem", { name: status }).click();
  if (reason) {
    const dialog = page.getByRole("dialog", { name: `Move to ${status}` });
    await dialog.getByLabel(/Reason/).fill(reason);
    await dialog.getByRole("button", { name: "Move" }).click();
  }
  await expect(page.getByText(`Moved to ${status}`)).toBeVisible();
}

/** Uploads through the dialog that is currently open. */
async function uploadInDialog(page: Page, file: { name: string; mimeType: string; buffer: Buffer }, opts: { type?: string; expiry?: string } = {}) {
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("File").setInputFiles(file);
  if (opts.type) {
    await dialog.getByLabel("Document type").click();
    await page.getByRole("option", { name: opts.type }).click();
  }
  if (opts.expiry) await dialog.getByLabel(/Expiry date/).fill(opts.expiry);
  await dialog.getByRole("button", { name: "Upload", exact: true }).click();
  return dialog;
}

function isoDaysAhead(days: number) {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

test.describe.serial("Phase 4 — applications, checklists & documents", () => {
  let page: Page;
  let studentUrl = "";
  let applicationUrl = "";

  test.beforeAll(async ({ browser }) => {
    await resetRateLimits();
    page = await newPage(browser);
    await signUpOwner(page, owner.name, owner.email, owner.agency, owner.slug);
  });

  test.afterAll(async () => {
    await page.context().close();
  });

  test("owner builds the catalogue and a checklist template", async () => {
    await page.goto(`/${owner.slug}/applications`);
    await expect(page.getByText("No applications yet")).toBeVisible();
    await page.getByRole("link", { name: "Universities & courses" }).click();
    await page.getByRole("button", { name: "Add university" }).click();
    let dialog = page.getByRole("dialog", { name: "Add a university" });
    await dialog.getByLabel("Name").fill("University of Toronto");
    await dialog.getByLabel(/City/).fill("Toronto");
    await dialog.getByRole("button", { name: "Add university" }).click();
    await expect(page.getByText("University added")).toBeVisible();
    await page.getByRole("button", { name: "Add course" }).click();
    dialog = page.getByRole("dialog", { name: "Add a course" });
    await dialog.getByLabel("Course name").fill("MSc Computer Science");
    await dialog.getByLabel(/Tuition fee/).fill("45000");
    await dialog.getByLabel(/Currency/).fill("cad");
    await dialog.getByRole("button", { name: "Sep" }).click();
    await dialog.getByRole("button", { name: "Add course" }).click();
    await expect(page.getByText("Course added")).toBeVisible();
    await expect(page.getByText(/CAD 45,000\/yr · Intakes Sep/)).toBeVisible();

    await page.goto(`/${owner.slug}/applications/checklists`);
    await expect(page.getByText("No checklists yet")).toBeVisible();
    await page.getByRole("button", { name: "New checklist" }).click();
    dialog = page.getByRole("dialog", { name: "New checklist" });
    await dialog.getByLabel("Name").fill("Canada study permit");
    await dialog.getByRole("button", { name: "Create checklist" }).click();
    await expect(page.getByText("Checklist created")).toBeVisible();
    for (const [label, type, required] of [["Transcripts", "Academic certificate", true], ["Bank statement", "Bank statement", true], ["Photos", "Other supporting document", false]] as const) {
      await page.getByLabel("Document", { exact: true }).fill(label);
      await page.getByLabel("Document type").click();
      await page.getByRole("option", { name: type }).click();
      if (!required) await page.getByRole("checkbox", { name: "Required" }).uncheck();
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await expect(page.getByText("Item added").first()).toBeVisible();
      // The form clears itself once the save completes; wait before typing the next item.
      await expect(page.getByLabel("Document", { exact: true })).toHaveValue("");
    }
    await expect(page.getByText("3 items · 2 required")).toBeVisible();
  });

  test("a student gets an application with the checklist copied; submission is gated", async () => {
    await page.goto(`/${owner.slug}/leads/new`);
    await page.getByLabel("Full name").fill("Simran Kaur");
    await page.getByLabel("Phone", { exact: true }).fill("98140 55555");
    await page.getByRole("button", { name: "Create lead" }).click();
    await expect(page).toHaveURL(/\/leads\/[0-9a-f-]{36}$/);
    for (const s of ["Contacted", "Qualified", "Interested"]) await moveLead(page, s);
    await page.getByRole("button", { name: "Convert to student" }).click();
    await page.getByRole("dialog", { name: "Convert to student" }).getByRole("button", { name: "Convert to student" }).click();
    await expect(page).toHaveURL(/\/students\/[0-9a-f-]{36}\?converted=1/);
    studentUrl = page.url().split("?")[0]!;

    await page.goto(`${studentUrl}?tab=applications`);
    await page.getByRole("link", { name: "New application" }).click();
    await page.getByLabel(/^University/).click();
    await page.getByRole("option", { name: "University of Toronto" }).click();
    await page.getByLabel("Course").click();
    await page.getByRole("option", { name: "MSc Computer Science" }).click();
    await page.getByLabel("Intake").fill("2027-09");
    await page.getByRole("button", { name: "Create application" }).click();
    await expect(page).toHaveURL(/\/applications\/[0-9a-f-]{36}$/);
    applicationUrl = page.url();
    await expect(page.getByText("APP-000001", { exact: true })).toBeVisible();
    await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();

    await page.goto(`${applicationUrl}?tab=checklist`);
    await expect(page.getByTestId("checklist-item")).toHaveCount(3);
    await expect(page.getByTestId("checklist-readiness")).toContainText("0 of 2 required documents ready");
    await page.getByRole("button", { name: /Move to/ }).click();
    await expect(page.getByRole("menuitem", { name: /Ready to submit/ })).toBeDisabled();
    await page.keyboard.press("Escape");
  });

  test("upload through a signed URL, preview, and reject a disguised file", async () => {
    await page.goto(`${applicationUrl}?tab=checklist`);
    await page.getByRole("button", { name: "Upload Transcripts" }).click();
    let dialog = await uploadInDialog(page, { name: "transcripts.pdf", mimeType: "application/pdf", buffer: PDF });
    await expect(page.getByText("Document uploaded")).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId("checklist-item").first()).toContainText("Awaiting verification");

    // A web page renamed to .pdf is refused after its bytes are checked.
    await page.getByRole("button", { name: "Upload Bank statement" }).click();
    dialog = await uploadInDialog(page, { name: "statement.pdf", mimeType: "application/pdf", buffer: Buffer.from("<!doctype html><script>alert(1)</script>") });
    await expect(dialog.getByText(/contents don't match an accepted type/)).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();

    // View opens the PDF from private storage via a short-lived signed URL.
    await page.goto(`${applicationUrl}?tab=documents`);
    const row = page.getByTestId("document-row").filter({ hasText: "Transcripts" });
    const popupPromise = page.waitForEvent("popup");
    await row.getByRole("button", { name: "View" }).click();
    const popup = await popupPromise;
    await popup.waitForURL(/127\.0\.0\.1:3198\/visaflow-e2e\/agencies\/.+X-Amz-Signature=/);
    // The storage key (path) holds only ids; the file name is only in the download-name parameter.
    expect(new URL(popup.url()).pathname).not.toContain("transcripts");
    await popup.close();

    // Images preview in-app; passport scans are allowed for the owner (students:pii).
    await page.goto(`${studentUrl}?tab=documents`);
    await page.getByRole("button", { name: "Upload document" }).click();
    await uploadInDialog(page, { name: "passport.png", mimeType: "image/png", buffer: PNG }, { type: "Passport", expiry: isoDaysAhead(20) });
    await expect(page.getByText("Document uploaded")).toBeVisible();
    const passportRow = page.getByTestId("document-row").filter({ hasText: "Passport" });
    await expect(passportRow).toContainText(/Expires .* \(20 days\)/);
    await passportRow.getByRole("button", { name: "View" }).click();
    const preview = page.getByRole("dialog", { name: "Passport" });
    await expect(preview.getByRole("img", { name: "Passport" })).toBeVisible();
    await expect.poll(() => preview.getByRole("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
    await page.keyboard.press("Escape");
  });

  test("verify, waive, and move the application to a decision with full history", async () => {
    await page.goto(`${applicationUrl}?tab=documents`);
    const row = page.getByTestId("document-row").filter({ hasText: "Transcripts" });
    await row.getByRole("button", { name: "Verify" }).click();
    await expect(page.getByText("Document verified")).toBeVisible();

    await page.goto(`${applicationUrl}?tab=checklist`);
    await page.getByRole("button", { name: "More actions for Bank statement" }).click();
    await page.getByRole("menuitem", { name: "Waive…" }).click();
    const waive = page.getByRole("dialog", { name: /Waive/ });
    await waive.getByLabel("Reason").fill("Sponsor affidavit accepted instead");
    await waive.getByRole("button", { name: "Waive item" }).click();
    await expect(page.getByText("Item waived")).toBeVisible();
    await expect(page.getByTestId("checklist-readiness")).toContainText("All 2 required documents are verified or waived");

    for (const s of ["Ready to submit", "Submitted", "Offer received", "Visa filed", "Approved"]) await moveApplication(page, s);
    await expect(page.getByText("Approved", { exact: true }).first()).toBeVisible();
    await page.goto(applicationUrl);
    const history = page.getByRole("region", { name: "Status history" });
    await expect(history.getByText("Approved", { exact: true })).toBeVisible();
    await expect(history.locator("li")).toHaveCount(6); // Draft + 5 moves

    await page.goto(`${applicationUrl}?tab=timeline`);
    await expect(page.getByText(/waived checklist item “Bank statement” — Sponsor affidavit accepted instead/)).toBeVisible();
    await expect(page.getByText(/verified a document \(academic certificate\)/)).toBeVisible();
    await expect(page.getByText(/moved the application from Visa filed to Approved/)).toBeVisible();
  });

  test("documents hub shows the review queue and expiring documents; dashboard counts applications", async () => {
    await page.goto(`/${owner.slug}/documents`);
    await expect(page.getByTestId("document-row").filter({ hasText: "Passport" })).toBeVisible();
    await page.getByRole("link", { name: /Expiring soon/ }).click();
    await expect(page.getByTestId("document-row")).toHaveCount(1);
    await expect(page.getByTestId("document-row")).toContainText("Simran Kaur");

    await page.goto(`/${owner.slug}/dashboard`);
    await expect(page.getByText("Visas approved")).toBeVisible();
    await expect(page.getByText("Documents to verify")).toBeVisible();
  });

  test("another agency gets 404 on the application, its catalogue and the student's documents", async ({ browser }) => {
    const other = await newPage(browser);
    await signUpOwner(other, outsider.name, outsider.email, outsider.agency, outsider.slug);
    expect((await other.goto(applicationUrl))?.status()).toBe(404);
    expect((await other.goto(applicationUrl.replace(owner.slug, outsider.slug)))?.status()).toBe(404);
    expect((await other.goto(`/${owner.slug}/applications/catalogue`))?.status()).toBe(404);
    expect((await other.goto(`${studentUrl.replace(owner.slug, outsider.slug)}?tab=documents`))?.status()).toBe(404);
    await other.goto(`/${outsider.slug}/documents?tab=all`);
    await expect(other.getByText(/No documents yet/)).toBeVisible();
    await other.context().close();
  });
});
