// Run on a production build with: node --env-file=.env.local scripts/verify-volume.mjs
// All synthetic records and the private server use the local integration-test schema.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { unzipSync } from "fflate";
import pg from "pg";
import { chromium } from "playwright-core";
import { metrics, money } from "../src/domain/finance.ts";
import { checkExcelDownload } from "./check-excel-download.mjs";

const schema = "infocus_po_tracker_test";
const url = new URL(process.env.DATABASE_URL);
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname), "Use a local PostgreSQL database");
const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise((done) => probe.close(done));
const origin = "http://127.0.0.1:" + port;
const env = { ...process.env, APP_URL: origin, DATABASE_SCHEMA: schema,
  PO_DOCUMENT_DIR: resolve(".private/integration-documents"), NEXT_TELEMETRY_DISABLED: "1" };
assert.equal(spawnSync(process.execPath, ["scripts/db-setup.mjs", "--local-admin"], { env, stdio: "inherit" }).status, 0);
const db = new pg.Client({ connectionString: url.href, options: "-c search_path=" + schema + ",pg_catalog" });
await db.connect();
assert.equal((await db.query("select current_schema() as name")).rows[0].name, schema);
const tag = "000 Load " + randomUUID().slice(0, 8);
let server, browser, seeded = false;
try {
  await db.query("BEGIN");
  await db.query("SELECT set_config('tracker.fixture', $1, false)", [tag]);
  // The first company has 120 people, so its report alone contains 3,600 entries.
  await db.query(`
    CREATE TEMP TABLE load_companies AS SELECT i, gen_random_uuid() AS id FROM generate_series(1,120) i;
    CREATE TEMP TABLE load_projects AS SELECT i, gen_random_uuid() AS id, id AS company_id FROM load_companies;
    CREATE TEMP TABLE load_people AS
      SELECT n, gen_random_uuid() AS id, p.company_id, p.id AS project_id
      FROM generate_series(1,360) n JOIN load_projects p ON p.i = CASE WHEN n <= 120 THEN 1 ELSE 2 + (n - 121) % 119 END;
    CREATE TEMP TABLE load_orders AS
      SELECT i, gen_random_uuid() AS id, p.company_id, p.id AS person, p.project_id,
             make_date(2030 + ((i - 1) / 360), 1, 1) AS start
      FROM generate_series(1,1800) i JOIN load_people p ON p.n=1+(i-1)%360;
    INSERT INTO companies(id,name) SELECT id,current_setting('tracker.fixture') || ' Company ' || lpad(i::text,3,'0') FROM load_companies;
    INSERT INTO company_profit_shares(company_id,name,percentage,position)
      SELECT c.id,'Partner ' || lpad(s::text,3,'0'),
        CASE WHEN c.i=1 THEN 0.5 WHEN s=1 THEN 60 ELSE 40 END,s
      FROM load_companies c CROSS JOIN LATERAL generate_series(1,CASE WHEN c.i=1 THEN 200 ELSE 2 END) s
      WHERE c.i=1 OR c.i%2=0;
    INSERT INTO projects(id,company_id,name) SELECT id,company_id,'Project ' || i FROM load_projects;
    INSERT INTO resources(id,company_id,name) SELECT id,company_id,current_setting('tracker.fixture') || ' Person ' || lpad(n::text,3,'0') FROM load_people;
    INSERT INTO resource_projects(resource_id,project_id,daily_cost) SELECT id,project_id,50 FROM load_people;
    INSERT INTO orders(id,company_id,number,project_id,workflow,po_start_date,po_end_date)
      SELECT id,company_id,current_setting('tracker.fixture') || '-PO-' || lpad(i::text,4,'0'),project_id,'date-range',
             start,(start + interval '6 months - 1 day')::date FROM load_orders;
    INSERT INTO assignments(order_id,resource_id,company_id,billing_rate,daily_cost)
      SELECT id,person,company_id,100,50 FROM load_orders;
    INSERT INTO assignments(order_id,resource_id,company_id,billing_rate,daily_cost)
      SELECT o.id,p.id,o.company_id,100,50 FROM load_orders o JOIN load_people p ON p.n=2 WHERE o.i=1;
    INSERT INTO entries(order_id,resource_id,month,rate,worked_days,billed_days,unbilled_days,cost_per_day,tax_rate,expenses,bonus,bgv,
                        po_start_date,po_end_date,billing_coverage)
      SELECT o.id,CASE WHEN o.i=1 AND extract(month FROM m.start)::int % 2=0
        THEN (SELECT id FROM load_people WHERE n=2) ELSE o.person END,m.start,100,20,18,2,
        CASE WHEN o.company_id=(SELECT id FROM load_companies WHERE i=120) THEN 100 ELSE 50 END,
        10,0,0,0,m.start,m.start + interval '1 month - 1 day','month'
      FROM load_orders o CROSS JOIN LATERAL generate_series(o.start, o.start + interval '5 months', interval '1 month') m(start);
  `);
  await db.query("COMMIT");
  seeded = true;
  console.log("Fixture: 10,800 monthly entries, 1,800 POs, 360 resources, 120 projects and 120 companies across five years; up to 200 stakeholders per company.");
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)],
    { env, windowsHide: true, stdio: ["ignore", "ignore", "inherit"] });
  for (let i = 0; i < 80; i++) {
    if ((await fetch(origin + "/login").catch(() => null))?.ok) break;
    if (server.exitCode !== null) throw Error("The isolated tracker stopped on startup");
    await new Promise((done) => setTimeout(done, 250));
  }
  const executablePath = process.env.CHROME_PATH || ["C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(existsSync);
  assert.ok(executablePath, "Set CHROME_PATH to an installed Chromium browser");
  browser = await chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ viewport: { width: 1536, height: 864 }, reducedMotion: "reduce", serviceWorkers: "block" });
  const credentials = JSON.parse(await readFile(".local-credentials.json", "utf8"));
  assert.ok((await context.request.post(origin + "/api/login", { data: credentials })).ok());
  const fetching = performance.now();
  const response = await context.request.get(origin + "/api/workspace");
  assert.ok(response.ok());
  const payload = await response.body();
  const snapshot = JSON.parse(payload);
  assert.equal(snapshot.inrOrders.filter((order) => order.number.startsWith(tag)).length, 1800);
  const fixtureOrders = new Set(snapshot.inrOrders.filter((order) => order.number.startsWith(tag)).map((order) => order.id));
  assert.equal(snapshot.inrEntries.filter((entry) => fixtureOrders.has(entry.orderId)).length, 10800);
  console.log("Full workspace fetch and JSON validation: " + Math.round(performance.now() - fetching) + " ms, " +
    (payload.byteLength / (1024 * 1024)).toFixed(1) + " MiB of uncompressed JSON.");
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text() + " " + message.location().url);
  });
  const measurements = [];
  const nav = page.getByRole("navigation", { name: "Workspace navigation" });
  const started = performance.now();
  await page.goto(origin);
  await nav.waitFor();
  await page.getByRole("slider", { name: "Inspect financial performance by period" }).waitFor();
  console.log("Initial dashboard navigation and chart ready in " + Math.round(performance.now() - started) + " ms.");
  assert.equal(await page.locator(".db-issues-list tbody tr").count(), 50);
  async function measured(label, click, content) {
    const start = performance.now();
    await click();
    await page.locator(content).first().waitFor();
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const rendered = await page.locator(content).count();
    measurements.push({ page: label, ms: Math.round(performance.now() - start), visibleRecords: rendered });
    assert.ok(rendered <= 50, label + " mounted " + rendered + " records");
  }
  async function checkScrollable(region, checkHeader = false) {
    const dimensions = await region.evaluate(el => ({
      height: el.clientHeight, content: el.scrollHeight, viewport: window.innerHeight,
    }));
    assert.ok(dimensions.height > 0 && dimensions.height < dimensions.viewport && dimensions.content > dimensions.height);
    await region.focus();
    await page.keyboard.press("PageDown");
    await region.evaluate(el => new Promise((resolve, reject) => {
      const deadline = performance.now() + 3000;
      function verify() {
        if (el.scrollTop > 0) resolve();
        else if (performance.now() >= deadline) reject(new Error("PageDown did not scroll " + el.getAttribute("aria-label")));
        else requestAnimationFrame(verify);
      }
      verify();
    }));
    if (checkHeader) assert.ok(await region.evaluate(el => {
      const head = el.querySelector("thead");
      return head && Math.abs(head.getBoundingClientRect().top - el.getBoundingClientRect().top) <= 2;
    }), "The table column headings remain visible inside the scrolling region");
  }
  const ranking = page.getByRole("region", { name: "Profit ranking", exact: true });
  await page.getByRole("button", { name: /^Show all \d+$/ }).click();
  await checkScrollable(ranking);
  await page.getByRole("button", { name: "Next page of Profit ranking" }).click();
  assert.equal(await ranking.evaluate(el => el.scrollTop), 0);
  await page.getByRole("button", { name: "Show top 5" }).click();
  const section = (label) => () => nav.getByRole("button", { name: label, exact: true }).click();
  const records = "main table tbody > tr";
  const register = page.getByPlaceholder("Search purchase orders");
  await measured("Purchase orders", section("Purchase orders"), records);
  await measured("Purchase orders, Classic", () => page.getByRole("button", { name: "Classic", exact: true }).click(), records);
  await page.getByRole("button", { name: /Next page of Purchase orders/i }).click();
  const lastPage = page.getByRole("button", { name: /Last page of Purchase orders/i });
  await lastPage.click();
  assert.ok(await lastPage.isDisabled());
  const summary = page.locator(".inr-summary-card");
  const worked = summary.filter({ has: page.getByText("Worked Days", { exact: true }) }).locator("dd");
  const workTotal = [...snapshot.entries, ...snapshot.inrEntries].reduce((sum, row) => sum + row.workedDays, 0);
  assert.equal(Number((await worked.innerText()).replaceAll(",", "")), workTotal, "Changing page preserves full register totals");
  const lastPO = tag + "-PO-1800";
  await register.fill(lastPO);
  await page.waitForFunction(() => document.querySelectorAll("main table tbody > tr").length === 1);
  assert.equal(await summary.filter({ has: page.getByText("Total POs", { exact: true }) }).locator("dd").innerText(), "1");
  assert.ok((await page.locator(records).allTextContents()).every((text) => text.includes(lastPO)));
  assert.equal(await worked.innerText(), "120");
  assert.equal(await summary.filter({ has: page.getByText("Revenue (INR)", { exact: true }) }).locator("dd").innerText(), "₹10,800.00");
  await register.fill(tag);
  await page.getByRole("combobox", { name: "Date filter", exact: true }).click();
  await page.getByRole("option", { name: "Custom range", exact: true }).click();
  const registerRange = page.getByRole("dialog", { name: "Custom date range" });
  await registerRange.getByLabel("From").fill("2034-02-01");
  await registerRange.getByLabel("To").fill("2034-02-14");
  await measured("Purchase orders, 14-day filter", async () => {
    await registerRange.getByRole("button", { name: "Apply range" }).click();
    // 360 February entries, 14 of 28 covered days. The full-month revenue is ₹1,800 per entry.
    await summary.filter({ has: page.getByText("Revenue (INR)", { exact: true }) }).getByText("₹3,24,000.00", { exact: true }).waitFor();
  }, records);
  assert.equal(await page.locator(records).count(), 50);
  for (const label of ["Company reports", "Per-PO Summary", "Per-Resource Profitability"]) {
    await measured(label, section(label), records);
    if (label === "Company reports") {
      await page.getByRole("combobox", { name: "Company", exact: true }).click();
      const options = page.getByRole("option");
      assert.ok(await options.count() <= 24, "The large company dropdown renders a window of options");
      await page.keyboard.press("End");
      await page.keyboard.press("Home");
      await page.getByRole("option", { name: tag + " Company 001", exact: true }).click();
      const companyPager = page.getByRole("navigation", { name: /Company reports pages/i });
      await companyPager.getByText("1–50 of 600", { exact: true }).waitFor();
      assert.equal(await page.locator(records).count(), 50);
    }
    await measured(label + ", Classic", () => page.getByRole("button", { name: "Classic", exact: true }).click(), records);
    if (label === "Company reports") {
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "Export Excel" }).click();
      const archive = unzipSync(await readFile(await (await download).path()));
      const sheet = new TextDecoder().decode(archive["xl/worksheets/sheet1.xml"]);
      assert.equal(sheet.match(/<row\b/g)?.length, 602, "3,600 billing entries export as 600 PO rows plus the header and total");

      const company = tag + " Company 001";
      const number = tag + "-PO-0001";
      const report = page.getByRole("table", { name: company + " report", exact: true });
      const poRows = report.locator("tbody tr").filter({ has: page.getByRole("link", { name: number, exact: true }) });
      const search = page.getByPlaceholder("Search report records");
      await search.fill(tag + " Person 002");
      await poRows.getByText("₹10,800.00", { exact: true }).waitFor();
      assert.equal(await poRows.count(), 1, "Searching by resource preserves the entire shared PO");
      await search.fill(number);
      for (const style of ["Grouped", "Classic"]) {
        await page.getByRole("group", { name: "Company report view" }).getByRole("button", { name: style }).click();
        assert.equal(await report.locator("tbody tr").count(), 1);
        const billingMonths = poRows.locator("td").nth(1).getByRole("button");
        await billingMonths.click();
        const dialog = page.getByRole("dialog");
        assert.deepEqual(await dialog.getByRole("list", { name: "2030" }).getByRole("listitem").allTextContents(),
          ["Jan", "Feb", "Mar", "Apr", "May", "Jun"]);
        await page.keyboard.press("Escape");
        await checkExcelDownload(page, report, style, { Company: company, Search: number });
      }
      await page.getByRole("combobox", { name: "Date filter", exact: true }).click();
      await page.getByRole("option", { name: "Custom range", exact: true }).click();
      const dates = page.getByRole("dialog", { name: "Custom date range" });
      await dates.getByLabel("From").fill("2030-02-01");
      await dates.getByLabel("To").fill("2030-02-28");
      await dates.getByRole("button", { name: "Apply range" }).click();
      for (const style of ["Grouped", "Classic"]) {
        await page.getByRole("group", { name: "Company report view" }).getByRole("button", { name: style }).click();
        await poRows.getByRole("button", { name: "Feb 2030", exact: true }).waitFor();
        await poRows.getByText("₹1,800.00", { exact: true }).waitFor();
        await report.locator("tfoot").getByText("₹620.00", { exact: true }).waitFor();
        await poRows.getByRole("button", { name: "2 resources", exact: true }).click();
        const detail = page.getByRole("dialog", { name: "Resources for " + number });
        const headers = await detail.getByRole("columnheader").allTextContents();
        const posted = { Revenue: 1800, Cost: 1000, Expenses: 0, Bonus: 0, BGV: 0, Tax: 180, "Net profit": 620 };
        for (const person of ["001", "002"]) {
          const resource = detail.getByRole("row").filter({ has: page.getByRole("link", { name: tag + " Person " + person }) });
          const cells = await resource.locator(":scope > *").allTextContents();
          for (const [label, amount] of Object.entries(posted)) {
            assert.equal(cells[headers.indexOf(label)], money(person === "002" ? amount : 0), "Filtered resource " + person + " " + label);
          }
        }
        await page.keyboard.press("Escape");
        await checkExcelDownload(page, report, style, { Company: company, Search: number });
      }
    }
  }
  await measured("Resources", section("Resources"), ".dir-resource-row");
  await page.getByPlaceholder("Search people").fill(tag + " Person 360");
  await page.getByRole("button", { name: "Open " + tag + " Person 360 resource profile" }).click();
  await page.getByRole("heading", { name: "Project assignments", exact: true }).waitFor();
  await measured("Resource project activity", () => page.getByRole("button", { name: "Project activity", exact: true }).click(),
    "main .activity-project-row");
  await page.getByRole("combobox", { name: "Activity year" }).click();
  await page.getByRole("option", { name: "2030", exact: true }).click();
  const activityCards = page.locator('dl[aria-label="Yearly activity totals"] dd');
  assert.deepEqual(await activityCards.allTextContents(), ["120", "108", "12", "90%"]);
  const activityMonths = page.getByRole("table", { name: "Monthly working days" });
  await activityMonths.getByRole("button", { name: "Apr 2030", exact: true }).click();
  const activityProjects = page.getByRole("table", { name: "Project days for April 2030" });
  assert.deepEqual((await activityProjects.locator("tfoot td").allTextContents()).slice(0, 3), ["20", "18", "2"]);
  await activityProjects.getByRole("button", { name: /^Purchase orders for/ }).click();
  assert.equal(await activityProjects.getByRole("link").count(), 1);
  await page.getByRole("button", { name: /^Project assignments/ }).click();
  await page.getByRole("button", { name: /^View purchase orders for/ }).click();
  await page.getByRole("heading", { name: "Assigned purchase orders", exact: true }).waitFor();
  const projectURL = page.url();
  const projectFilter = page.getByRole("combobox", { name: "Filter orders by project" });
  const assignedProject = await projectFilter.innerText();
  assert.ok(assignedProject.includes("Project "), "Opening an assignment should select its project");
  await page.getByRole("button", { name: "Edit resource", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("heading", { name: "Assigned purchase orders", exact: true }).waitFor();
  assert.equal(page.url(), projectURL);
  assert.equal(await projectFilter.innerText(), assignedProject);
  await page.getByRole("button", { name: /^Billing ledger/ }).click();
  const filter = page.getByRole("combobox", { name: "Filter ledger by PO" });
  await filter.click();
  await page.getByRole("option", { name: lastPO, exact: true }).click();
  const ledgerURL = page.url();
  const openEntry = page.getByRole("button", { name: /Open .+ billing entry for/ }).first();
  await openEntry.click();
  const detail = page.getByRole("dialog", { name: "Billing entry details" });
  await detail.getByRole("button", { name: "Edit billing entry", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Edit monthly billing" });
  await editor.getByLabel("Remark", { exact: true }).fill("Edited by isolated browser check");
  await editor.getByRole("button", { name: "Save changes", exact: true }).click();
  await editor.waitFor({ state: "hidden" });
  assert.equal(page.url(), ledgerURL, "A successful edit returns to the same filtered ledger");
  assert.ok((await filter.innerText()).includes(lastPO));
  assert.equal((await db.query("SELECT count(*)::int AS count FROM entries e JOIN load_orders o ON o.id=e.order_id WHERE o.i=1800 AND e.remark=$1",
    ["Edited by isolated browser check"])).rows[0].count, 1);
  await measured("Companies", section("Companies"), ".dir-companyrow");
  await page.getByRole("button", { name: "Open " + tag + " Company 001", exact: true }).click();
  await measured("Company billing history", () => page.getByRole("button", { name: /^Billing history/ }).click(), records);
  await checkScrollable(page.getByRole("region", { name: "Billing ledger entries", exact: true }), true);
  const companyLedger = page.getByRole("navigation", { name: "Billing ledger pages" });
  await companyLedger.getByRole("button", { name: "Last page of Billing ledger" }).click();
  const lastLedgerRange = companyLedger.getByText("3,551–3,600 of 3,600", { exact: true });
  await lastLedgerRange.waitFor();
  const companyLedgerURL = page.url();
  await openEntry.click();
  await detail.getByRole("button", { name: "Close dialog" }).click();
  await detail.waitFor({ state: "hidden" });
  assert.equal(page.url(), companyLedgerURL);
  await lastLedgerRange.waitFor();
  await measured("Profit sharing", section("Profit sharing"), '[aria-label="Company allocations"] button[aria-label^="View allocations for "]');
  const companyList = page.getByRole("region", { name: "Company allocations", exact: true });
  const companyChoice = (n) => tag + " Company " + String(n).padStart(3, "0");
  const findCompany = companyList.getByRole("searchbox", { name: "Search companies" });
  const shareDetail = page.getByRole("region", { name: "Stakeholder allocation", exact: true });
  const shareList = shareDetail.getByRole("table", { name: "Stakeholder shares" });
  const findStakeholder = shareDetail.getByRole("searchbox", { name: "Search stakeholders" });
  const financialSummary = page.locator('dl[aria-label="Allocation summary"]');
  const filteredNet = financialSummary.getByText("Net profit", { exact: true }).locator("xpath=following-sibling::dd[1]");
  const initialNet = await filteredNet.innerText();
  async function inspectSharing(n) {
    const name = companyChoice(n);
    await findCompany.fill(name);
    await companyList.getByRole("button", { name: "View allocations for " + name, exact: true }).click();
    await shareDetail.getByRole("heading", { name, exact: true }).waitFor();
  }
  const lastCompanyPage = page.getByRole("button", { name: "Last page of Company allocations" });
  await lastCompanyPage.click();
  assert.ok(await lastCompanyPage.isDisabled());
  await page.getByRole("button", { name: "First page of Company allocations" }).click();
  assert.equal(await companyList.locator('button[aria-label^="View allocations for "]').count(), 12);
  await inspectSharing(120);
  const lossCompany = snapshot.companies.find(c => c.name === companyChoice(120));
  const loss = snapshot.inrEntries.filter(e => e.companyId === lossCompany.id).reduce((total, e) => total + metrics(e).profit, 0);
  assert.ok(loss < 0);
  await shareList.getByRole("row").filter({ hasText: "Partner 001" }).getByText(money(loss * 0.6), { exact: true }).waitFor();
  await inspectSharing(1);
  assert.equal(await filteredNet.innerText(), initialNet, "Inspecting a company preserves the portfolio total");
  await shareDetail.getByText("Other 195 stakeholders · 97.5%", { exact: true }).waitFor();
  assert.equal(await shareList.locator("tbody tr").count(), 12);
  const lastSharePage = page.getByRole("button", { name: "Last page of Stakeholder allocations" });
  await lastSharePage.click();
  assert.ok(await lastSharePage.isDisabled());
  assert.equal(await shareList.locator("tbody tr").count(), 8, "200 stakeholders fit into 12-row pages");
  await findStakeholder.fill("Partner 200");
  const selectedShare = shareList.getByRole("row").filter({ hasText: "Partner 200" });
  await selectedShare.getByText(money(3600 * 620 * 0.005), { exact: true }).waitFor();
  await shareDetail.locator(".sharing-total").getByText(money(3600 * 620), { exact: true }).waitFor();
  await shareDetail.getByRole("button", { name: "Manage shares" }).click();
  const shareEditor = page.getByRole("dialog", { name: /Manage shares/ });
  const saveShares = shareEditor.getByRole("button", { name: "Save shares" });
  assert.ok(await saveShares.isDisabled());
  await shareEditor.getByRole("button", { name: "Last page of Stakeholder editor" }).click();
  const lastName = shareEditor.getByRole("textbox", { name: "Stakeholder name 200", exact: true });
  await lastName.fill("");
  assert.ok(await saveShares.isDisabled(), "A missing name on any page blocks the complete save");
  const renamed = "Partner 200 updated";
  await lastName.fill(renamed);
  await shareEditor.getByRole("button", { name: "First page of Stakeholder editor" }).click();
  await shareEditor.getByRole("button", { name: "Remove Partner 001", exact: true }).click();
  const removal = page.getByRole("dialog", { name: "Delete profit share", exact: true });
  assert.ok(await removal.getByRole("button", { name: "Delete profit share", exact: true }).isDisabled());
  await page.keyboard.press("Escape");
  await removal.waitFor({ state: "hidden" });
  assert.ok(await shareEditor.isVisible(), "Escape in a deletion confirmation keeps the editor open");
  await shareEditor.getByRole("button", { name: "Last page of Stakeholder editor" }).click();
  assert.equal(await lastName.inputValue(), renamed, "Paging and a cancelled deletion retain the pending edit");
  const editorSearch = shareEditor.getByRole("searchbox", { name: "Find a stakeholder to edit" });
  await editorSearch.fill("Partner 017");
  await shareEditor.getByRole("button", { name: "Add stakeholder" }).click();
  const addedName = shareEditor.getByRole("textbox", { name: "Stakeholder name 201", exact: true });
  await addedName.waitFor();
  assert.equal(await editorSearch.inputValue(), "");
  assert.ok(await addedName.evaluate(el => document.activeElement === el));
  assert.ok(await saveShares.isDisabled(), "The unfilled new stakeholder prevents saving");
  await addedName.fill("Temporary stakeholder");
  await shareEditor.getByRole("button", { name: "Remove Temporary stakeholder", exact: true }).click();
  await saveShares.click();
  await shareEditor.waitFor({ state: "hidden" });
  const savedShares = await db.query(`SELECT count(*)::int AS count, sum(percentage)::float8 AS total,
    max(name) FILTER (WHERE position=200) AS name FROM company_profit_shares WHERE company_id=(SELECT id FROM load_companies WHERE i=1)`);
  assert.deepEqual(savedShares.rows[0], { count: 200, total: 100, name: renamed });
  await measured("Reports", section("Reports"), records);
  const reportGroups = page.getByRole("group", { name: "Report grouping" });
  const reportViewport = page.getByRole("region", { name: "Scrollable report breakdown" });
  for (const group of ["Month", "Company", "Resource", "PO"]) {
    const selectGroup = () => reportGroups.getByRole("button", { name: group, exact: true }).click();
    if (group === "PO") await measured("Reports by PO", selectGroup, records);
    else await selectGroup();
    await reportViewport.focus();
    assert.ok(await reportViewport.evaluate(el => el.scrollHeight > el.clientHeight && el.clientHeight <= 430), group + " has a bounded table viewport");
    await page.keyboard.press("PageDown");
    await page.waitForFunction(() => document.querySelector('.fr-breakdown-scroll').scrollTop > 0);
    assert.ok(await reportViewport.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return Math.abs(el.querySelector('thead th').getBoundingClientRect().top - rect.top) < 2 &&
        Math.abs(el.querySelector('tfoot th').getBoundingClientRect().bottom - rect.top - el.clientHeight) < 2;
    }), group + " headings and totals stay visible while scrolling");
    if (group === "Company" || group === "Resource") {
      assert.equal(await page.locator('.fr-entities .wp-reportrow').count(), 6);
      await page.locator('.fr-entities .fr-others').waitFor();
    }
  }
  const poValues = new Map();
  for (const row of [...snapshot.entries, ...snapshot.inrEntries]) {
    const amounts = metrics(row);
    const po = poValues.get(row.orderId) ?? { billed: 0, unbilled: 0 };
    po.billed += Math.round(amounts.revenue * 100);
    po.unbilled += Math.round(amounts.unbilled * 100);
    poValues.set(row.orderId, po);
  }
  const sortedPOs = [...poValues.values()].filter(po => po.unbilled > 0).sort((a, b) => b.unbilled - a.unbilled);
  const allBilled = [...poValues.values()].reduce((sum, po) => sum + po.billed, 0);
  const allUnbilled = sortedPOs.reduce((sum, po) => sum + po.unbilled, 0);
  assert.deepEqual(await page.locator('.fr-share-amounts dd').allTextContents(), [money(allBilled / 100), money(allUnbilled / 100)]);
  assert.deepEqual(await page.locator('.fr-exposure li strong').allTextContents(), [
    ...sortedPOs.slice(0, 5).map(po => money(po.unbilled / 100)),
    money(sortedPOs.slice(5).reduce((sum, po) => sum + po.unbilled, 0) / 100),
  ]);
  await page.locator('.fr-exposure').getByText(`Other POs (${(sortedPOs.length - 5).toLocaleString('en-IN')})`, { exact: true }).waitFor();
  const fullReportTotals = await reportViewport.locator('tfoot').innerText();
  await page.getByRole('button', { name: 'Last page of Report breakdown' }).click();
  assert.equal(await reportViewport.locator('tfoot').innerText(), fullReportTotals, 'PO pagination preserves totals of all filtered records');
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  const fixtureLines = csv.split(/\r?\n/).filter(line => line.startsWith('"' + tag + '-PO-'));
  assert.equal(fixtureLines.length, 1800, "Every matching PO must be exported regardless of the visible page");
  assert.ok(fixtureLines.find(line => line.includes(lastPO)).includes('"10800"'), "The last PO includes all six months of revenue");
  await measured("Settings", section("Settings"), ".wp-settingsrows article");
  const defaultsRegion = page.getByRole("region", { name: "Company billing defaults", exact: true });
  await checkScrollable(defaultsRegion);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Last page of Company billing defaults" }).click();
  assert.equal(await defaultsRegion.evaluate(el => el.scrollTop), 0);
  // Even the partial final page scrolls when its rows outgrow the pane.
  assert.ok(await defaultsRegion.locator("article").count() < 50);
  await checkScrollable(defaultsRegion);
  assert.ok(await defaultsRegion.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth));
  await page.setViewportSize({ width: 1536, height: 864 });
  // Verify the admin directory's rendering without creating login-capable accounts.
  const users = Array.from({ length: 150 }, (_, index) => ({ id: randomUUID(), name: "Admin " + (index + 1),
    email: "person" + (index + 1) + "@example.test", username: "person" + (index + 1) + "@example.test", role: "admin" }));
  await page.route("**/api/admin/users", route => {
    assert.equal(route.request().method(), "GET");
    return route.fulfill({ json: { users } });
  });
  await page.getByRole("button", { name: "Users", exact: true }).click();
  await page.getByRole("heading", { name: "Workspace admins" }).waitFor();
  await page.getByRole("button", { name: "Last page of Workspace admins" }).click();
  assert.equal(await page.getByRole("list", { name: "Workspace admins" }).getByRole("listitem").count(), 50);
  await page.getByText("Admin 150", { exact: true }).waitFor();
  console.table(measurements);
  assert.deepEqual(errors, []);
} finally {
  try {
    if (browser) await browser.close();
    if (server && server.exitCode === null) {
      const stopped = once(server, "exit");
      server.kill();
      await stopped;
    }
  } finally {
    try {
      await db.query("ROLLBACK");
      if (seeded) {
        // Only this connection owns these temporary tables of fixture UUIDs.
        await db.query(`BEGIN;
          DELETE FROM audit_events a USING entries e,load_orders fixture WHERE a.entity_id=e.id AND e.order_id=fixture.id;
          DELETE FROM audit_events a USING load_companies fixture WHERE a.entity_id=fixture.id;
          DELETE FROM entries USING load_orders fixture WHERE entries.order_id=fixture.id;
          DELETE FROM assignments USING load_orders fixture WHERE assignments.order_id=fixture.id;
          DELETE FROM orders USING load_orders fixture WHERE orders.id=fixture.id;
          DELETE FROM resources USING load_people fixture WHERE resources.id=fixture.id;
          DELETE FROM projects USING load_projects fixture WHERE projects.id=fixture.id;
          DELETE FROM companies USING load_companies fixture WHERE companies.id=fixture.id;
          COMMIT;`);
      }
    } finally { await db.end(); }
  }
}
