import { expect, test, type Browser, type Page } from "@playwright/test";
import { cleanup } from "./db";

const stamp = String(Date.now()).slice(-6);
const L = String.fromCharCode(65 + (Date.now() % 26));
const P1 = `X${L}`;
const P2 = `Y${L}`;
const S1 = `E2E Service ${stamp}`;
const S2 = `E2E Other ${stamp}`;
const C1 = `E2E Counter ${stamp}`;
const C2 = `E2E Counter B ${stamp}`;

test.describe.configure({ mode: "serial" });
test.afterAll(async () => {
  await cleanup();
});

const login = async (page: Page, who: "owner" | "staff") => {
  await page.goto("/en/login");
  await page.getByLabel("Email").fill(`${who}@queuemaster.demo`);
  await page.getByLabel("Password").fill("demo1234");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/en\/admin$/);
};
const newPage = async (browser: Browser) => (await browser.newContext()).newPage();

/** A customer takes a ticket for the first test service. */
async function take(browser: Browser, prefix = P1) {
  const page = await newPage(browser);
  await page.goto("/en");
  await page.getByTestId(`issue-${prefix}`).click();
  await expect(page).toHaveURL(/\/en\/ticket\/[\w-]+\?new=1/);
  return page;
}

test("public site: languages, kiosk, display screen, SEO files", async ({ page, request }) => {
  await page.goto("/nl");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Neem een wachtticket");
  await page.goto("/fr");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Prendre un ticket d'attente");
  await page.goto("/en");
  await expect(page.getByTestId("service-A")).toContainText("General information");
  await page.goto("/en/display");
  await expect(page.getByTestId("display")).toContainText("Now serving");
  await expect(page.getByTestId("display")).toContainText("No personal data");
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("/en");
  expect(sitemap).not.toContain("ticket");
  expect(await (await request.get("/robots.txt")).text()).toContain("Disallow: /*/ticket/");
  expect((await request.get("/en/ticket/not-a-real-token-123")).status()).toBe(404);
});

test("admin requires login; counter staff cannot open setup", async ({ page }) => {
  await page.goto("/en/admin/console");
  await expect(page).toHaveURL(/\/en\/login/);
  await login(page, "staff");
  await page.goto("/en/admin/setup");
  await expect(page).toHaveURL(/\/en\/admin\?forbidden=1/);
  await page.goto("/en/admin/console");
  await expect(page.getByRole("heading", { name: "Staff console" })).toBeVisible();
});

test("owner sets up two services and two counters", async ({ browser }) => {
  const owner = await newPage(browser);
  await login(owner, "owner");
  await owner.goto("/en/admin/setup");
  // Show up to 12 next numbers on the display, so the demo tickets that are already waiting do not hide ours.
  await owner.getByLabel("Next numbers on the display").fill("12");
  await owner.getByTestId("btn-save-rules").click();
  await expect(owner.getByTestId("flash-ok")).toBeVisible();
  for (const [prefix, name] of [[P1, S1], [P2, S2]]) {
    const f = owner.getByRole("form", { name: "Add a service" });
    await f.getByLabel("Letter(s)").fill(prefix);
    await f.getByLabel("Name").fill(name);
    await f.getByLabel("Default minutes").fill("9");
    await owner.getByTestId("btn-create-service").click();
    await expect(owner.getByTestId("flash-ok")).toBeVisible();
    await expect(owner.getByTestId(`service-${prefix}`)).toBeVisible();
  }
  for (const [name, prefix] of [[C1, P1], [C2, P2]]) {
    const f = owner.getByRole("form", { name: "Add a counter" });
    await f.getByLabel("Counter name").fill(name);
    await f.locator("label", { hasText: new RegExp(`^\\s*${prefix}\\s*$`) }).locator("input").check();
    await f.getByRole("button", { name: "Add a counter" }).click();
    await expect(owner.getByTestId("flash-ok")).toBeVisible();
    await expect(owner.getByTestId(`counter-${name}`)).toBeVisible();
  }
});

test("the demo workflow: issue tickets, call from the console, the display and the customer's ticket update live", async ({ browser }) => {
  // Four customers take tickets 101..104 (customers are anonymous: no name, no email).
  const a = await take(browser);
  const b = await take(browser);
  const c = await take(browser);
  const dd = await take(browser);
  await expect(a.getByTestId("ticket-number")).toHaveText(`${P1}101`);
  await expect(b.getByTestId("ticket-number")).toHaveText(`${P1}102`);
  await expect(c.getByTestId("ticket-number")).toHaveText(`${P1}103`);
  await expect(dd.getByTestId("ticket-number")).toHaveText(`${P1}104`);
  await expect(a.getByTestId("ticket-ahead")).toHaveText("You are next");
  await expect(dd.getByTestId("ticket-ahead")).toHaveText("3 ahead of you");
  await expect(dd.getByTestId("ticket-estimate")).toContainText("about 27 min"); // 3 ahead x 9 min (service default) / 1 open counter
  await expect(dd.locator("body")).toContainText("estimate, not a promise");

  // The public display (separate screen) and the staff console.
  const display = await newPage(browser);
  await display.goto("/en/display");
  await expect(display.getByTestId("next-number").filter({ hasText: `${P1}104` })).toBeVisible();
  const staff = await newPage(browser);
  await login(staff, "staff");
  await staff.goto("/en/admin/console");
  await staff.getByLabel("Counter", { exact: true }).selectOption({ label: C1 });
  await staff.getByRole("button", { name: "Open console" }).click();
  await staff.getByTestId("call-next").click();
  await expect(staff.getByTestId("current-number")).toHaveText(`${P1}101`);

  // Live updates without any reload by the test: the pages refresh themselves (polling).
  await expect(display.getByTestId("serving-row").filter({ hasText: `${P1}101` })).toContainText(C1, { timeout: 15_000 });
  await expect(display.getByTestId("next-number").filter({ hasText: `${P1}101` })).toHaveCount(0);
  await expect(a.getByTestId("ticket-called")).toContainText(C1, { timeout: 15_000 });
  await expect(a.getByTestId("ticket-card")).toHaveAttribute("data-status", "CALLED");
  await expect(dd.getByTestId("ticket-ahead")).toHaveText("2 ahead of you", { timeout: 15_000 });
  const displayText = await display.locator("body").innerText();
  expect(displayText).not.toMatch(/@|token/i); // nothing personal on the public screen

  // Recall, start serving, complete.
  await staff.getByTestId("recall").click();
  await expect(a.getByTestId("ticket-called")).toContainText("2 time(s)", { timeout: 15_000 });
  await staff.getByTestId("start").click();
  await expect(a.getByTestId("ticket-serving")).toContainText(C1, { timeout: 15_000 });
  await staff.getByTestId("complete").click();
  await expect(a.getByTestId("ticket-status")).toHaveText("Done", { timeout: 15_000 });
  await expect(staff.getByTestId("idle")).toBeVisible();

  // The next customer does not show up: recalled twice, then skipped.
  await staff.getByTestId("call-next").click();
  await expect(staff.getByTestId("current-number")).toHaveText(`${P1}102`);
  await expect(b.getByTestId("ticket-called")).toBeVisible({ timeout: 15_000 });
  await staff.getByTestId("skip").click();
  await expect(b.getByTestId("ticket-status")).toHaveText("Skipped", { timeout: 15_000 });
  await expect(b.locator("body")).toContainText("Please take a new ticket");

  // Ticket 103 needs the other service: transfer it. It keeps its number and joins the other queue.
  await staff.getByTestId("call-next").click();
  await expect(staff.getByTestId("current-number")).toHaveText(`${P1}103`);
  const toValue = await staff.locator("#to option", { hasText: P2 }).first().getAttribute("value");
  await staff.locator("#to").selectOption(toValue!);
  await staff.getByTestId("transfer").click();
  await expect(staff.getByTestId("idle")).toBeVisible();
  await expect(c.getByTestId("ticket-status")).toHaveText("Waiting", { timeout: 15_000 });
  await expect(c.getByTestId("ticket-number")).toHaveText(`${P1}103`);
  await expect(c.locator("body")).toContainText("number stays the same");
  await expect(staff.getByTestId(`queue-${P2}`)).toContainText("1 waiting");

  // The second counter (it handles only the other service) calls it.
  const staff2 = await newPage(browser);
  await login(staff2, "staff");
  await staff2.goto("/en/admin/console");
  await staff2.getByLabel("Counter", { exact: true }).selectOption({ label: C2 });
  await staff2.getByRole("button", { name: "Open console" }).click();
  await staff2.getByTestId("call-next").click();
  await expect(staff2.getByTestId("current-number")).toHaveText(`${P1}103`);
  await expect(c.getByTestId("ticket-called")).toContainText(C2, { timeout: 15_000 });
  await staff2.getByTestId("start").click();
  await staff2.getByTestId("complete").click();
  await expect(c.getByTestId("ticket-status")).toHaveText("Done", { timeout: 15_000 });

  // Customer 104 leaves the queue from their own page and disappears from the display.
  await dd.getByTestId("leave").click();
  await expect(dd.getByTestId("ticket-status")).toHaveText("Left the queue");
  await display.reload();
  await expect(display.getByTestId("next-number").filter({ hasText: `${P1}104` })).toHaveCount(0);
  await staff.goto("/en/admin/tickets");
  expect(await staff.getByTestId("ticket-row").filter({ hasText: P1 }).count()).toBe(4);
});

test("dashboard numbers and history; the closed screen and the display announcement are controlled by the owner", async ({ browser }) => {
  const owner = await newPage(browser);
  await login(owner, "owner");
  await expect(owner.getByTestId("stat-completed")).not.toHaveText("0");
  await expect(owner.getByTestId("stat-avg")).not.toHaveText("0");
  await expect(owner.getByTestId("history").locator("tbody tr")).toHaveCount(7);

  // Close today in the setup: the kiosk shows the closed message and tickets cannot be issued.
  const dow = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Brussels", weekday: "short" }).formatToParts(new Date()).find((p) => p.type === "weekday")!.value;
  const idx = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(dow);
  await owner.goto("/en/admin/setup");
  await owner.getByTestId(`hours-${idx}`).getByLabel("Closed").check();
  await owner.getByTestId("btn-save-hours").click();
  await expect(owner.getByTestId("flash-ok")).toBeVisible();
  const kiosk = await newPage(browser);
  await kiosk.goto("/en");
  await expect(kiosk.getByTestId("kiosk-closed")).toBeVisible();
  await expect(kiosk.getByTestId(`issue-${P1}`)).toBeDisabled();
  await owner.goto("/en/admin/setup");
  await owner.getByTestId(`hours-${idx}`).getByLabel("Closed").uncheck();
  await owner.getByTestId("btn-save-hours").click();
  await expect(owner.getByTestId("flash-ok")).toBeVisible();
  await kiosk.reload();
  await expect(kiosk.getByTestId("kiosk-closed")).toHaveCount(0);

  // The announcement on the public display.
  await owner.goto("/en/admin/setup");
  await owner.getByLabel("Announcement on the display (optional)").fill(`E2E announcement ${stamp}`);
  await owner.getByTestId("btn-save-rules").click();
  await expect(owner.getByTestId("flash-ok")).toBeVisible();
  await kiosk.goto("/en/display");
  await expect(kiosk.getByTestId("announcement")).toContainText(`E2E announcement ${stamp}`);
});
