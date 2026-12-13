import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import path from "node:path";
import { metrics, money } from "../src/domain/finance.ts";
import { allocateProfit } from "../src/domain/allocation.ts";
import { dateLabel, initialDateFilter, monthLabel, monthRange, todayDate } from "../src/domain/date-filter.ts";
import { buildDashboardModel } from "../src/domain/dashboard.ts";
import { combinedPoCoverage, coveredMonthsByYear, poCoverageByOrder, poMonthCoverage } from "../src/domain/po-months.ts";
import { collectPeriodEntries, projectPeriodEntries } from "../src/domain/period-entries.ts";
import { checkExcelDownload } from "./check-excel-download.mjs";

const origin = new URL(process.env.TRACKER_TEST_URL || "http://127.0.0.1:3210");
if (!["127.0.0.1", "localhost"].includes(origin.hostname))
  throw Error("Browser verification requires a local tracker.");
const executablePath =
  process.env.CHROME_PATH ||
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].find(existsSync);
if (!executablePath)
  throw Error("Set CHROME_PATH to the installed Chromium browser.");
const credentials = process.env.TRACKER_TEST_PASSWORD
  ? {
      username: process.env.TRACKER_TEST_USER || "admin",
      password: process.env.TRACKER_TEST_PASSWORD,
    }
  : JSON.parse(await readFile(".local-credentials.json", "utf8"));
const output = process.env.TRACKER_SCREENSHOTS;
if (output) await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true });
try {
  const context = await browser.newContext({
    viewport: { width: 1500, height: 1000 },
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  // This is a read-only smoke test. Block application writes at the network
  // boundary, including any accidental saves from a form under test.
  const blockedWrites = [];
  await context.route(/\/api\/(workspace|documents|admin\/users)(\/|\?|$)/, (route) => {
    if (["GET", "HEAD"].includes(route.request().method())) return route.continue();
    blockedWrites.push(route.request().method() + " " + new URL(route.request().url()).pathname);
    return route.abort("blockedbyclient");
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const capture = async (name) => {
    if (output)
      await page.screenshot({
        path: path.join(output, name + ".png"),
        caret: "initial",
        animations: "disabled",
        fullPage: true,
      });
  };
  await page.goto(new URL("/", origin).href);
  await page.waitForURL("**/login");
  await page.getByLabel("Email or username", { exact: true }).waitFor();
  const documentPolicy = await page.request.get(new URL("/login", origin).href);
  const securityPolicy = documentPolicy.headers()["content-security-policy"] ?? "";
  const policyNonce = securityPolicy.match(/script-src 'nonce-([^']+)' 'strict-dynamic'/)?.[1];
  assert.ok(policyNonce, "Login must restrict scripts to a fresh request nonce");
  assert.ok((await documentPolicy.text()).includes(`nonce="${policyNonce}"`), "The policy must match the rendered scripts");
  const pageNonce = await page.locator("script[nonce]").first().evaluate(script => script.nonce);
  assert.ok(pageNonce && pageNonce !== policyNonce, "Separate page requests must have separate script nonces");
  await page.getByRole("button", { name: "Show password" }).click();
  await page.getByRole("button", { name: "Hide password" }).click();
  await capture("01-login");
  await page.route("**/api/login", (route) => route.fulfill({
    status: 401, json: { error: "The login details are incorrect." },
  }), { times: 1 });
  await page.getByLabel("Email or username", { exact: true }).fill("layout@example.test");
  await page.getByLabel("Password", { exact: true }).fill("layout-test");
  await page.getByRole("button", { name: "Sign in to workspace" }).click();
  await page.locator(".login-form").getByRole("alert").waitFor();
  for (const [width, height] of [[1530, 695], [1280, 600], [320, 568]]) {
    await page.setViewportSize({ width, height });
    const fits = await page.evaluate(() => {
      const root = document.documentElement;
      const form = document.querySelector(".login-form");
      const bounds = form.getBoundingClientRect();
      return root.scrollHeight <= root.clientHeight && root.scrollWidth <= root.clientWidth &&
        bounds.top >= 0 && bounds.bottom <= innerHeight && form.scrollHeight <= form.clientHeight;
    });
    assert.ok(fits, `Login form and inline error must fit the ${width}×${height} viewport`);
  }
  await page.setViewportSize({ width: 1500, height: 1000 });
  await page.getByLabel("Email or username", { exact: true }).fill(credentials.username);
  await page.getByLabel("Password", { exact: true }).fill(credentials.password);
  await page.getByRole("button", { name: "Sign in to workspace" }).click();
  const nav = page.getByRole("navigation", { name: "Workspace navigation" });
  await nav.waitFor();
  const snapshot = await (
    await page.request.get(new URL("/api/workspace", origin).href)
  ).json();
  const allEntries = [...snapshot.entries, ...snapshot.inrEntries];
  const allOrders = [...snapshot.orders, ...snapshot.inrOrders];
  function dashboard(date = {}, scope = {}) {
    return buildDashboardModel({ ...snapshot, entries: allEntries, orders: allOrders }, {
      scope: "Global", company: "", project: "", users: [], dateSort: "", ...scope,
      date: { ...initialDateFilter(), ...date },
    });
  }
  async function choose(label, option) {
    await page.getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("listbox", { name: label, exact: true })
      .getByRole("option", { name: option, exact: true }).click();
  }
  const expectedAmount = (rows, key) => {
    const paise = rows.reduce((sum, entry) => {
      const result = metrics(entry);
      const amount = key === "deductions" ? result.revenue - result.profit : result[key];
      return sum + Math.round(amount * 100);
    }, 0);
    return paise / 100;
  };
  const expectedMoney = (rows, key) => money(expectedAmount(rows, key));
  async function checkDashboardAmounts(rows) {
    await checkDashboardCards({
      revenue: expectedAmount(rows, "revenue"), deductions: expectedAmount(rows, "deductions"),
      profit: expectedAmount(rows, "profit"), unbilled: expectedAmount(rows, "unbilled"),
    });
  }
  async function checkDashboardCards(amounts) {
    for (const [label, key] of [
      ["Billed revenue", "revenue"], ["Total deductions", "deductions"],
      ["Net profit", "profit"], ["Unbilled value", "unbilled"],
    ]) {
      const card = page.locator(".db-stat").filter({ has: page.getByText(label, { exact: true }) });
      await card.getByText(money(amounts[key]), { exact: true }).waitFor();
    }
  }
  async function checkDashboardTableScroll(selector) {
    const layout = await page.locator(selector).evaluate((viewport) => {
      const table = viewport.querySelector("table");
      const body = table.tBodies[0];
      const original = [...body.rows];
      const header = table.tHead.querySelector("th");
      const oldScroll = viewport.scrollTop;
      // Vary the row count in this browser only so the check works with small workspaces.
      try {
        body.replaceChildren(original[0].cloneNode(true));
        const compact = viewport.scrollHeight <= viewport.clientHeight + 1 &&
          viewport.clientHeight <= Math.ceil(table.getBoundingClientRect().height) + 1;
        body.append(...Array.from({ length: 48 }, () => original[0].cloneNode(true)));
        viewport.scrollTo({ top: 0, behavior: "instant" });
        const headerTop = header.getBoundingClientRect().top;
        const pageTop = window.scrollY;
        viewport.scrollTo({ top: viewport.scrollHeight, behavior: "instant" });
        const lastRow = body.lastElementChild.getBoundingClientRect();
        return {
          compact,
          scrolled: /auto|scroll/.test(getComputedStyle(viewport).overflowY) &&
            viewport.scrollTop > 0 && window.scrollY === pageTop,
          sticky: Math.abs(header.getBoundingClientRect().top - headerTop) <= 1,
          lastRowVisible: lastRow.top >= header.getBoundingClientRect().bottom - 1 &&
            lastRow.bottom <= viewport.getBoundingClientRect().bottom + 1,
        };
      } finally {
        body.replaceChildren(...original);
        viewport.scrollTo({ top: oldScroll, behavior: "instant" });
      }
    });
    assert.deepEqual(layout, { compact: true, scrolled: true, sticky: true, lastRowVisible: true }, selector);
  }
  async function customMonth(month) {
    await customRange(month + "-04", month + "-12");
  }
  async function customRange(start, end) {
    await choose("Date filter", "Custom range");
    const range = page.getByRole("dialog", { name: "Custom date range" });
    await range.getByLabel("From").fill(start);
    await range.getByLabel("To").fill(end);
    await range.getByRole("button", { name: "Apply range" }).click();
  }
  async function checkMonthsCell(table, row, coverage, subject, orders) {
    const header = table.getByRole("columnheader", { name: "Months Covered", exact: true });
    const index = await header.evaluate((cell) => cell.cellIndex);
    const cell = row.locator(":scope > :is(th, td)").nth(index);
    assert.equal((await cell.innerText()).trim(), coverage.label || "—");
    const trigger = cell.getByRole("button");
    if (!coverage.count) {
      assert.equal(await trigger.count(), 0);
      return;
    }
    await checkMonthPopup(trigger, row, coverage, subject, orders);
  }
  async function checkMonthPopup(trigger, row, coverage, subject, orders, billingMonth) {
    const rowHeight = (await row.boundingBox()).height;
    assert.equal(await trigger.getAttribute("aria-haspopup"), "dialog");
    await trigger.press("Enter");
    const dialog = page.getByRole("dialog", { name: billingMonth
      ? "Purchase orders for " + monthLabel(billingMonth) : "Months covered for " + subject, exact: true });
    await dialog.waitFor();
    assert.equal(await trigger.getAttribute("aria-expanded"), "true");
    assert.equal((await row.boundingBox()).height, rowHeight);
    const bounds = await dialog.boundingBox();
    const viewport = page.viewportSize();
    assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= viewport.width + 1 &&
      bounds.y + bounds.height <= viewport.height + 1, "The month popup fits inside the viewport");
    const dates = dialog.getByRole("table", { name: "Purchase order dates", exact: true });
    await dates.getByRole("columnheader", { name: "PO start", exact: true }).waitFor();
    await dates.getByRole("columnheader", { name: "PO end", exact: true }).waitFor();
    const shownDates = await dates.locator("tbody tr").evaluateAll((rows) => rows.map((row) => ({
      number: row.querySelector('th[scope="row"]').textContent.trim(),
      start: row.cells[1].querySelector("time")?.dateTime ?? null,
      end: row.cells[2].querySelector("time")?.dateTime ?? null,
    })));
    assert.deepEqual(new Set(shownDates.map(({ number }) => number)), new Set(orders.map(({ number }) => number)));
    for (const order of orders) {
      if (order.poStartDate && order.poEndDate) {
        assert.ok(shownDates.some(({ number, start, end }) => number === order.number
          && start === order.poStartDate && end === order.poEndDate), "Exact start and end dates for " + order.number);
      }
    }
    if (billingMonth) {
      await dialog.locator('time[datetime="' + billingMonth + '"]').waitFor();
      const previous = dialog.getByRole("button", { name: "Previous years" });
      while (await previous.count() && await previous.isEnabled()) await previous.click();
    }
    for (const { year, months } of coveredMonthsByYear(coverage).slice(0, 12)) {
      const list = dialog.getByRole("list", { name: year, exact: true });
      if (!await list.count()) await dialog.getByRole("button", { name: "Next years" }).click();
      assert.deepEqual(await list.getByRole("listitem").allTextContents(), months);
      if (billingMonth?.startsWith(year)) {
        const monthName = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" })
          .format(new Date(billingMonth + "-01T00:00:00Z"));
        assert.deepEqual(await list.locator('[aria-current="true"]').allTextContents(),
          months.includes(monthName) ? [monthName] : []);
      }
    }
    if (shownDates.length > 3 || billingMonth) {
      const list = dialog.getByRole("region", { name: "Purchase order list", exact: true });
      const result = await list.evaluate((viewport) => {
        // Exercise the scroll limit even on a workspace with just one PO.
        const body = viewport.querySelector("tbody");
        const extra = Array.from({ length: Math.max(0, 5 - body.rows.length) }, () => body.rows[0].cloneNode(true));
        body.append(...extra);
        const header = viewport.querySelector("thead th");
        const months = viewport.closest('[role="dialog"]').querySelector(".po-month-year-heading");
        const headerTop = header.getBoundingClientRect().top;
        const monthsTop = months.getBoundingClientRect().top;
        const pageTop = window.scrollY;
        viewport.scrollTo({ top: viewport.scrollHeight, behavior: "instant" });
        const last = viewport.querySelector("tbody tr:last-child").getBoundingClientRect();
        const result = {
          scrolled: viewport.scrollTop > 0 && window.scrollY === pageTop,
          sticky: Math.abs(header.getBoundingClientRect().top - headerTop) <= 1 &&
            Math.abs(months.getBoundingClientRect().top - monthsTop) <= 1,
          lastVisible: last.bottom <= viewport.getBoundingClientRect().bottom + 1 &&
            last.bottom > header.getBoundingClientRect().bottom,
        };
        extra.forEach(row => row.remove());
        return result;
      });
      assert.deepEqual(result, { scrolled: true, sticky: true, lastVisible: true });
    }
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    assert.ok(await trigger.evaluate((button) => button === document.activeElement));
  }
  async function checkClassicHeaders(view) {
    const orders = view === "Purchase orders";
    const toggle = page.getByRole("group", { name: orders ? "Register view" : "Company report view" });
    const originalStyle = await toggle.getByRole("button", { pressed: true }).innerText();
    const search = page.getByRole("searchbox", { name: orders ? "Search purchase orders" : "Search report records" });
    const originalSearch = await search.inputValue();
    const desktop = page.viewportSize();
    await toggle.getByRole("button", { name: "Classic" }).click();
    const table = page.locator("main .inr-classic-table").first();
    const populatedCount = await table.locator("tbody tr").count();
    const headings = await table.locator("thead th[scope=col]").allTextContents();
    assert.ok(headings.length > 1);
    for (const width of [desktop.width, 390]) {
      await page.setViewportSize({ width, height: desktop.height });
      for (const empty of [false, true]) {
        await search.fill(empty ? "__no_matching_classic_table_records__" : originalSearch);
        await page.waitForFunction(count => document.querySelector("main .inr-classic-table tbody")?.rows.length === count,
          empty ? 0 : populatedCount);
        assert.deepEqual(await table.locator("thead th[scope=col]").allTextContents(), headings);
        const layout = await table.evaluate(element => {
          const pane = element.closest(".inr-ledger");
          const header = element.tHead;
          const cells = [...header.rows[header.rows.length - 1].cells];
          const brokenLabels = cells.filter(cell => {
            const bounds = cell.getBoundingClientRect();
            const text = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
            const range = document.createRange();
            while (text.nextNode()) {
              for (const word of text.currentNode.textContent.matchAll(/\S+/g)) {
                range.setStart(text.currentNode, word.index);
                range.setEnd(text.currentNode, word.index + word[0].length);
                const rects = [...range.getClientRects()];
                if (rects.length !== 1 || rects[0].left < bounds.left - 1 || rects[0].right > bounds.right + 1) return true;
              }
            }
            return false;
          }).map(cell => cell.textContent.trim());
          pane.scrollLeft = pane.scrollWidth;
          const last = cells.at(-1).getBoundingClientRect();
          const edge = pane.getBoundingClientRect().left + pane.clientLeft + pane.clientWidth;
          const endVisible = last.right <= edge + 1 && last.left >= pane.getBoundingClientRect().left - 1;
          const scrolled = pane.scrollLeft > 0;
          pane.scrollLeft = 0;
          return { headerHeight: header.offsetHeight, brokenLabels, endVisible, scrolled, pageWidth: document.documentElement.scrollWidth };
        });
        const state = `${view}, ${empty ? "empty" : "unfiltered"}, ${width}px`;
        assert.ok(layout.headerHeight <= 48, state + " must have a compact header, got " + layout.headerHeight + "px");
        assert.deepEqual(layout.brokenLabels, [], state + " column headings must fit without breaking words");
        assert.ok(layout.endVisible, state + " last heading should be reachable");
        if (width === 390) assert.ok(layout.scrolled && layout.pageWidth <= width, state + " scrolls inside the table");
      }
    }
    await page.setViewportSize(desktop);
    await search.fill(originalSearch);
    await toggle.getByRole("button", { name: originalStyle }).click();
  }
  const views = [
    "Dashboard",
    "Purchase orders",
    "Companies",
    "Company reports",
    "Per-PO Summary",
    "Per-Resource Profitability",
    "Resources",
    "Profit sharing",
    "Reports",
    "Settings",
  ];
  assert.deepEqual(await nav.getByRole("button").allTextContents(), views);
  await nav.getByRole("button", { name: "Purchase orders", exact: true }).click();
  await page.getByRole("button", { name: "Collapse sidebar", exact: true }).click();
  const companiesLabel = nav.getByText("Companies", { exact: true });
  await companiesLabel.waitFor({ state: "hidden" });
  await page.getByRole("checkbox", { name: "Highlight rows" }).check();
  assert.equal(await page.getByRole("button", { name: "Expand sidebar" }).getAttribute("aria-expanded"), "false");
  await nav.getByRole("button", { name: "Companies", exact: true }).click();
  await page.getByRole("heading", { name: "Companies", exact: true, level: 1 }).waitFor();
  await companiesLabel.waitFor({ state: "visible" });
  assert.equal(await page.getByRole("button", { name: "Collapse sidebar" }).getAttribute("aria-expanded"), "true");
  for (const [i, view] of views.entries()) {
    await nav.getByRole("button", { name: view, exact: true }).click();
    await nav
      .locator('[aria-current="page"]')
      .filter({ hasText: view })
      .waitFor();
    const title = await page.locator("main h1").innerText();
    assert.ok(title.trim());
    if (["Purchase orders", "Company reports", "Per-PO Summary", "Per-Resource Profitability"].includes(view))
      await checkClassicHeaders(view);
    if (view === "Purchase orders") {
      assert.equal(title, view);
      await page.getByRole("table", { name: "INR purchase orders", exact: true }).waitFor();
      await page.getByRole("searchbox", { name: "Search purchase orders" }).waitFor();
      assert.equal(await page.getByText("INR order register", { exact: true }).count(), 0);
      await page.getByRole("group", { name: "Register view" }).waitFor();
      await choose("PO resources", "Multiple resources");
      const table = page.getByRole("table", { name: "INR purchase orders", exact: true });
      const peopleOn = order => [...new Set([...order.resourceIds, ...order.resourceTerms.map(term => term.resourceId),
        ...allEntries.filter(entry => entry.orderId === order.id).map(entry => entry.resourceId)])];
      const shared = allOrders.filter((order) => peopleOn(order).length > 1);
      async function checkSharedOrders(expected) {
        const ids = await table.locator('tbody tr').evaluateAll((rows) => rows.map((row) =>
          new URL(row.cells[1].querySelector("a").href).searchParams.get("id")));
        const selectedIds = new Set(expected.map((order) => order.id));
        assert.equal(ids.length, new Set(ids).size, "One row per distinct PO");
        assert.equal(ids.length, Math.min(50, selectedIds.size));
        assert.ok(ids.every(id => selectedIds.has(id)));
        const count = page.locator(".inr-summary-card").filter({ has: page.getByText("Total POs", { exact: true }) });
        assert.equal(await count.locator("dd").innerText(), selectedIds.size.toLocaleString("en-IN"));
      }
      await checkSharedOrders(shared);
      await choose("Filter dates by", "PO creation date");
      const picked = shared.find((order) => order.createdAt);
      const day = todayDate(picked ? new Date(picked.createdAt) : new Date());
      await choose("Date filter", "Custom range");
      const range = page.getByRole("dialog", { name: "Custom date range" });
      await range.getByLabel("From").fill(day);
      await range.getByLabel("To").fill(day);
      await range.getByRole("button", { name: "Apply range" }).click();
      const onDay = shared.filter((order) => order.createdAt && todayDate(new Date(order.createdAt)) === day);
      for (const [viewName, direction] of [["Grouped", "Newest"], ["Classic", "Oldest"]]) {
        await page.getByRole("group", { name: "Register view" }).getByRole("button", { name: viewName }).click();
        await choose("Sort by", "Created · " + direction + " first");
        await checkSharedOrders(onDay);
        if (onDay.length) {
          const dates = await table.locator("tbody tr").evaluateAll((rows) =>
            rows.map((row) => row.cells[1].querySelector("time")?.dateTime));
          assert.ok(dates.length && dates.every((date) => date === day), "Creation date below every PO number");
          const sharedRow = table.locator("tbody tr").first();
          const id = new URL(await sharedRow.locator("td:nth-child(2) a").getAttribute("href"), origin).searchParams.get("id");
          const order = onDay.find(po => po.id === id);
          const ids = peopleOn(order);
          const trigger = sharedRow.getByRole("button", { name: new RegExp(ids.length + " resources", "i") });
          await trigger.press("Enter");
          const resources = page.getByRole("dialog").filter({ has: page.getByRole("columnheader", { name: "Revenue", exact: true }) });
          await resources.waitFor();
          for (const personId of ids) {
            const name = snapshot.resources.find(person => person.id === personId)?.name;
            const detail = resources.getByRole("row").filter({ has: page.getByText(name, { exact: true }) });
            const bills = allEntries.filter(entry => entry.orderId === id && entry.resourceId === personId);
            assert.equal(await detail.locator("td").last().innerText(), money(expectedAmount(bills, "revenue")));
          }
          await page.keyboard.press("Escape");
          await resources.waitFor({ state: "hidden" });
          await checkExcelDownload(page, table, viewName, {
            Period: dateLabel(day) + " – " + dateLabel(day), "PO type": "Multiple resources", "Sort by": "Created · " + direction + " first",
          });
        } else {
          assert.ok(await page.getByRole("button", { name: "Export Excel" }).isDisabled());
        }
      }
      await choose("PO resources", "All POs");
      const created = allOrders.find(order => order.createdAt);
      if (created) {
        const createdDay = todayDate(new Date(created.createdAt));
        for (const mode of ["Year", "Month"]) {
          await choose("Date filter", mode);
          await choose("Year", createdDay.slice(0, 4));
          if (mode === "Month") {
            const month = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" })
              .format(new Date(createdDay + "T00:00:00Z"));
            await choose("Month", month);
          }
          const prefix = createdDay.slice(0, mode === "Year" ? 4 : 7);
          const inPeriod = allOrders.filter(order => order.createdAt && todayDate(new Date(order.createdAt)).startsWith(prefix));
          await page.getByRole("checkbox", { name: "Highlight rows" }).setChecked(mode === "Year");
          for (const [style, order] of [["Classic", "Oldest"], ["Grouped", "Newest"]]) {
            await page.getByRole("group", { name: "Register view" }).getByRole("button", { name: style }).click();
            await choose("Sort by", "Created · " + order + " first");
            await checkSharedOrders(inPeriod);
            await checkExcelDownload(page, table, style, { Period: mode === "Year" ? prefix : monthLabel(prefix),
              "Sort by": "Created · " + order + " first", "PO type": "All POs" });
          }
        }
      }
      await page.getByRole("button", { name: "Reset filters", exact: true }).click();
      await checkSharedOrders(allOrders);
      const coverageById = poCoverageByOrder(allOrders, allEntries);
      const notesByOrder = Map.groupBy(allEntries.filter(entry => entry.remark?.trim()), entry => entry.orderId);
      const ordersWithNotes = allOrders.filter(order => notesByOrder.has(order.id));
      const singleWithNotes = ordersWithNotes.find(order => peopleOn(order).length === 1);
      const sharedWithNotes = ordersWithNotes.find(order =>
        new Set(notesByOrder.get(order.id).map(entry => entry.resourceId)).size > 1)
        ?? ordersWithNotes.find(order => peopleOn(order).length > 1);
      const searchOrders = page.getByRole("searchbox", { name: "Search purchase orders" });
      for (const style of ["Classic", "Grouped"]) {
        await page.getByRole("group", { name: "Register view" }).getByRole("button", { name: style }).click();
        for (const order of [singleWithNotes, sharedWithNotes].filter(Boolean)) {
          await searchOrders.fill(order.number);
          const row = table.locator("tbody tr").filter({ has: page.locator('a[href$="id=' + order.id + '"]') });
          const trigger = row.getByRole("button", { name: "Remark for " + order.number, exact: true });
          const height = await row.evaluate(element => element.getBoundingClientRect().height);
          await trigger.press("Enter");
          const popup = page.getByRole("dialog", { name: "Remarks for " + order.number, exact: true });
          await popup.waitFor();
          assert.equal(await row.evaluate(element => element.getBoundingClientRect().height), height);
          const expectedNotes = [];
          for (const [resourceId, entries] of Map.groupBy(notesByOrder.get(order.id), entry => entry.resourceId)) {
            const notes = [...new Set(entries.map(entry => entry.remark.trim()))].sort();
            expectedNotes.push(...notes);
            if (order === sharedWithNotes) {
              const name = snapshot.resources.find(person => person.id === resourceId)?.name ?? "Unknown resource";
              const groups = popup.getByRole("region", { name, exact: true });
              const contents = await groups.evaluateAll(list => list.map(group =>
                [...group.querySelectorAll("p")].map(p => p.textContent).sort()));
              assert.ok(contents.some(group => group.length === notes.length && group.every((note, i) => note === notes[i])),
                `Remarks are grouped under ${name} on ${order.number}`);
            }
          }
          assert.deepEqual((await popup.locator("p").allTextContents()).sort(), expectedNotes.sort());
          await page.keyboard.press("Escape");
          await popup.waitFor({ state: "hidden" });
          assert.ok(await trigger.evaluate(button => document.activeElement === button));
        }
        await searchOrders.fill("");
        const header = table.getByRole("columnheader", { name: style === "Classic" ? "Month" : "PO Period", exact: true });
        const index = await header.evaluate((cell) => cell.cellIndex);
        assert.equal(await table.getByRole("columnheader", { name: /coverage|months covered/i }).count(), 0);
        assert.equal(await table.getByText(/PO coverage/i).count(), 0);
        if (style === "Classic") {
          const periods = await table.locator("tbody tr").evaluateAll((rows, index) => rows.map((row) => {
            const cell = row.cells[index];
            return {
              orderId: new URL(row.cells[1].querySelector("a").href).searchParams.get("id"),
              billedMonth: cell.querySelector("time")?.dateTime,
              label: cell.innerText.trim(), hasButton: !!cell.querySelector("button"),
            };
          }), index);
          for (const { orderId, billedMonth, label, hasButton } of periods) {
            const hasCoverage = coverageById.get(orderId).count > 0;
            const months = [...new Set(allEntries.filter(entry => entry.orderId === orderId).map(entry => entry.month))];
            if (months.length === 1) assert.equal(billedMonth, months[0]);
            const expectedLabel = months.length > 1 ? poMonthCoverage({}, months.map(month => ({ month }))).label
              : billedMonth ?? (hasCoverage ? "PO period" : "—");
            assert.equal(label, expectedLabel);
            assert.equal(hasButton, hasCoverage);
          }
        }
        const testedLengths = new Set();
        for (const order of allOrders) {
          const coverage = coverageById.get(order.id);
          const length = Math.min(coverage.count, 4);
          if (!length || testedLengths.has(length)) continue;
          const billedMonth = allEntries.find((entry) => entry.orderId === order.id)?.month;
          if (style === "Classic" && !billedMonth) continue;
          const poRows = table.locator("tbody tr").filter({ has: page.locator('a[href$="id=' + order.id + '"]') });
          const row = poRows.first();
          const trigger = row.locator(":scope > :is(th, td)").nth(index).getByRole("button");
          if (style === "Grouped" && order.poStartDate && order.poEndDate) {
            assert.deepEqual(await trigger.locator("time").evaluateAll((dates) => dates.map((date) => date.dateTime)),
              [order.poStartDate, order.poEndDate]);
          }
          await checkMonthPopup(trigger, row, coverage, order.number, [order]);
          testedLengths.add(length);
        }
      }
    }
    if (view === "Per-PO Summary" || view === "Company reports") {
      const monthly = view === "Company reports";
      const toggle = page.getByRole("group", { name: "Company report view" });
      const billedMonths = new Map(allEntries.map((entry) => [entry.orderId, entry.month]));
      const samples = new Map();
      for (const order of allOrders) {
        if (!order.poStartDate || !billedMonths.has(order.id)) continue;
        const coverage = poMonthCoverage(order, []);
        const threshold = Math.min(coverage.count, 4);
        if (!samples.has(threshold)) samples.set(threshold, { order, coverage });
      }
      let checkedExcel = false;
      for (const { order, coverage } of samples.values()) {
        // Try a later covered month to check full-period bills posted earlier.
        const entriesFor = (month) => projectPeriodEntries(allEntries, allOrders, {
          ...initialDateFilter(month.slice(0, 4)), mode: "month", months: [month.slice(5)],
        }).filter((entry) => entry.orderId === order.id);
        const month = entriesFor(coverage.last).length ? coverage.last : billedMonths.get(order.id);
        const expected = entriesFor(month);
        if (!expected.length) continue;
        const company = snapshot.companies.find((item) => item.id === order.companyId);
        if (monthly) await choose("Company", company.name);
        const period = monthRange(month);
        await customRange(period.start, period.end);
        const table = page.getByRole("table", { name: monthly ? company.name + " report" : view, exact: true });
        const rows = table.locator("tbody tr").filter({ has: page.locator('a[href$="id=' + order.id + '"]') });
        const row = rows.first();
        for (const style of ["Grouped", "Classic"]) {
          await toggle.getByRole("button", { name: style, exact: true }).click();
          assert.equal(await rows.count(), 1, view + " has one row per PO after date filtering");
          if (monthly) {
            const billing = table.getByRole("columnheader", { name: "Billing Month", exact: true });
            const billingIndex = await billing.evaluate((cell) => cell.cellIndex);
            const billedCell = row.locator(":scope > :is(th, td)").nth(billingIndex);
            const sourceMonths = [...new Set(expected.map(entry => entry.month))];
            const billingCoverage = poMonthCoverage({}, sourceMonths.map(month => ({ month })));
            if (sourceMonths.length === 1) {
              const monthButton = billedCell.getByRole("button", { name: monthLabel(sourceMonths[0]), exact: true });
              await checkMonthPopup(monthButton, row, billingCoverage, order.number, [order], sourceMonths[0]);
            } else {
              assert.equal((await billedCell.getByRole("button").innerText()).trim(), billingCoverage.label);
            }
          }
          await checkMonthsCell(table, row, coverage, order.number, [order]);
          if (!checkedExcel) await checkExcelDownload(page, table, style, {
            Period: dateLabel(period.start) + " – " + dateLabel(period.end), Company: monthly ? company.name : "All companies",
          });
        }
        checkedExcel = true;
        const desktop = page.viewportSize();
        await page.setViewportSize({ width: 390, height: 844 });
        await checkMonthsCell(table, row, coverage, order.number, [order]);
        await page.setViewportSize(desktop);
        await page.getByRole("button", { name: "Reset filters", exact: true }).click();
      }
      if (!checkedExcel && await page.getByRole("button", { name: "Export Excel" }).isEnabled()) {
        for (const style of ["Grouped", "Classic"]) {
          await toggle.getByRole("button", { name: style, exact: true }).click();
          await checkExcelDownload(page, page.locator("main .company-report-table").first(), style);
        }
      }
    }
    if (view === "Per-Resource Profitability" && allEntries.length) {
      const byOrder = poCoverageByOrder(allOrders, allEntries);
      const orderById = new Map(allOrders.map(order => [order.id, order]));
      const byResource = Map.groupBy(allEntries, entry => entry.resourceId);
      const byCompany = entries => Map.groupBy(entries, entry => orderById.get(entry.orderId).companyId);
      const table = page.getByRole("table", { name: view, exact: true });
      const viewToggle = page.getByRole("group", { name: "Company report view" });
      const reset = page.getByRole("button", { name: "Reset filters", exact: true });
      const currencyNumber = text => Number(text.replace(/[₹,\s]/g, "").replace("−", "-"));
      const numbers = async cells => (await cells.allTextContents()).map(currencyNumber);
      const reportValues = t => [t.worked, t.billed, t.revenue, -t.unbilled || 0, t.cost, t.expenses, t.bonus, t.bgv, t.tax, t.profit];
      async function checkProfitability(entries) {
        const grouped = Map.groupBy(entries, entry => entry.resourceId);
        const visible = await table.locator("tbody > tr").evaluateAll(rows => rows.map(row => ({
          id: new URL(row.querySelector("th a").href).searchParams.get("id"),
          values: [...row.cells].slice(3).map(cell => cell.innerText),
        })));
        assert.equal(visible.length, Math.min(50, grouped.size), "One summary row per resource");
        assert.equal(new Set(visible.map(row => row.id)).size, visible.length);
        for (const row of visible) {
          assert.ok(grouped.has(row.id), "Resource matches all filters");
          assert.deepEqual(row.values.map(currencyNumber), reportValues(collectPeriodEntries(grouped.get(row.id))));
        }
        const totals = collectPeriodEntries(entries);
        assert.deepEqual(await numbers(page.locator(".inr-summary-card dd")), [totals.billed, totals.gap, totals.revenue,
          totals.cost, Math.round((totals.expenses + totals.bonus + totals.bgv) * 100) / 100, totals.tax, totals.profit]);
        if (entries.length) assert.deepEqual(await numbers(table.locator("tfoot td")), reportValues(totals));
        else {
          assert.ok(await table.getByRole("columnheader", { name: "Revenue (INR)", exact: true }).isVisible());
          assert.ok(await page.getByRole("button", { name: "Export Excel" }).isDisabled());
        }
      }
      const visibleIds = await table.locator("tbody th a").evaluateAll(links => links.map(link => new URL(link.href).searchParams.get("id")));
      const resourceId = visibleIds.find(id => byCompany(byResource.get(id)).size > 1) ?? visibleIds[0];
      const resource = snapshot.resources.find((item) => item.id === resourceId);
      const resourceEntries = byResource.get(resourceId);
      const companies = byCompany(resourceEntries);
      const orders = [...new Set(resourceEntries.map(entry => orderById.get(entry.orderId)))];
      const coverage = combinedPoCoverage(orders.map((order) => byOrder.get(order.id)));
      const row = table.locator("tbody tr").filter({ has: page.locator('a[href$="id=' + resourceId + '"]') });
      async function checkCompanyBreakdown(screenshot) {
        const trigger = row.getByRole("button", { name: companies.size + " companies", exact: true });
        const height = (await row.boundingBox()).height;
        await trigger.press("Enter");
        const dialog = page.getByRole("dialog", { name: "Company breakdown for " + resource.name, exact: true });
        const details = dialog.getByRole("table", { name: "Company profitability for " + resource.name, exact: true });
        await details.waitFor();
        assert.equal((await row.boundingBox()).height, height);
        assert.equal(await details.locator("tbody tr").count(), Math.min(50, companies.size));
        for (const detail of await details.locator("tbody tr").all()) {
          const cells = detail.locator(":scope > :is(th,td)");
          const name = (await cells.first().innerText()).trim();
          const company = snapshot.companies.find(item => item.name === name && companies.has(item.id));
          assert.ok(company, name);
          const entries = companies.get(company.id);
          const companyCoverage = combinedPoCoverage([...new Set(entries.map(entry => entry.orderId))].map(id => byOrder.get(id)));
          assert.equal(await cells.nth(1).locator("span").innerText(), companyCoverage.exportLabel || "—");
          const totals = collectPeriodEntries(entries);
          assert.deepEqual((await numbers(cells)).slice(2), [totals.worked, totals.billed, totals.revenue, totals.profit]);
        }
        const totals = collectPeriodEntries(resourceEntries);
        assert.deepEqual((await numbers(details.locator("tfoot tr > *"))).slice(-4),
          [totals.worked, totals.billed, totals.revenue, totals.profit]);
        const bounds = await dialog.boundingBox();
        assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width + 1);
        if (screenshot) await capture(screenshot);
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        assert.ok(await trigger.evaluate(button => button === document.activeElement));
      }
      for (const style of ["Grouped", "Classic"]) {
        await viewToggle.getByRole("button", { name: style }).click();
        await checkProfitability(allEntries);
        await checkMonthsCell(table, row, coverage, resource.name, orders);
        if (companies.size > 1) await checkCompanyBreakdown("resource-companies-" + style.toLowerCase());
        await checkExcelDownload(page, table, style);
      }
      await choose("Sort by", "Net Profit (INR) ↓");
      const sortedProfits = await numbers(table.locator("tbody tr td:last-child"));
      assert.deepEqual(sortedProfits, [...sortedProfits].sort((a, b) => b - a));
      await reset.click();
      const filterByResult = (groups, result) => [...groups.values()].filter(entries => {
        const { profit } = collectPeriodEntries(entries);
        return result === "Profit" ? profit > 0 : result === "Loss" ? profit < 0 : profit === 0;
      }).flat();
      for (const count of ["Single company", "Multiple companies"]) {
        await choose("Company count", count);
        const entries = [...byResource.values()].filter(rows => (byCompany(rows).size > 1) === (count === "Multiple companies")).flat();
        await checkProfitability(entries);
        if (count === "Multiple companies") {
          for (const result of ["Loss", "Profit", "Break-even"]) {
            await choose("Profitability", result);
            const filtered = filterByResult(Map.groupBy(entries, e => e.resourceId), result);
            await checkProfitability(filtered);
            if (filtered.length) await checkExcelDownload(page, table, "Classic", { "Company count": count, Profitability: result });
          }
        }
      }
      await reset.click();
      const companyId = companies.keys().next().value;
      const company = snapshot.companies.find(item => item.id === companyId);
      await page.getByRole("button", { name: /^Filter companies:/ }).click();
      const companyFilter = page.getByRole("group", { name: "Filter companies", exact: true });
      const companySearch = companyFilter.getByRole("searchbox");
      if (await companySearch.count()) await companySearch.fill(company.name);
      await companyFilter.getByRole("checkbox", { name: company.name, exact: true }).check();
      await page.keyboard.press("Escape");
      const inCompany = byCompany(allEntries).get(companyId);
      await checkProfitability(inCompany);
      assert.ok(await row.getByText(company.name, { exact: true }).isVisible());
      const project = snapshot.projects.find(item => inCompany.some(entry => orderById.get(entry.orderId).projectId === item.id));
      if (project) {
        await page.getByRole("button", { name: /^Filter projects:/ }).click();
        const projectFilter = page.getByRole("group", { name: "Filter projects", exact: true });
        const projectSearch = projectFilter.getByRole("searchbox");
        if (await projectSearch.count()) await projectSearch.fill(project.name);
        await projectFilter.getByRole("checkbox", { name: project.name, exact: true }).check();
        await page.keyboard.press("Escape");
        await checkProfitability(inCompany.filter(entry => orderById.get(entry.orderId).projectId === project.id));
      }
      await choose("Company count", "Multiple companies");
      await checkProfitability([]);
      await reset.click();
      if (coverage.count) {
        const desktop = page.viewportSize();
        await page.setViewportSize({ width: 390, height: 844 });
        await checkMonthsCell(table, row, coverage, resource.name, orders);
        if (companies.size > 1) await checkCompanyBreakdown();
        await page.setViewportSize(desktop);
        const period = monthRange(coverage.first);
        await customRange(period.start, period.end);
        await checkProfitability(projectPeriodEntries(allEntries, allOrders, { ...initialDateFilter(), mode: "custom", ...period }));
        if (await page.getByRole("button", { name: "Export Excel" }).isEnabled()) {
          for (const style of ["Grouped", "Classic"]) {
            await viewToggle.getByRole("button", { name: style }).click();
            await checkExcelDownload(page, table, style, { Period: dateLabel(period.start) + " – " + dateLabel(period.end) });
          }
        }
        await reset.click();
      }
      await checkProfitability(allEntries);
    }
    if (view === "Resources") {
      const active = snapshot.resources.filter((resource) => !resource.archivedAt);
      const deletes = page.getByRole("button", { name: /^Delete .+ resource$/ });
      assert.equal(await deletes.count(), active.length);
      if (active.length) {
        await deletes.first().click();
        const dialog = page.getByRole("dialog", { name: "Delete resource", exact: true });
        await dialog.getByLabel("Resource name", { exact: true }).waitFor();
        await dialog.getByLabel("Admin password", { exact: true }).waitFor();
        assert.ok(await dialog.getByRole("button", { name: "Delete resource", exact: true }).isDisabled());
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      }
    }
    if (view === "Settings") {
      await page.getByRole("button", { name: "Users", exact: true }).click();
      await page.getByRole("heading", { name: "Users", exact: true }).waitFor();
      const accounts = page.getByRole("list", { name: "Workspace admins" });
      await accounts.getByRole("button", { name: "Reset password for " + snapshot.actor.username, exact: true }).waitFor();
      await accounts.getByRole("button", { name: "Edit user " + snapshot.actor.username, exact: true }).click();
      const profile = page.getByRole("dialog", { name: "Edit user", exact: true });
      await profile.getByLabel("Name", { exact: true }).waitFor();
      await profile.getByLabel("Email", { exact: true }).waitFor();
      await profile.getByRole("button", { name: "Cancel", exact: true }).click();
      await page.getByRole("button", { name: "Add user", exact: true }).click();
      const editor = page.getByRole("dialog", { name: "Add user" });
      assert.ok(await editor.getByLabel("Name", { exact: true }).evaluate((field) => field.required));
      await editor.getByLabel("Email", { exact: true }).waitFor();
      await editor.getByLabel("Password", { exact: true }).waitFor();
      await editor.getByRole("button", { name: "Cancel", exact: true }).click();
      await page.locator("main").getByRole("button", { name: "Settings", exact: true }).click();
    }
    assert.equal(
      await page.locator("main select:visible").count(),
      0,
      view + " has a native dropdown",
    );
    if (output)
      await capture(
        String(i + 2).padStart(2, "0") +
          "-" +
          view.toLowerCase().replaceAll(" ", "-"),
      );
    if (view === "Dashboard") {
      const scopes = page.locator(".db-scopes");
      assert.deepEqual(await scopes.getByRole("button").allTextContents(), ["Portfolio", "Company", "Resource"]);
      const storageKey = "infocus-po.filters." + snapshot.actor.id;
      async function restoreLegacyComparison(company, project, date) {
        const users = snapshot.resources.slice(0, 2).map((person) => person.id);
        const saved = { scope: "Selected users", company, project, users, date, dateSort: "" };
        await page.evaluate(({ key, saved }) => sessionStorage.setItem(key, JSON.stringify(saved)), { key: storageKey, saved });
        await page.reload();
        const expectedScope = company ? "Company" : "Global";
        await page.waitForFunction(({ key, scope }) => JSON.parse(sessionStorage.getItem(key))?.scope === scope,
          { key: storageKey, scope: expectedScope });
        await scopes.getByRole("button", { name: company ? "Company" : "Portfolio", exact: true, pressed: true }).waitFor();
        await page.getByRole("button", { name: "Resources: All resources", exact: true }).waitFor();
        const restored = await page.evaluate((key) => JSON.parse(sessionStorage.getItem(key)), storageKey);
        assert.deepEqual(restored.users, []);
        assert.deepEqual([restored.company, restored.project, restored.date.mode], [company, project, date.mode]);
        if (date.mode === "year") assert.equal(restored.date.year, date.year);
      }
      const company = page.getByRole("combobox", {
        name: "Company",
        exact: true,
      });
      await company.focus();
      await company.press("ArrowDown");
      const menu = page.getByRole("listbox", { name: "Company", exact: true });
      await menu
        .getByRole("option", { name: "All companies", exact: true })
        .waitFor();
      await company.press("End");
      const activeId = await company.getAttribute("aria-activedescendant");
      assert.equal(
        activeId,
        await menu.getByRole("option").last().getAttribute("id"),
      );
      await capture("12-dashboard-company-menu");
      await company.press("Escape");
      await menu.waitFor({ state: "hidden" });
      assert.ok(await company.evaluate((el) => document.activeElement === el));
      await choose("Date filter", "All dates");
      await checkDashboardAmounts(allEntries);
      if (allEntries.length) {
        await checkDashboardTableScroll(".db-performance .db-table-wrap");
        const trend = page.getByRole("slider", { name: "Inspect financial performance by period" });
        await trend.focus();
        await trend.press("Home");
        assert.equal(await trend.getAttribute("aria-valuenow"), "1");
        await trend.press("End");
        assert.equal(await trend.getAttribute("aria-valuenow"), await trend.getAttribute("aria-valuemax"));
        const interval = page.getByRole("group", { name: "Chart interval" });
        await interval.getByRole("button", { name: "Yearly" }).click();
        const latestYear = dashboard().availableMonths.at(-1).slice(0, 4);
        const latestTotals = dashboard({ mode: "year", year: latestYear }).totals;
        const readout = page.locator(".dx-readout");
        await readout.getByText(latestYear, { exact: true }).waitFor();
        assert.equal(await readout.locator("span b").first().innerText(), money(latestTotals.revenue));
        assert.equal(await readout.locator("span b").nth(1).innerText(), money(latestTotals.profit));
        await interval.getByRole("button", { name: "Monthly" }).click();
        const coverage = page.getByRole("region", { name: "Billing coverage" });
        const unbilled = coverage.getByRole("button", { name: /^Unbilled\b/ });
        await unbilled.click();
        assert.equal(await unbilled.getAttribute("aria-pressed"), "true");
        const recorded = allEntries.reduce((sum, row) => sum + row.unbilledDays, 0);
        assert.equal(await unbilled.locator("b").textContent(), new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(recorded));
        await coverage.getByRole("button", { name: /^Billed\b/ }).click();
      }
      const sampleOrder = allOrders.find((order) => order.projectId &&
        allEntries.some((row) => row.orderId === order.id));
      if (sampleOrder) {
        const selectedCompany = snapshot.companies.find((item) => item.id === sampleOrder.companyId);
        const project = snapshot.projects.find((item) => item.id === sampleOrder.projectId);
        await choose("Company", selectedCompany.name);
        const companyEntries = allEntries.filter((row) => row.companyId === selectedCompany.id);
        await checkDashboardAmounts(companyEntries);
        await choose("Project", project.name);
        const orderIds = new Set(allOrders.filter((order) => order.projectId === project.id).map((order) => order.id));
        const projectEntries = companyEntries.filter((row) => orderIds.has(row.orderId));
        await checkDashboardAmounts(projectEntries);
        const scope = { company: selectedCompany.id, project: project.id };
        const projectMonths = dashboard({}, scope).availableMonths;
        // Prefer a covered month beyond the source billing month so a graph that
        // still places the entire amount in the first month fails this check.
        const billingMonths = new Set(projectEntries.map(row => row.month));
        const testMonth = projectMonths.find(month => !billingMonths.has(month)) ?? projectMonths.at(-1);
        const testPeriod = { mode: "custom", ...monthRange(testMonth) };
        await customRange(testPeriod.start, testPeriod.end);
        const monthlyReport = dashboard(testPeriod, scope);
        await checkDashboardCards(monthlyReport.totals);
        const point = page.getByRole("slider", { name: "Inspect financial performance by period" });
        assert.equal(await point.getAttribute("aria-valuemax"), "1");
        assert.ok((await point.getAttribute("aria-valuetext")).includes("billed " + money(monthlyReport.totals.revenue)));
        const downloadEvent = page.waitForEvent("download");
        await page.getByRole("button", { name: "Export CSV" }).click();
        const csv = await readFile(await (await downloadEvent).path(), "utf8");
        // Every cell in the dashboard CSV is quoted. Embedded commas, newlines
        // and escaped quotes in resource or company names stay inside the cell.
        const exported = [];
        let record = [];
        for (const field of csv.matchAll(/"((?:[^"]|"")*)"(?:(,)|\r?\n|$)/g)) {
          record.push(field[1].replaceAll('""', '"'));
          if (!field[2]) {
            exported.push(record);
            record = [];
          }
        }
        const headings = exported.shift();
        assert.equal(exported.length, monthlyReport.rows.length);
        for (const label of ["Billing month", "Performance month", "Period start", "Period end", "Allocation"]) {
          assert.ok(headings.includes(label), "Missing dashboard CSV column " + label);
        }
        assert.ok(exported.every(row => row[headings.indexOf("Performance month")] === testMonth));
        for (const [label, metric] of [["Revenue (INR)", "revenue"], ["Total deductions (INR)", "deductions"],
          ["Unbilled value (INR)", "unbilled"], ["Net profit (INR)", "profit"]]) {
          const column = headings.indexOf(label);
          assert.ok(column >= 0, label);
          const paise = exported.reduce((sum, row) => sum + Math.round(Number(row[column]) * 100), 0);
          assert.equal(paise, Math.round(monthlyReport.totals[metric] * 100), label);
        }
        const firstDay = exported[0][headings.indexOf("Period start")];
        await customRange(firstDay, firstDay);
        await checkDashboardCards(dashboard({ mode: "custom", start: firstDay, end: firstDay }, scope).totals);
        // Select a month before the earliest covered day.
        const first = projectMonths[0];
        const earlier = new Date(first + "-01T12:00:00Z");
        earlier.setUTCMonth(earlier.getUTCMonth() - 1);
        await customMonth(earlier.toISOString().slice(0, 7));
        await checkDashboardAmounts([]);
        assert.ok(await page.getByRole("button", { name: "Export CSV" }).isDisabled());
        const projectYear = projectMonths.at(-1).slice(0, 4);
        const projectYearTotals = dashboard({ mode: "year", year: projectYear }, scope).totals;
        await page.reload();
        await page.getByRole("button", { name: "Show " + projectYear + " records" }).click();
        await checkDashboardCards(projectYearTotals);
        await page.evaluate((key) => {
          const saved = JSON.parse(sessionStorage.getItem(key));
          saved.date.year = "1900";
          sessionStorage.setItem(key, JSON.stringify(saved));
        }, storageKey);
        await page.reload();
        await page.getByRole("combobox", { name: "Year", exact: true }).getByText(projectYear, { exact: true }).waitFor();
        await checkDashboardCards(projectYearTotals);
        assert.equal(await page.evaluate((key) => JSON.parse(sessionStorage.getItem(key)).date.year, storageKey), projectYear);
        await restoreLegacyComparison(selectedCompany.id, project.id, { ...initialDateFilter(), mode: "year", year: projectYear });
        await checkDashboardCards(projectYearTotals);
      }
      await restoreLegacyComparison("", "", { ...initialDateFilter(), mode: "all" });
      await checkDashboardAmounts(allEntries);
      const resourceIds = [...new Set(allEntries.map((row) => row.resourceId))].slice(0, 2);
      if (resourceIds.length) {
        const picker = page.getByRole("group", { name: "Resources", exact: true });
        await scopes.getByRole("button", { name: "Resource", exact: true }).click();
        for (const id of resourceIds) {
          const person = snapshot.resources.find((resource) => resource.id === id);
          await page.getByRole("button", { name: /^Resources:/ }).click();
          await picker.getByRole("textbox", { name: "Search resources" }).fill(person.name);
          await picker.getByRole("button", { name: person.name, exact: true }).click();
          await picker.waitFor({ state: "hidden" });
          await scopes.getByRole("button", { name: "Resource", exact: true, pressed: true }).waitFor();
          await page.getByRole("heading", { name: person.name + " overview", exact: true }).waitFor();
          await checkDashboardAmounts(allEntries.filter((row) => row.resourceId === id));
          assert.deepEqual(await page.evaluate((key) => JSON.parse(sessionStorage.getItem(key)).users, storageKey), [id]);
        }
        await checkDashboardTableScroll(".db-user-history .db-table-wrap");
        await page.getByRole("button", { name: /^Resources:/ }).click();
        await picker.getByRole("button", { name: "All resources", exact: true }).click();
        await scopes.getByRole("button", { name: "Portfolio", exact: true, pressed: true }).waitFor();
        await checkDashboardAmounts(allEntries);
      }
      await page.getByRole("button", { name: "Reset dashboard filters" }).click();
      console.log("Dashboard scope choices, saved filter migration, individual resource totals and date filters reconcile.");
      for (const width of [1024, 768, 360]) {
        await page.setViewportSize({ width, height: 840 });
        // Charts measure their new width in a ResizeObserver after the viewport changes.
        await page.waitForFunction(() => [...document.querySelectorAll(".dx-card")].every((card) => {
          const box = card.getBoundingClientRect();
          return box.left >= 0 && box.right <= innerWidth + 1 && card.scrollWidth <= card.clientWidth + 1;
        }), undefined, { timeout: 3000 });
      }
      await page.setViewportSize({ width: 1500, height: 1000 });
    }
    if (view === "Profit sharing") {
      const summary = page.locator('dl[aria-label="Allocation summary"]');
      const detail = page.getByRole("region", { name: "Stakeholder allocation", exact: true });
      async function checkAllocationTotals(report, companies) {
        const profits = new Map(report.companies.map(row => [row.id, row.profit]));
        const net = Math.round(report.totals.profit * 100);
        let allocated = 0;
        for (const company of companies) {
          const amounts = allocateProfit(profits.get(company.id) ?? 0, company.shares.map((share) => share.percentage));
          allocated += amounts.reduce((sum, amount) => sum + Math.round(amount * 100), 0);
        }
        for (const [label, coins] of [["Net profit", net], ["Allocated to stakeholders", allocated], ["Unallocated", net - allocated]]) {
          const field = summary.getByText(label, { exact: true });
          assert.equal(await field.locator("xpath=following-sibling::dd[1]").innerText(), money(coins / 100));
        }
      }
      await checkAllocationTotals(dashboard(), snapshot.companies);
      await capture("13-profit-sharing");
      for (const width of [768, 390, 320]) {
        await page.setViewportSize({ width, height: 845 });
        await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1);
      }
      if (snapshot.companies.length) {
        const companyButtons = page.getByRole("region", { name: "Company allocations" }).getByRole("button", { name: /^View allocations for / });
        const companyButton = companyButtons.nth(await companyButtons.count() > 1 ? 1 : 0);
        const name = (await companyButton.getAttribute("aria-label")).replace("View allocations for ", "");
        await companyButton.click();
        await detail.getByRole("heading", { name, exact: true }).waitFor();
        await page.waitForFunction(() => {
          const pane = document.getElementById("sharing-focus-pane");
          return pane === document.activeElement && pane.getBoundingClientRect().top < innerHeight - 100;
        });
      }
      await page.setViewportSize({ width: 1500, height: 1000 });
      if (snapshot.companies.length) {
        const portfolio = dashboard();
        const active = new Set(portfolio.companies.map(row => row.id));
        const spanning = new Set(portfolio.rows.filter(row => row.month !== row.billingMonth).map(row => row.companyId));
        const company = snapshot.companies.find(item => item.shares.length && spanning.has(item.id)) ??
          snapshot.companies.find(item => item.shares.length && active.has(item.id)) ?? snapshot.companies[0];
        await choose("Sharing company", company.name);
        const companyScope = { company: company.id };
        const full = dashboard({}, companyScope);
        await checkAllocationTotals(full, [company]);
        await detail.getByRole("heading", { name: company.name, exact: true }).waitFor();
        async function checkFirstStakeholder(profit) {
          if (!company.shares.length) return;
          const share = company.shares[0];
          const amount = allocateProfit(profit, company.shares.map((s) => s.percentage))[0];
          const search = detail.getByRole("searchbox", { name: "Search stakeholders" });
          if (await search.count()) await search.fill(share.name);
          const stakeholder = detail.getByRole("table", { name: "Stakeholder shares" }).getByRole("row").filter({
            has: page.getByText(share.name, { exact: true }),
          }).first();
          await stakeholder.getByText(money(amount), { exact: true }).waitFor();
        }
        await checkFirstStakeholder(full.totals.profit);
        await detail.getByRole("button", { name: "Manage shares" }).click();
        const manage = page.getByRole("dialog");
        await manage.getByRole("button", { name: "Save shares" }).waitFor();
        assert.ok(await manage.getByRole("button", { name: "Save shares" }).isDisabled());
        await manage.getByRole("button", { name: "Close dialog" }).click();
        const sample = full.rows.find(row => row.month !== row.billingMonth) ?? full.rows[0];
        if (sample) {
          const [year, month] = sample.month.split("-");
          await choose("Date filter", "Month");
          await choose("Year", year);
          const monthName = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" }).format(Date.UTC(+year, +month - 1, 1));
          await choose("Month", monthName);
          const monthly = dashboard({ mode: "month", year, months: [month] }, companyScope);
          await checkAllocationTotals(monthly, [company]);
          await checkFirstStakeholder(monthly.totals.profit);
          assert.equal(await detail.getByText("Includes profit estimated by covered days", { exact: true }).count(), Number(monthly.estimated));
          if (company.shares.length <= 8) {
            const actualAmounts = await detail.getByRole("table", { name: "Stakeholder shares" }).locator("tbody tr td:last-child").allTextContents();
            const expectedAmounts = allocateProfit(monthly.totals.profit, company.shares.map(share => share.percentage));
            assert.deepEqual(actualAmounts, expectedAmounts.map(money));
          }
          await choose("Date filter", "Custom range");
          const range = page.getByRole("dialog", { name: "Custom date range" });
          await range.getByLabel("From").fill(sample.start);
          await range.getByLabel("To").fill(sample.start);
          await range.getByRole("button", { name: "Apply range" }).click();
          const oneDay = dashboard({ mode: "custom", start: sample.start, end: sample.start }, companyScope);
          await checkAllocationTotals(oneDay, [company]);
          await checkFirstStakeholder(oneDay.totals.profit);
        }
        await choose("Date filter", "Custom range");
        const range = page.getByRole("dialog", { name: "Custom date range" });
        const futureYear = Number((full.availableMonths.at(-1) ?? todayDate()).slice(0, 4)) + 1;
        await range.getByLabel("From").fill(futureYear + "-01-01");
        await range.getByLabel("To").fill(futureYear + "-01-31");
        await range.getByRole("button", { name: "Apply range" }).click();
        await checkAllocationTotals(dashboard({
          mode: "custom", start: futureYear + "-01-01", end: futureYear + "-01-31",
        }, companyScope), [company]);
      }
    }
    if (view === "Reports") {
      const report = dashboard();
      if (report.rows.length) {
        const table = page.getByRole("table").filter({ has: page.getByRole("columnheader", { name: "Month", exact: true }) });
        const months = new Map();
        for (const entry of report.rows) {
          if (!months.has(entry.month)) months.set(entry.month, new Set());
          months.get(entry.month).add(entry.orderId);
        }
        // Open the busiest month, preferably one beyond the booking month on a spanning PO.
        const booked = new Set(allEntries.map(entry => entry.month));
        const [month, ids] = [...months].sort(([a, groupA], [b, groupB]) =>
          groupB.size - groupA.size || Number(booked.has(a)) - Number(booked.has(b)))[0];
        const orders = allOrders.filter(order => ids.has(order.id));
        const byOrder = poCoverageByOrder(allOrders, allEntries);
        const coverage = combinedPoCoverage(orders.map(order => byOrder.get(order.id)));
        const trigger = table.getByRole("button", { name: monthLabel(month), exact: true });
        const row = table.locator("tbody tr").filter({ has: page.getByRole("button", { name: monthLabel(month), exact: true }) });
        await checkMonthPopup(trigger, row, coverage, monthLabel(month), orders, month);
      }
      const crossCompany = allEntries.find((row) =>
        snapshot.resources.some((resource) => resource.id === row.resourceId && resource.companyId !== row.companyId));
      if (crossCompany) {
        const company = snapshot.companies.find((item) => item.id === crossCompany.companyId);
        const person = snapshot.resources.find((item) => item.id === crossCompany.resourceId);
        await choose("Report company", company.name);
        await choose("Report resource", person.name);
        const expected = allEntries.filter((row) => row.companyId === company.id && row.resourceId === person.id);
        const breakdown = page.getByRole("table");
        await breakdown.locator("tfoot").getByText(expectedMoney(expected, "profit"), { exact: true }).last().waitFor();
        await page.getByRole("group", { name: "Report grouping" }).getByRole("button", { name: "Company" }).click();
        await page.getByRole("img", { name: company.name + ", billed " + expectedMoney(expected, "revenue")
          + ", unbilled " + expectedMoney(expected, "unbilled"), exact: true }).waitFor();
      }
    }
    console.log("Desktop view OK:", view);
  }
  // Exercise the company → resource → entry path on an available record.
  // This smoke check only opens the forms and cancels the deletion.
  const activeIds = new Set(snapshot.resources.filter((resource) => !resource.archivedAt).map((resource) => resource.id));
  const carried = dashboard().rows.find((row) => row.estimated && row.billingMonth !== row.month && activeIds.has(row.resourceId));
  if (carried) {
    const month = carried.month;
    const date = { mode: "month", year: month.slice(0, 4), months: [month.slice(5)] };
    const range = monthRange(month);
    const paths = [
      ["companies", carried.companyId + "/entries", { scope: "Company", company: carried.companyId }],
      ["resources", carried.resourceId + "/ledger", { scope: "User", users: [carried.resourceId] }],
    ];
    for (const [view, id, scope] of paths) {
      const target = new URL("/", origin);
      target.search = new URLSearchParams({ view, id }).toString();
      await page.goto(target.href);
      await customRange(range.start, range.end);
      const { totals } = dashboard(date, scope);
      await page.locator(".dir-herofoot").getByText(money(totals.profit), { exact: true }).first().waitFor();
      assert.equal(await page.locator("tfoot tr td").last().innerText(), money(totals.profit));
      await page.locator("tbody").getByText("Estimated for selection", { exact: true }).first().waitFor();
    }
    const source = allEntries.find((item) => item.id === carried.id);
    const order = allOrders.find((item) => item.id === source.orderId);
    await choose("Filter ledger by PO", order.number);
    const person = snapshot.resources.find((item) => item.id === carried.resourceId);
    await page.getByRole("button", { name: `Open ${monthLabel(source.month)} billing entry for ${person.name}, ${order.number}`, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Billing entry details" });
    await dialog.getByText("Net profit", { exact: true }).waitFor();
    assert.equal(await dialog.locator("dl div").filter({ has: page.getByText("Net profit", { exact: true }) }).locator("dd").innerText(), money(metrics(source).profit));
    await dialog.getByRole("button", { name: "Close dialog" }).click();
  }
  const entry = snapshot.entries.find((row) => activeIds.has(row.resourceId)) ?? snapshot.inrEntries.find((row) =>
    activeIds.has(row.resourceId) && snapshot.inrOrders.some((order) => order.id === row.orderId && order.poStartDate));
  if (entry) {
    const company = snapshot.companies.find((c) => c.id === entry.companyId);
    const resource = snapshot.resources.find((r) => r.id === entry.resourceId);
    const order = allOrders.find((o) => o.id === entry.orderId);
    const legacy = snapshot.orders.some((o) => o.id === order.id);
    await nav.getByRole("button", { name: "Companies", exact: true }).click();
    await page
      .getByRole("button", { name: "Open " + company.name, exact: true })
      .click();
    await page.getByRole("button", { name: "Company dashboard", exact: true }).click();
    await page.getByRole("heading", { name: company.name + " overview", exact: true }).waitFor();
    await choose("Date filter", "All dates");
    await checkDashboardAmounts(allEntries.filter((row) => row.companyId === company.id));
    await page.goBack();
    await page
      .getByRole("button", {
        name: "Open " + resource.name + " resource profile",
        exact: true,
      })
      .click();
    await page.locator("main h1").filter({ hasText: resource.name }).waitFor();
    const profileTabs = page.getByRole("navigation", { name: "Resource sections" });
    assert.equal(await profileTabs.getByRole("button", { name: /^Project assignments/ }).getAttribute("aria-current"), "page");
    await profileTabs.getByRole("button", { name: "Project activity", exact: true }).click();
    const scope = { scope: "User", users: [resource.id] };
    const activityMonth = dashboard({}, scope).series.find(point => point.count > 0).month;
    const activityYear = activityMonth.slice(0, 4);
    await choose("Activity year", activityYear);
    const expectedDays = totals => [totals.worked, totals.billed, totals.gap];
    const dayValues = async cells => (await cells.allTextContents()).slice(0, 3)
      .map(value => Number(value.replaceAll(",", "")));
    const yearlyCards = page.locator('dl[aria-label="Yearly activity totals"] dd');
    const annual = dashboard({ mode: "year", year: activityYear }, scope).totals;
    assert.deepEqual(await dayValues(yearlyCards), expectedDays(annual));
    const monthsTable = page.getByRole("table", { name: "Monthly working days" });
    const selectedMonth = monthsTable.getByRole("button", { name: monthLabel(activityMonth), exact: true });
    await selectedMonth.click();
    const monthly = dashboard({ mode: "month", year: activityYear, months: [activityMonth.slice(5)] }, scope);
    assert.deepEqual(await dayValues(selectedMonth.locator("xpath=ancestor::tr[1]/td")), expectedDays(monthly.totals));
    const calendarDays = new Date(Date.UTC(Number(activityYear), Number(activityMonth.slice(5)), 0)).getUTCDate();
    const overlapNote = page.getByText(/Worked days are added across PO entries\./);
    assert.equal(await overlapNote.isVisible(), monthly.totals.worked > calendarDays);
    const projectTable = page.getByRole("table", { name: /^Project days for / });
    assert.deepEqual(await dayValues(projectTable.locator("tfoot td")), expectedDays(monthly.totals));
    const activeProject = monthly.projects.find(project => snapshot.projects.some(item => item.id === project.id));
    if (activeProject) {
      const sourceProject = snapshot.projects.find(item => item.id === activeProject.id);
      const companyName = snapshot.companies.find(item => item.id === sourceProject.companyId).name;
      await choose("Activity project", sourceProject.name + " · " + companyName);
      const projectScope = { ...scope, project: sourceProject.id };
      assert.deepEqual(await dayValues(yearlyCards), expectedDays(dashboard({ mode: "year", year: activityYear }, projectScope).totals));
      await selectedMonth.click();
      const projectButton = projectTable.getByRole("button", { name: `Purchase orders for ${sourceProject.name} at ${companyName}`, exact: true });
      await projectButton.click();
      const purchaseOrder = projectTable.getByRole("link").first();
      await purchaseOrder.click();
      assert.equal(new URL(page.url()).searchParams.get("view"), "orders");
      await page.goBack();
      await projectTable.waitFor();
      assert.equal(await selectedMonth.getAttribute("aria-pressed"), "true");
      assert.ok((await page.getByRole("combobox", { name: "Activity project" }).innerText()).includes(sourceProject.name));
    }
    await capture("11-resource-activity");
    await page.getByRole("button", { name: /^(User|Resource) dashboard$/ }).click();
    await page.getByRole("heading", { name: resource.name + " overview", exact: true }).waitFor();
    await choose("Date filter", "All dates");
    await checkDashboardAmounts(allEntries.filter((row) => row.resourceId === resource.id));
    await page.goBack();
    await profileTabs.getByRole("button", { name: /^Billing ledger/ }).click();
    await choose("Filter ledger by PO", order.number);
    await capture("11-resource-ledger");
    const ledgerUrl = page.url();
    const month = monthLabel(entry.month);
    const openLabel = "Open " + month + " billing entry for " + resource.name + ", " + order.number;
    const openEntry = page.getByRole("button", { name: openLabel, exact: true });
    const entryRow = page.getByRole("row").filter({ has: openEntry });
    const costToggle = entryRow.getByRole("button", { name: /^(Show|Hide) billing details for/ });
    if (await costToggle.getAttribute("aria-expanded") === "true") await costToggle.click();
    await costToggle.click();
    const costs = page.locator('[id="' + await costToggle.getAttribute("aria-controls") + '"]');
    await costs.getByText("Resource cost", { exact: true }).waitFor();
    assert.equal(await costs.locator("dl div").filter({ has: page.getByText("Resource cost", { exact: true }) }).locator("dd").innerText(), money(metrics(entry).cost));
    const entryCoverage = poMonthCoverage(order, allEntries.filter(item => item.orderId === order.id));
    await checkMonthPopup(entryRow.getByRole("button", { name: month, exact: true }), entryRow,
      entryCoverage, order.number, [order], entry.month);
    await openEntry.click();
    const detail = page.getByRole("dialog", { name: "Billing entry details" });
    await detail.waitFor();
    assert.equal(await detail.locator("input:not([readonly]):not([disabled]), select:not([disabled]), textarea:not([readonly]):not([disabled])").count(), 0);
    await detail.getByRole("button", { name: "Close dialog" }).click();
    const checkReturn = async () => {
      await detail.waitFor({ state: "hidden" });
      assert.equal(page.url(), ledgerUrl);
      assert.equal(await profileTabs.getByRole("button", { name: /^Billing ledger/ }).getAttribute("aria-current"), "page");
      assert.ok((await page.getByRole("combobox", { name: "Filter ledger by PO" }).innerText()).includes(order.number));
    };
    await checkReturn();
    await openEntry.click();
    await page.goBack();
    await checkReturn();
    await page.goForward();
    await detail.getByRole("button", { name: "Edit billing entry", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "Edit monthly billing" });
    await editor.getByText(order.number, { exact: false }).first().waitFor();
    assert.equal(await editor.locator('input[name="month"]').inputValue(), entry.month);
    assert.ok(await editor.locator('input[name="month"]').isEditable());
    assert.equal(Number(await editor.locator('input[name="rate"]').inputValue()), entry.rate);
    assert.ok(await editor.locator('input[name="rate"]').isEditable());
    await editor.locator('input[name="rate"]').fill(String(entry.rate + 1));
    await editor.getByRole("button", { name: "Cancel", exact: true }).click();
    await checkReturn();
    await openEntry.click();
    await detail.getByRole("button", { name: "Edit billing entry", exact: true }).click();
    assert.equal(Number(await editor.locator('input[name="rate"]').inputValue()), entry.rate);
    await page.keyboard.press("Escape");
    await checkReturn();
    if (legacy) {
      await page.goto(new URL("/?view=orders&id=" + order.id + "/edit/" + entry.id, origin).href);
      await editor.getByRole("button", { name: "Cancel", exact: true }).click();
      await page.getByRole("button", { name: "Delete entry", exact: true }).click();
      const confirmation = page.getByRole("dialog", {
        name: "Delete billing entry",
      });
      const submit = confirmation.getByRole("button", {
        name: "Delete billing entry",
        exact: true,
      });
      await confirmation
        .getByLabel("PO number", { exact: true })
        .fill(order.number);
      assert.ok(
        await submit.isDisabled(),
        "An admin password is required before deleting",
      );
      await confirmation
        .getByLabel("Admin password", { exact: true })
        .fill("form-check-only");
      assert.ok(
        await submit.isEnabled(),
        "The exact PO number and a password enable confirmation",
      );
      await confirmation
        .getByLabel("PO number", { exact: true })
        .fill(order.number + "!");
      assert.ok(await submit.isDisabled(), "The PO number must match exactly");
      await confirmation
        .getByRole("button", { name: "Cancel", exact: true })
        .click();
    }
    console.log(
      "Resource profiles start on Projects. Ledger rows open read-only, explicit edits cancel safely, and history restores the filtered ledger.",
    );
    if (legacy) {
      await page.goto(new URL("/?view=billing&id=" + entry.id, origin).href);
      await editor.waitFor();
      assert.equal(new URL(page.url()).searchParams.get("id"), order.id + "/edit/" + entry.id);
    }
  }
  await page.goto(new URL("/?view=orders-new", origin).href);
  await page.getByRole("table", { name: "INR purchase orders", exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("view"), "orders");
  const document = snapshot.inrDocuments[0] ?? snapshot.documents[0];
  if (document) {
    await page.goto(new URL("/?view=documents&id=" + document.orderId, origin).href);
    await page.getByRole("heading", { name: "PO documents", exact: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("view"), "orders");
    assert.equal(new URL(page.url()).searchParams.get("id"), document.orderId);
    await page.getByRole("link", { name: "Preview " + document.name, exact: true }).waitFor();
    await page.getByRole("button", { name: "Upload documents", exact: true }).click();
    const upload = page.getByRole("dialog", { name: "Upload PO documents" });
    await upload.waitFor();
    await upload.getByRole("button", { name: "Close", exact: true }).click();
  }
  await nav.getByRole("button", { name: "Dashboard", exact: true }).click();
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByText("Dashboard", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Search workspace" }).count(), 0);
  await page.keyboard.press("Control+k");
  assert.equal(await page.getByRole("dialog", { name: "Search workspace" }).count(), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const view of views) {
    await page.getByRole("button", { name: "Open navigation" }).click();
    await nav.getByRole("button", { name: view, exact: true }).click();
    await page.locator("main h1").waitFor();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    assert.ok(
      overflow <= 2,
      "Mobile page overflow on " + view + ": " + overflow + "px",
    );
  }
  await page.getByRole("button", { name: "Open navigation" }).click();
  await nav
    .getByRole("button", { name: "Purchase orders", exact: true })
    .click();
  await page
    .getByRole("button", { name: "New purchase order", exact: true })
    .click();
  const inrForm = page.getByRole("form", {
    name: "New purchase order",
    exact: true,
  });
  await inrForm.waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal(new URL(page.url()).searchParams.get("id"), "new");
  const details = inrForm.locator("section").filter({
    has: page.getByRole("heading", { name: "PO details", exact: true }),
  });
  await details.getByLabel("PO number", { exact: true }).waitFor();
  await details
    .getByRole("combobox", { name: "Company", exact: true })
    .waitFor();
  await details
    .getByRole("combobox", { name: "Project", exact: true })
    .waitFor();
  for (const title of [
    "PO period",
    "Billing days",
    "Rates and expenses (INR)",
    "Remarks",
    "PO documents",
  ]) {
    await inrForm.getByRole("heading", { name: title, exact: true }).waitFor();
  }
  await page.reload();
  await inrForm.waitFor();
  await inrForm.getByLabel("PO start date", { exact: true }).fill("2026-12-01");
  const poEnd = inrForm.getByLabel("PO end date", { exact: true });
  await poEnd.fill("2026-11-30");
  assert.equal(
    await poEnd.evaluate((input) => input.validity.rangeUnderflow),
    true,
  );
  await poEnd.fill("2027-01-15");
  assert.equal(await poEnd.evaluate((input) => input.checkValidity()), true);
  assert.equal(await inrForm.getByLabel("Authorised days", { exact: true }).inputValue(), "46");
  assert.equal(await inrForm.getByLabel("Worked days", { exact: true }).isDisabled(), true);
  await inrForm.getByRole("button", { name: "Upload PO documents" }).waitFor();
  await inrForm.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("table", { name: "INR purchase orders", exact: true })
    .waitFor();
  console.log("Mobile navigation and layouts OK.");
  await page.locator(".account").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/login");
  assert.equal(
    (await page.request.get(new URL("/api/workspace", origin).href)).status(),
    401,
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(blockedWrites, [], "Smoke checks must not attempt to change tracker data.");
  console.log(
    "Workspace header, sign-in, sign-out, session protection and browser runtime OK.",
  );
} finally {
  await browser.close();
}
