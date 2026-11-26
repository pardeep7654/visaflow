import { expect, test, type Browser, type Page } from "@playwright/test";
import { latestMail, linkFrom, login, resetRateLimits, setAgencyPlan, signUpOwner } from "./helpers";

const run = Date.now().toString(36);
const owner = { name: "Team Owner", email: `team-owner-${run}@e2e.test`, agency: `Team Agency ${run}`, slug: `e2e-team-${run}` };
const counsellor = { name: "Simran Kaur", email: `counsellor-${run}@e2e.test` };
const outsider = { name: "Outside Owner", email: `outsider-${run}@e2e.test`, agency: `Outside Agency ${run}`, slug: `e2e-out-${run}` };

async function newPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  return context.newPage();
}

test.describe.serial("Phase 2 — agency & team management", () => {
  let ownerPage: Page;

  test.beforeAll(async ({ browser }) => {
    await resetRateLimits();
    ownerPage = await newPage(browser);
    await signUpOwner(ownerPage, owner.name, owner.email, owner.agency, owner.slug);
  });

  test.afterAll(async () => {
    await ownerPage.context().close();
  });

  test("owner sees the team dashboard and navigation for admin modules", async () => {
    const page = ownerPage;
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Team" }).click();
    await expect(page).toHaveURL(new RegExp(`/${owner.slug}/team$`));
    await expect(page.getByRole("heading", { name: "Team", exact: true })).toBeVisible();
    await expect(page.getByText("Total employees")).toBeVisible();
    await expect(page.getByText("1 / 2")).toBeVisible(); // Starter: 2 users
    await expect(page.getByRole("region", { name: "Employees by role" })).toContainText("Owner");
    await expect(page.getByRole("region", { name: "Employees by branch" })).toContainText("Head Office");
    await expect(page.getByRole("cell", { name: new RegExp(owner.name) })).toBeVisible();
  });

  test("owner invites a counsellor; the invitation is pending and the plan's seats fill up", async () => {
    const page = ownerPage;
    await page.getByRole("button", { name: "Invite employee" }).click();
    const dialog = page.getByRole("dialog", { name: "Invite an employee" });
    await dialog.getByLabel("Work email").fill(counsellor.email);
    // Counsellor is the default role; it requires a branch.
    await dialog.getByRole("button", { name: "Send invitation" }).click();
    await expect(dialog.getByText("Select a branch for this role")).toBeVisible();
    await dialog.getByLabel("Branch").click();
    await page.getByRole("option", { name: /Head Office/ }).click();
    await dialog.getByRole("button", { name: "Send invitation" }).click();
    await expect(page.getByText("Invitation sent")).toBeVisible();

    await expect(page.getByRole("heading", { name: /Pending invitations/ })).toBeVisible();
    await expect(page.getByText(counsellor.email)).toBeVisible();
    await expect(page.getByText("2 / 2")).toBeVisible();
    await expect(page.getByRole("button", { name: "Invite employee" })).toBeDisabled();
  });

  test("the invitee creates an account from the link and joins with restricted access", async ({ browser }) => {
    const page = await newPage(browser);
    const link = linkFrom(await latestMail(counsellor.email, "invitation"));
    expect(link).toContain("/invite?token=");

    await page.goto(link);
    await expect(page.getByRole("heading", { name: `Join ${owner.agency}` })).toBeVisible();
    await expect(page.getByText(/to join as Counsellor at the Head Office branch/)).toBeVisible();
    await page.getByLabel("Full name").fill(counsellor.name);
    await page.getByLabel("Password", { exact: true }).fill("Counsellor-pass-1");
    await page.getByLabel("Confirm password").fill("Counsellor-pass-1");
    await page.getByRole("button", { name: "Create account & join" }).click();

    await expect(page).toHaveURL(new RegExp(`/${owner.slug}/dashboard\\?joined=1`));
    await expect(page.getByText(`Welcome to ${owner.agency}!`)).toBeVisible();
    await expect(page.getByText("You've joined the team as Counsellor.")).toBeVisible();

    // Permission-filtered navigation.
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Branches" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Team" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Settings" })).toHaveCount(0);

    // Server-side enforcement, not just hidden links.
    expect((await page.goto(`/${owner.slug}/team`))?.status()).toBe(404);
    expect((await page.goto(`/${owner.slug}/settings`))?.status()).toBe(404);
    expect((await page.goto(`/${owner.slug}/settings/permissions`))?.status()).toBe(404);

    // The link is single-use.
    await page.goto(link);
    await expect(page.getByText("This invitation has already been accepted.")).toBeVisible();

    // Branch page is read-only for counsellors.
    await page.goto(`/${owner.slug}/branches`);
    await expect(page.getByRole("article", { name: "Branch Head Office" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Actions for/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "New branch" })).toHaveCount(0);

    await page.context().close();
  });

  test("owner changes the member's role, then deactivation locks them out immediately", async ({ browser }) => {
    const page = ownerPage;
    await page.goto(`/${owner.slug}/team`);
    await expect(page.getByRole("heading", { name: /Pending invitations/ })).toHaveCount(0);
    const row = page.getByRole("row", { name: new RegExp(counsellor.name) });
    await expect(row).toContainText("Counsellor");

    await row.getByRole("button", { name: `Actions for ${counsellor.name}` }).click();
    await page.getByRole("menuitem", { name: "Change role & branch" }).click();
    const dialog = page.getByRole("dialog", { name: `Change access — ${counsellor.name}` });
    await dialog.getByLabel("Role").click();
    await page.getByRole("option", { name: "Document Executive" }).click();
    await dialog.getByRole("button", { name: "Save access" }).click();
    await expect(page.getByText(`Access updated for ${counsellor.name}`)).toBeVisible();
    await expect(page.getByRole("row", { name: new RegExp(counsellor.name) })).toContainText("Document Executive");

    // Member signs in, then gets deactivated.
    const memberPage = await newPage(browser);
    await login(memberPage, counsellor.email, "Counsellor-pass-1");
    await expect(memberPage).toHaveURL(new RegExp(`/${owner.slug}/dashboard`));

    await page.getByRole("row", { name: new RegExp(counsellor.name) }).getByRole("button", { name: `Actions for ${counsellor.name}` }).click();
    await page.getByRole("menuitem", { name: "Deactivate" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate" }).click();
    await expect(page.getByText(`${counsellor.name} deactivated`)).toBeVisible();
    await expect(page.getByText("1 / 2")).toBeVisible(); // seat freed

    const res = await memberPage.goto(`/${owner.slug}/dashboard`);
    expect(res?.status()).toBe(404);
    await memberPage.context().close();
  });

  test("owner edits the agency profile and customises role permissions", async () => {
    const page = ownerPage;
    await page.goto(`/${owner.slug}/settings`);
    await page.getByLabel("GSTIN").fill("03ABCDE1234F1Z5");
    await page.getByLabel("About the agency").fill("Study visas for Canada and Australia.");
    await page.getByLabel("PIN code").fill("160055");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Agency profile saved")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("GSTIN")).toHaveValue("03ABCDE1234F1Z5");

    // Bad input is rejected with a field error.
    await page.getByLabel("PIN code").fill("12");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Enter a 6-digit PIN code")).toBeVisible();

    await page.getByRole("link", { name: "Roles & permissions" }).click();
    const cell = page.getByRole("checkbox", { name: "Counsellor: Delete leads" });
    await expect(cell).not.toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Admin: Manage subscription & billing" })).toBeDisabled();
    await expect(page.getByRole("checkbox", { name: "Owner: Delete leads" })).toBeDisabled();
    await cell.check();
    await page.getByRole("button", { name: "Save permissions" }).click();
    await expect(page.getByText("Counsellor permissions saved")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("checkbox", { name: "Counsellor: Delete leads" })).toBeChecked();
    await expect(page.getByText("Customised")).toBeVisible();
  });

  test("branch management: Starter shows the limit; Pro can add a branch and move the head office", async () => {
    const page = ownerPage;
    await page.goto(`/${owner.slug}/branches`);
    await expect(page.getByText(/1 of 1 active branch on your Starter plan/)).toBeVisible();
    await expect(page.getByText("Branch limit reached.", { exact: false })).toBeVisible();

    await setAgencyPlan(owner.slug, "PRO");
    await page.reload();
    await page.getByRole("button", { name: "New branch" }).click();
    const dialog = page.getByRole("dialog", { name: "New branch" });
    await dialog.getByLabel("Branch name").fill("Ludhiana");
    await dialog.getByLabel("Branch code").fill("ldh");
    await dialog.getByLabel("City").fill("Ludhiana");
    await dialog.getByLabel("State / UT").click();
    await page.getByRole("option", { name: "Punjab" }).click();
    await dialog.getByRole("button", { name: "Create branch" }).click();
    await expect(page.getByText("Branch created")).toBeVisible();

    const card = page.getByRole("article", { name: "Branch Ludhiana" });
    await expect(card).toContainText("LDH");
    await card.getByRole("button", { name: "Actions for Ludhiana" }).click();
    await page.getByRole("menuitem", { name: "Set as head office" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Set as head office" }).click();
    await expect(page.getByText("Ludhiana is now the head office")).toBeVisible();
    await expect(page.getByRole("article", { name: "Branch Ludhiana" })).toContainText("Head office");
    await expect(page.getByRole("article", { name: "Branch Head Office" })).not.toContainText("Head office", { ignoreCase: false });
  });

  test("an owner of another agency cannot reach this agency's admin pages or logo", async ({ browser }) => {
    const page = await newPage(browser);
    await signUpOwner(page, outsider.name, outsider.email, outsider.agency, outsider.slug);
    for (const path of ["team", "branches", "settings", "settings/permissions", "dashboard"]) {
      expect((await page.goto(`/${owner.slug}/${path}`))?.status(), path).toBe(404);
    }
    expect((await page.request.get(`/api/agencies/${owner.slug}/logo`)).status()).toBe(404);
    // Agency switcher only lists the outsider's own agency.
    await page.goto(`/${outsider.slug}/dashboard`);
    await page.getByRole("button", { name: "Switch agency" }).click();
    await expect(page.getByRole("menuitem", { name: new RegExp(owner.agency) })).toHaveCount(0);
    await page.context().close();
  });
});
