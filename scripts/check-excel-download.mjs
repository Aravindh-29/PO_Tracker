import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { unzipSync, strFromU8 } from "fflate";
import { poMonthCoverage } from "../src/domain/po-months.ts";

// Inspect the actual OOXML download. DOMParser handles namespaces, escaped XML
// and string values without relying on the workbook writer's implementation.
async function readWorkbook(page, download) {
  const files = unzipSync(await readFile(await download.path()), { filter: entry =>
    entry.name.startsWith("xl/") && (entry.name.endsWith(".xml") || entry.name.endsWith(".rels")) });
  const xml = Object.fromEntries(Object.entries(files).map(([name, data]) => [name, strFromU8(data)]));
  return page.evaluate(parts => {
    const parse = name => new DOMParser().parseFromString(parts[name], "application/xml");
    const book = parse("xl/workbook.xml");
    const targets = new Map([...parse("xl/_rels/workbook.xml.rels").getElementsByTagName("Relationship")]
      .map(rel => [rel.getAttribute("Id"), rel.getAttribute("Target")]));
    const strings = parts["xl/sharedStrings.xml"]
      ? [...parse("xl/sharedStrings.xml").getElementsByTagName("si")].map(node => node.textContent) : [];
    const styles = parse("xl/styles.xml");
    const fills = [...styles.getElementsByTagName("fill")].map(fill => fill.getElementsByTagName("fgColor")[0]?.getAttribute("rgb"));
    const cellFills = [...styles.getElementsByTagName("cellXfs")[0].children].map(xf => fills[Number(xf.getAttribute("fillId"))]);
    return [...book.getElementsByTagName("sheet")].map(sheet => {
      const target = targets.get(sheet.getAttribute("r:id"));
      const doc = parse(new URL(target, "https://excel.invalid/xl/workbook.xml").pathname.slice(1));
      const xmlRows = [...doc.getElementsByTagName("row")];
      const rows = xmlRows.map(row => {
        const values = [];
        for (const cell of row.getElementsByTagName("c")) {
          const letters = cell.getAttribute("r").match(/^[A-Z]+/)[0];
          const column = [...letters].reduce((n, char) => n * 26 + char.charCodeAt(0) - 64, 0) - 1;
          const text = cell.getElementsByTagName("v")[0]?.textContent;
          const type = cell.getAttribute("t");
          if (type === "inlineStr") values[column] = cell.getElementsByTagName("is")[0]?.textContent;
          else if (type === "s") values[column] = strings[Number(text)];
          else if (text != null) values[column] = type === "str" || type === "d" ? text : Number(text);
        }
        return Array.from(values, value => value ?? null);
      });
      const firstCellFills = xmlRows.map(row => cellFills[Number(row.getElementsByTagName("c")[0]?.getAttribute("s"))] ?? null);
      const subtotalRanges = [...doc.getElementsByTagName("f")].map(f => f.textContent);
      return { name: sheet.getAttribute("name"), rows, firstCellFills, subtotalRanges, filter: doc.getElementsByTagName("autoFilter")[0]?.getAttribute("ref") };
    });
  }, xml);
}

const asNumber = text => Number(text.replace(/[₹,\s]/g, "").replace("−", "-"));
const excelDate = iso => Date.parse(iso + "T00:00:00Z") / 86400000 + 25569;

function checkCompanyOrderEntries(rows, headings, detail) {
  const poIndex = headings.indexOf("PO Number");
  assert.equal(new Set(rows.map(row => row[poIndex])).size, rows.length, "One company report row per PO");
  if (!detail) return;
  const [detailHeaders, ...entries] = detail.rows;
  const entriesByOrder = Map.groupBy(entries, entry => entry[detailHeaders.indexOf("PO Number")]);
  for (const row of rows) {
    const number = row[poIndex];
    const records = entriesByOrder.get(number);
    assert.ok(records?.length, "Billing entries for " + number);
    const months = [...new Set(records.map(entry => entry[detailHeaders.indexOf("Billing month")]).filter(value => value != null))];
    const isoMonth = value => typeof value === "number"
      ? new Date((value - 25569) * 86400000).toISOString().slice(0, 7) : value;
    const expectedPeriod = months.length === 1 ? months[0] : poMonthCoverage({}, months.map(value => ({ month: isoMonth(value) }))).exportLabel;
    assert.equal(row[headings.indexOf("Billing Month")], expectedPeriod, "Actual posted months for " + number);
    for (const [main, entry] of [["Worked Days", "Worked Days"], ["Billed Days", "Billed Days"], ["Unbilled", "Unbilled Days"],
      ["Revenue (INR)", "Revenue (INR)"], ["Cost (INR)", "Cost (INR)"], ["Expenses (INR)", "Expenses (INR)"],
      ["Bonus (INR)", "One-time Bonus (INR)"], ["BGV (INR)", "BGV Amount (INR)"], ["Tax (INR)", "Tax (INR)"], ["Profit (INR)", "Net Profit (INR)"]]) {
      const total = records.reduce((sum, record) => sum + (record[detailHeaders.indexOf(entry)] ?? 0), 0);
      assert.ok(Math.abs(row[headings.indexOf(main)] - total) < 0.01, number + " detail reconciles for " + main);
    }
  }
}

function checkResourceCompanies(resources, headers, detail) {
  assert.ok(detail, "Resource profitability has a Company breakdown worksheet");
  const [detailHeaders, ...companies] = detail.rows;
  const name = detailHeaders.indexOf("Company");
  let offset = 0;
  const groups = resources.map(resource => {
    const listed = resource[headers.indexOf("Company")];
    const longList = /^(\d+) companies \(see Company breakdown\)$/.exec(listed);
    const matches = [];
    let companyNames = "";
    do {
      const company = companies[offset++];
      assert.ok(company, "Every resource has an exported company breakdown");
      assert.equal(company[detailHeaders.indexOf("Resource")], resource[headers.indexOf("Resource")], "Breakdown follows main sheet order");
      if (!longList) companyNames += (matches.length ? ", " : "") + company[name];
      matches.push(company);
    } while (longList ? matches.length < Number(longList[1]) : companyNames !== listed);
    for (const label of headers.filter(label => label.includes("(INR)") || label.endsWith(" Days"))) {
      const total = matches.reduce((amount, row) => amount + row[detailHeaders.indexOf(label)], 0);
      assert.ok(Math.abs(total - resource[headers.indexOf(label)]) < 0.005, "Company amounts reconcile for " + label);
    }
    return matches;
  });
  assert.equal(offset, companies.length, "All exported companies belong to the filtered resources");
  return groups;
}

export async function checkExcelDownload(page, table, style, selection = {}) {
  const visible = await table.evaluate(el => {
    const headers = [...el.tHead.rows[el.tHead.rows.length - 1].cells].map(c => c.innerText.trim().replace(/\s+/g, " "));
    const readRow = row => [...row.cells].flatMap(c => {
      const copy = c.cloneNode(true);
      copy.querySelectorAll(".inr-estimate-label,.inr-po-created").forEach(node => node.remove());
      const cell = { text: copy.textContent.trim(), date: c.querySelector("time")?.dateTime,
        attachments: Number(c.querySelector('a[aria-label*="attachment"]')?.textContent.trim().split(" ")[0] ?? 0) };
      return [cell, ...Array(c.colSpan - 1).fill(null)];
    });
    return {
      headers, bands: [...el.querySelectorAll("thead th[scope=colgroup]")].map(th => th.textContent.trim()),
      rows: [...el.tBodies[0].rows].map(readRow), total: el.tFoot ? readRow(el.tFoot.rows[0]) : null,
      highlights: [...el.tBodies[0].rows].map(row => row.matches(".inr-classic-gap, .inr-gap-row")),
    };
  });
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export Excel", exact: true }).click();
  const download = await pending;
  const sheets = await readWorkbook(page, download);
  const main = sheets[0];
  const headerRow = style === "Grouped" ? 1 : 0;
  const columns = main.rows[headerRow];
  const context = download.suggestedFilename();
  assert.ok(context.endsWith(".xlsx"));
  assert.deepEqual(columns.filter(label => visible.headers.includes(label)), visible.headers, context + " table headings");
  if (style === "Grouped") {
    assert.deepEqual(main.rows[0].filter(label => visible.bands.includes(label)), visible.bands, context + " grouped headings");
  }
  assert.ok(main.filter?.startsWith("A" + (headerRow + 1) + ":"), context + " AutoFilter uses column headings");
  const dataRows = main.rows.slice(headerRow + 1);
  if (context.startsWith("company-reports-")) {
    checkCompanyOrderEntries(dataRows.slice(0, -1), columns, sheets.find(sheet => sheet.name === "Resource entries"));
  }
  const companyBreakdown = sheets.find(sheet => sheet.name === "Company breakdown");
  const resourceCompaniesByRow = context.startsWith("resource-profitability-")
    ? checkResourceCompanies(dataRows.slice(0, -1), columns, companyBreakdown) : [];
  const summary = sheets.find(sheet => sheet.name === "Summary");
  assert.ok(summary, context + " summary cards and selection");
  const summaryValues = new Map(summary.rows.map(row => [row[0], row[1]]));
  const cards = await page.locator(".inr-summary-card").evaluateAll(items =>
    items.map(el => [el.querySelector("dt").textContent, el.querySelector("dd").textContent, el.querySelector("dd").className]));
  for (const [label, shown, tone] of cards) {
    const amount = asNumber(shown);
    assert.equal(summaryValues.get(label), amount, context + " summary card " + label);
    if (label === "Total Profit (INR)" || label === "Net Profit (INR)") {
      assert.equal(tone, amount < 0 ? "inr-summary-debit" : amount > 0 ? "inr-summary-credit" : "", context + " profit sign");
    }
  }
  if (context === "purchase-orders-classic.xlsx") {
    await page.getByRole("combobox", { name: "Sort by", exact: true }).click();
    const menu = page.getByRole("listbox", { name: "Sort by", exact: true });
    assert.equal(await menu.getByRole("option", { name: /^(Project|Location|Authorised Days) [↑↓]$/ }).count(), 0,
      "Classic sorting uses its displayed columns");
    await page.keyboard.press("Escape");
  }
  assert.equal(summaryValues.get("View"), style, context + " selected table view");
  for (const [label, expected] of Object.entries(selection)) {
    assert.equal(summaryValues.get(label), expected, context + " selected " + label);
  }
  const basis = page.getByRole("combobox", { name: "Filter dates by", exact: true });
  if (await basis.count()) assert.equal(summaryValues.get("Date basis"), (await basis.innerText()).trim());
  const pager = page.locator("main .table-pager > span").first();
  const filteredCount = await pager.count()
    ? Number((await pager.textContent()).split(" of ").at(-1).replaceAll(",", "")) : visible.rows.length;
  assert.equal(dataRows.length, filteredCount + Number(!!visible.total), context + " exports the entire filtered result");
  const compare = (row, cells, rowIndex, total = false) => {
    visible.headers.forEach((label, i) => {
      const cell = cells[i];
      if (!cell) return;
      const value = row[columns.indexOf(label)] ?? null;
      const message = context + " row " + rowIndex + " " + label;
      if (!total && label === "PO Number" && cell.date?.length === 10) {
        assert.equal(row[columns.indexOf("PO creation date")], excelDate(cell.date), message + " creation date");
      }
      if (!total && label === "Remark") {
        assert.equal(row[columns.indexOf("Attachments")], cell.attachments, message + " attachment count");
      } else if ((label === "Month" || label === "Billing Month") && cell.date?.length === 7) {
        assert.equal(value, excelDate(cell.date + "-01"), message);
      } else if (label === "Months Covered" || label === "PO Period" || label === "Month" || label === "Billing Month") {
        if (cell.text && cell.text !== "—" && !total) assert.ok(value != null && value !== "", message);
      } else if (label === "Resource" && /^\d+ resources$/.test(cell.text)) {
        assert.ok(value && sheets.some(sheet => sheet.name === "Resource breakdown"), message + " resource detail");
        if (columns.includes("Resource count")) assert.equal(row[columns.indexOf("Resource count")], parseInt(cell.text, 10), message);
      } else if (label === "Company" && /^\d+ companies$/.test(cell.text)) {
        assert.equal(resourceCompaniesByRow[rowIndex - 1].length, parseInt(cell.text, 10), message + " company count");
      } else if (cell.text === "—" || !cell.text) {
        assert.ok(value == null || value === "", message);
      } else if ((label.includes("INR") || /Days|Unbilled/.test(label)) && cell.text !== "Varies") {
        assert.equal(value, asNumber(cell.text), message + " numeric value");
      } else {
        assert.equal(value, cell.text, message);
      }
    });
  };
  visible.rows.forEach((cells, i) => {
    compare(dataRows[i], cells, i + 1);
    const fill = main.firstCellFills[headerRow + 1 + i];
    assert.equal(fill?.toUpperCase().endsWith("F9DEDB") ?? false, visible.highlights[i], context + " row highlight " + (i + 1));
  });
  if (visible.total) {
    compare(dataRows.at(-1), visible.total, "total", true);
    assert.ok(main.subtotalRanges.some(formula => formula.startsWith("SUBTOTAL(109,")), context + " totals recalculate when filtering in Excel");
  }

  const rowNumber = row => row.locator("a[href*='view=orders']").first().innerText();
  if (companyBreakdown) {
    const [labels, ...records] = companyBreakdown.rows;
    const resourceCompanies = new Set(records.map(row => JSON.stringify([row[labels.indexOf("Resource")], row[labels.indexOf("Company")]])));
    const [poLabels, ...poRows] = sheets.find(sheet => sheet.name === "PO coverage").rows;
    for (const row of poRows) assert.ok(resourceCompanies.has(JSON.stringify([
      row[poLabels.indexOf("Resource")], row[poLabels.indexOf("Company")],
    ])), "Each PO is attributed to its own company in the coverage sheet");
    const button = table.getByRole("button", { name: /^\d+ companies$/ }).first();
    if (await button.count()) {
      const sourceRow = button.locator("xpath=ancestor::tr[1]");
      const name = await sourceRow.getByRole("link").first().innerText();
      const rowIndex = await sourceRow.evaluate(row => row.sectionRowIndex);
      const recordGroup = resourceCompaniesByRow[rowIndex];
      await button.click();
      const popup = page.getByRole("dialog", { name: "Company breakdown for " + name, exact: true });
      const popupRows = await popup.locator("tbody tr").evaluateAll(rows => rows.map(row => [...row.cells].map(cell => {
        const copy = cell.cloneNode(true);
        copy.querySelector("small")?.remove();
        return copy.textContent.trim();
      })));
      assert.ok(popupRows.length, "Company details visible in popover");
      const popupColumns = ["Company", "Months Covered", "Worked Days", "Billed Days", "Revenue (INR)", "Net Profit (INR)"];
      for (const [i, values] of popupRows.entries()) {
        for (const [j, label] of popupColumns.entries()) {
          const value = recordGroup[i][labels.indexOf(label)];
          const expected = j < 2 ? values[j] : asNumber(values[j]);
          assert.equal(j === 1 && !value ? "—" : value, expected, context + " company breakdown popup " + label);
        }
      }
      await page.keyboard.press("Escape");
    }
  }
  const resource = table.getByRole("button", { name: /^\d+ resources$/ }).first();
  if (await resource.count()) {
    const number = await rowNumber(resource.locator("xpath=ancestor::tr[1]"));
    await resource.click();
    const popup = page.getByRole("dialog", { name: "Resources for " + number, exact: true });
    const display = await popup.locator("tbody tr").evaluateAll(rows => rows.map(row =>
      [...row.cells].map((cell, i) => i === 0 ? cell.querySelector(".po-resource-name").textContent : cell.textContent.trim())));
    const detail = sheets.find(sheet => sheet.name === "Resource breakdown");
    const [labels, ...records] = detail.rows;
    const detailColumns = ["Rate (INR/day)", "Worked Days", "Billed Days", "Unbilled Days", "Revenue (INR)"];
    if (context.startsWith("company-reports-")) {
      detailColumns.push("Cost (INR)", "Expenses (INR)", "Bonus (INR)", "BGV (INR)", "Tax (INR)", "Profit (INR)");
    }
    assert.deepEqual(labels.slice(3, 3 + detailColumns.length), detailColumns, context + " resource detail columns");
    for (const [name, ...values] of display) {
      const record = records.find(r => r[labels.indexOf("PO Number")] === number && r[labels.indexOf("Resource")] === name);
      assert.ok(record, context + " resource details for " + name);
      assert.equal(values.length, detailColumns.length, context + " popup detail columns");
      for (const [index, value] of values.entries()) {
        const key = detailColumns[index];
        assert.equal(record[labels.indexOf(key)] ?? null, value === "Varies" ? value : value === "—" ? null : asNumber(value), context + " " + key);
      }
    }
    await page.keyboard.press("Escape");
  }
  const notes = table.getByRole("button", { name: /^Remark for / }).first();
  if (await notes.count()) {
    const number = await rowNumber(notes.locator("xpath=ancestor::tr[1]"));
    await notes.click();
    const popup = page.getByRole("dialog", { name: "Remarks for " + number, exact: true });
    const groups = await popup.locator(".po-remark-group").evaluateAll(groups => groups.map(group => ({
      name: group.querySelector("h4").textContent, notes: [...group.querySelectorAll("p")].map(p => p.textContent),
    })));
    const row = dataRows.find(r => r[columns.indexOf("PO Number")] === number);
    const exported = row[columns.indexOf("Remark")];
    for (const group of groups) {
      const text = group.notes.join("\n");
      assert.ok(exported.includes(groups.length > 1 ? group.name + "\n" + text : text), context + " attributed remarks");
    }
    await page.keyboard.press("Escape");
  }
  const coverage = table.locator("tbody .po-month-trigger:not(.po-resource-trigger)").first();
  if (await coverage.count()) {
    await coverage.click();
    const popup = page.getByRole("dialog");
    const dates = await popup.locator(".po-month-dates tbody tr").evaluateAll(rows => rows.map(row =>
      [row.cells[0].textContent, ...[row.cells[1], row.cells[2]].map(cell => cell.querySelector("time")?.dateTime)]));
    const details = sheets.find(sheet => sheet.name === "PO coverage");
    assert.ok(details, context + " PO coverage sheet");
    const [labels, ...records] = details.rows;
    for (const [number, start, end] of dates) {
      assert.ok(records.some(r => r[labels.indexOf("PO Number")] === number
        && (r[labels.indexOf("PO start")] ?? null) === (start ? excelDate(start) : null)
        && (r[labels.indexOf("PO end")] ?? null) === (end ? excelDate(end) : null)), context + " coverage dates for " + number);
    }
    await page.keyboard.press("Escape");
  }
}
