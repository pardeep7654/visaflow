import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  countStudentsForLead,
  latestMail,
  linkFrom,
  resetRateLimits,
  setAgencyPlan,
  setPlanActiveClientLimit,
  signUpOwner,
} from "./helpers";

const run = Date.now().toString(36);
const owner = { name: "Leads Owner", email: `leads-owner-${run}@e2e.test`, agency: `Leads Agency ${run}`, slug: `e2e-leads-${run}` };
const counsellor = { name: "Navdeep Counsellor", email: `navdeep-${run}@e2e.test`, password: "Counsellor-pass-1" };
const outsider = { name: "Other Owner", email: `other-${run}@e2e.test`, agency: `Other Agency ${run}`, slug: `e2e-other-${run}` };

async function newPage(browser: Browser): Promise<Page> {
  return (await browser.newContext()).newPage();
}

async function createLead(page: Page, lead: { name: string; phone: string; email?: string }) {
  await page.goto(`/${owner.slug}/leads/new`);
  await page.getByLabel("Full name").fill(lead.name);
  await page.getByLabel("Phone", { exact: true }).fill(lead.phone);
  if (lead.email) await page.getByLabel(/^Email/).fill(lead.email); // label reads "Email (optional)"
  await page.getByRole("button", { name: "Create lead" }).click();
}

function leadIdFrom(page: Page) {
  return page.url().match(/\/leads\/([0-9a-f-]{36})/)![1]!;
}

async function moveViaMenu(page: Page, status: string) {
  await page.getByRole("button", { name: "Move to" }).click();
  await page.getByRole("menuitem", { name: status, exact: true }).click();
  await expect(page.getByText(`Moved to ${status}`)).toBeVisible();
}

test.describe.serial("Phase 3 — leads, pipeline, follow-ups, conversion & students", () => {
  let ownerPage: Page;
  let lead1 = "";
  let lead2 = "";
  let student1Url = "";

  test.beforeAll(async ({ browser }) => {
    await resetRateLimits();
    ownerPage = await newPage(browser);
    await signUpOwner(ownerPage, owner.name, owner.email, owner.agency, owner.slug);
  });

  test.afterAll(async () => {
    await setPlanActiveClientLimit("STARTER", 500);
    await ownerPage.context().close();
  });

  test("create a lead, then get a duplicate warning for the same number in another format", async () => {
    const page = ownerPage;
    await page.goto(`/${owner.slug}/leads`);
    await expect(page.getByText("No leads yet")).toBeVisible();

    await createLead(page, { name: "Harpreet Kaur", phone: "98140 11111", email: "harpreet@e2e.test" });
    await expect(page).toHaveURL(/\/leads\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { name: "Harpreet Kaur" })).toBeVisible();
    await expect(page.getByText("New", { exact: true }).first()).toBeVisible();
    lead1 = leadIdFrom(page);

    // Same number, international format, different case email → warning.
    await createLead(page, { name: "Harpreet K (sister)", phone: "+91 98140-11111" });
    const dialog = page.getByRole("dialog", { name: "Possible duplicate" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Harpreet Kaur")).toBeVisible();
    await dialog.getByRole("button", { name: "Save anyway" }).click();
    await expect(page).toHaveURL(/\/leads\/[0-9a-f-]{36}$/);
    lead2 = leadIdFrom(page);
    expect(lead2).not.toBe(lead1);
  });

  test("pipeline: move with the keyboard-accessible menu and by drag and drop", async () => {
    const page = ownerPage;
    await page.goto(`/${owner.slug}/leads?view=board`);
    const card = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Harpreet Kaur", exact: true }) });

    await card.getByRole("button", { name: "Move Harpreet Kaur" }).click();
    await page.getByRole("menuitem", { name: "Contacted", exact: true }).click();
    await expect(page.getByText("Moved to Contacted")).toBeVisible();

    // Drag & drop Contacted → Qualified.
    await page.reload();
    const qualified = page.locator('section[aria-label^="Qualified"]');
    await page.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Harpreet Kaur", exact: true }) }).dragTo(qualified);
    await expect(page.getByText("Moved to Qualified")).toBeVisible();
    await page.reload();
    await expect(page.locator('section[aria-label^="Qualified"]').getByRole("link", { name: "Harpreet Kaur", exact: true })).toBeVisible();
  });

  test("schedule and complete a follow-up; record consent; move to Interested", async () => {
    const page = ownerPage;
    await page.goto(`/${owner.slug}/leads/${lead1}`);
    await page.getByRole("button", { name: "Follow-up" }).click();
    const schedule = page.getByRole("dialog", { name: "Schedule follow-up" });
    await schedule.getByRole("radio", { name: "WhatsApp" }).click();
    await schedule.getByRole("button", { name: "Schedule" }).click();
    await expect(page.getByText("Follow-up scheduled")).toBeVisible();

    await page.getByRole("link", { name: "Follow-ups" }).last().click();
    await page.getByRole("button", { name: "Complete" }).click();
    const done = page.getByRole("dialog", { name: /Complete/ });
    await done.getByRole("radio", { name: "Interested", exact: true }).click();
    await done.getByLabel("Schedule the next follow-up").uncheck();
    await done.getByRole("button", { name: "Mark complete" }).click();
    await expect(page.getByText("Follow-up completed")).toBeVisible();

    await page.goto(`/${owner.slug}/leads/${lead1}?tab=consent`);
    await page.getByLabel("Consent", { exact: true }).click();
    await page.getByRole("option", { name: "WhatsApp messages" }).click();
    await page.getByLabel("How it was given").click();
    await page.getByRole("option", { name: "Verbal (in person / call)" }).click();
    await page.getByRole("button", { name: "Record consent" }).click();
    await expect(page.getByText("Consent recorded")).toBeVisible();

    await page.goto(`/${owner.slug}/leads/${lead1}`);
    await moveViaMenu(page, "Interested");
  });

  test("convert to student: lead preserved, consent copied, history visible", async () => {
    const page = ownerPage;
    await page.getByRole("button", { name: "Convert to student" }).click();
    const dialog = page.getByRole("dialog", { name: "Convert to student" });
    await dialog.getByRole("button", { name: "Convert to student" }).click();
    await expect(page).toHaveURL(/\/students\/[0-9a-f-]{36}\?converted=1/);
    student1Url = page.url().split("?")[0]!;
    await expect(page.getByText("STU-000001", { exact: true })).toBeVisible();
    await expect(page.getByText("Lead converted.")).toBeVisible();

    await page.goto(`${student1Url}?tab=consent`);
    await expect(page.getByText("Copied from lead")).toBeVisible();
    await page.goto(`${student1Url}?tab=timeline`);
    await expect(page.getByText(/converted the lead into student STU-000001/)).toBeVisible();
    await expect(page.getByText(/moved the lead from Contacted to Qualified/)).toBeVisible();

    // The lead itself is kept, now Converted and read-only.
    await page.goto(`/${owner.slug}/leads/${lead1}`);
    await expect(page.getByText("Converted", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "View student" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Move to" })).toHaveCount(0);
    expect(await countStudentsForLead(lead1)).toBe(1);
  });

  test("passport: masked by default, revealed only on request", async () => {
    const page = ownerPage;
    await page.goto(`${student1Url}?tab=passport`);
    await page.getByRole("button", { name: "Add passport" }).click();
    const dialog = page.getByRole("dialog", { name: "Add passport" });
    await dialog.getByLabel("Passport number").fill("z9876543");
    await dialog.getByLabel("Expiry date").fill("2034-05-31");
    await dialog.getByRole("button", { name: "Save passport" }).click();
    await expect(page.getByText("Passport saved")).toBeVisible();
    await expect(page.getByTestId("passport-number")).toHaveText("••••6543");
    await expect(page.getByText("Z9876543")).toHaveCount(0);
    await page.getByRole("button", { name: "Reveal passport number" }).click();
    await expect(page.getByTestId("passport-number")).toHaveText("Z9876543");
    await page.getByRole("button", { name: "Hide passport number" }).click();
    await expect(page.getByTestId("passport-number")).toHaveText("••••6543");
  });

  test("active-client limit blocks conversion; completing a student frees capacity", async () => {
    const page = ownerPage;
    await setPlanActiveClientLimit("STARTER", 1);
    await page.goto(`/${owner.slug}/leads/${lead2}`);
    for (const s of ["Contacted", "Qualified", "Interested"]) await moveViaMenu(page, s);
    await page.getByRole("button", { name: "Convert to student" }).click();
    const dialog = page.getByRole("dialog", { name: "Convert to student" });
    await dialog.getByRole("button", { name: "Convert to student" }).click();
    await expect(dialog.getByText(/allows 1 active clients/)).toBeVisible();
    expect(await countStudentsForLead(lead2)).toBe(0);
    await dialog.getByRole("button", { name: "Cancel" }).click();

    // Complete student 1 → capacity freed.
    await page.goto(student1Url);
    await page.getByRole("button", { name: /Status: Active/ }).click();
    await page.getByRole("menuitem", { name: "Completed" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Change status" }).click();
    await expect(page.getByText("Status changed to Completed")).toBeVisible();
    await setPlanActiveClientLimit("STARTER", 500);
  });

  test("concurrent conversion of the same lead creates exactly one student", async () => {
    const second = await ownerPage.context().newPage();
    await Promise.all([ownerPage.goto(`/${owner.slug}/leads/${lead2}?convert=1`), second.goto(`/${owner.slug}/leads/${lead2}?convert=1`)]);
    const buttons = [ownerPage, second].map((p) => p.getByRole("dialog", { name: "Convert to student" }).getByRole("button", { name: "Convert to student" }));
    await Promise.all(buttons.map((b) => expect(b).toBeVisible()));
    await Promise.all(buttons.map((b) => b.click()));
    await expect
      .poll(async () => {
        const urls = [ownerPage.url(), second.url()];
        return urls.filter((u) => /\/students\//.test(u)).length;
      })
      .toBe(1);
    const loser = /\/students\//.test(ownerPage.url()) ? second : ownerPage;
    await expect(loser.getByText("This lead has already been converted to a student.")).toBeVisible();
    expect(await countStudentsForLead(lead2)).toBe(1);
    await second.close();
  });

  test("counsellor sees only assigned records, masked passports, and nothing from other branches", async ({ browser }) => {
    const page = ownerPage;
    // Pro plan so a second branch can exist.
    await setAgencyPlan(owner.slug, "PRO");

    // Invite a counsellor to the Head Office.
    await page.goto(`/${owner.slug}/team`);
    await page.getByRole("button", { name: "Invite employee" }).click();
    const invite = page.getByRole("dialog", { name: "Invite an employee" });
    await invite.getByLabel("Work email").fill(counsellor.email);
    await invite.getByLabel("Branch").click();
    await page.getByRole("option", { name: /Head Office/ }).click();
    await invite.getByRole("button", { name: "Send invitation" }).click();
    await expect(page.getByText("Invitation sent")).toBeVisible();

    const cPage = await newPage(browser);
    await cPage.goto(linkFrom(await latestMail(counsellor.email, "invitation")));
    await cPage.getByLabel("Full name").fill(counsellor.name);
    await cPage.getByLabel("Password", { exact: true }).fill(counsellor.password);
    await cPage.getByLabel("Confirm password").fill(counsellor.password);
    await cPage.getByRole("button", { name: "Create account & join" }).click();
    await expect(cPage).toHaveURL(new RegExp(`/${owner.slug}/dashboard`));

    // An unassigned Head Office lead is invisible to the counsellor (needs leads:read_all).
    await createLead(page, { name: "Unassigned Walkin", phone: "98140 33333" });
    await expect(page).toHaveURL(/\/leads\/[0-9a-f-]{36}$/);
    const unassigned = leadIdFrom(page);
    // Assign student 1 to the counsellor.
    await page.goto(student1Url);
    await page.getByRole("button", { name: "Assign" }).click();
    const assign = page.getByRole("dialog", { name: /Assign/ });
    await assign.getByLabel("Counsellor").click();
    await page.getByRole("option", { name: counsellor.name }).click();
    await assign.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Counsellor updated")).toBeVisible();

    // A Mohali branch lead (other branch).
    await page.goto(`/${owner.slug}/branches`);
    await page.getByRole("button", { name: "New branch" }).click();
    const nb = page.getByRole("dialog", { name: "New branch" });
    await nb.getByLabel("Branch name").fill("Mohali");
    await nb.getByLabel("Branch code").fill("MOH");
    await nb.getByLabel("City").fill("Mohali");
    await nb.getByLabel("State / UT").click();
    await page.getByRole("option", { name: "Punjab" }).click();
    await nb.getByRole("button", { name: "Create branch" }).click();
    await expect(page.getByText("Branch created")).toBeVisible();
    await page.goto(`/${owner.slug}/leads/new`);
    await page.getByLabel("Full name").fill("Mohali Prospect");
    await page.getByLabel("Phone", { exact: true }).fill("98140 44444");
    await page.getByLabel("Branch").click();
    await page.getByRole("option", { name: "Mohali" }).click();
    await page.getByRole("button", { name: "Create lead" }).click();
    await expect(page).toHaveURL(/\/leads\/[0-9a-f-]{36}$/);
    const mohaliLead = leadIdFrom(page);

    // Counsellor view.
    await cPage.goto(`/${owner.slug}/leads`);
    await expect(cPage.getByText("Leads assigned to you.")).toBeVisible();
    await expect(cPage.getByRole("link", { name: "Unassigned Walkin" })).toHaveCount(0);
    await expect(cPage.getByRole("link", { name: "Mohali Prospect" })).toHaveCount(0);
    expect((await cPage.goto(`/${owner.slug}/leads/${unassigned}`))?.status()).toBe(404);
    expect((await cPage.goto(`/${owner.slug}/leads/${mohaliLead}`))?.status()).toBe(404);
    // Filters can't widen access.
    await cPage.goto(`/${owner.slug}/leads?assignee=unassigned`);
    await expect(cPage.getByRole("link", { name: "Unassigned Walkin" })).toHaveCount(0);

    // The assigned student is visible, but the passport stays masked with no reveal.
    await cPage.goto(`${student1Url}?tab=passport`);
    await expect(cPage.getByTestId("passport-number")).toHaveText("••••6543");
    await expect(cPage.getByRole("button", { name: "Reveal passport number" })).toHaveCount(0);
    await expect(cPage.getByText("Z9876543")).toHaveCount(0);
    await cPage.context().close();
  });

  test("another agency gets 404 on this agency's leads and students", async ({ browser }) => {
    const page = await newPage(browser);
    await signUpOwner(page, outsider.name, outsider.email, outsider.agency, outsider.slug);
    expect((await page.goto(`/${owner.slug}/leads/${lead1}`))?.status()).toBe(404);
    expect((await page.goto(student1Url))?.status()).toBe(404);
    expect((await page.goto(`/${outsider.slug}/leads/${lead1}`))?.status()).toBe(404);
    expect((await page.goto(student1Url.replace(owner.slug, outsider.slug)))?.status()).toBe(404);
    await page.context().close();
  });
});
