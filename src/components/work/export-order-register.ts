import writeXlsxFile, { type FileContent, type Feature, type Row } from "write-excel-file/universal-single-thread";
import { getCellAddress, insertElementMarkupAccordingToOrderOfSiblings } from "write-excel-file/utility";
import { periodEntryAmounts } from "@/domain/period-entries";
import type { PoResourceDetail } from "@/domain/po-resources";
import { inrRegisterExportData, type OrderRow, type OrderTableView, type RegisterExportData, type Sort, type TableSection } from "./InrOrderTable";
import { reportCoverageContexts, reportLayout, type companyReports, type ReportView } from "./CompanyReportTable";
import { poCoverageExportData } from "./export-po-coverage";
import type { registerSummaryMetrics } from "./InrRegisterSummary";
import { downloadFile } from "./shared";

const bandStyles = {
  details: { backgroundColor: "#d7e1f7", textColor: "#4338b9" },
  time: { backgroundColor: "#d3f0e5", textColor: "#03664a" },
  financial: { backgroundColor: "#e5ddf6", textColor: "#5920b4" },
  notes: { backgroundColor: "#dce6f2", textColor: "#3c495d" },
};
const cellBorder = { borderColor: "#cbd5e1", borderStyle: "thin" } as const;
const headerStyle = { ...cellBorder, align: "center", alignVertical: "center", fontWeight: "bold", height: 22, wrap: true } as const;
const moneyFormat = '"₹"#,##0.00;-"₹"#,##0.00';

const workbookStyle = { fontFamily: "Segoe UI", fontSize: 10 };
type ExportSummary = { cards: ReturnType<typeof registerSummaryMetrics>; selection: [string, string][] };
type ExportSheet = {
  sheet: string;
  data: Row[];
  columns: { width: number }[];
  stickyRowsCount?: number;
  filterRange?: string;
  subtotals?: Map<string, number>;
};

function summarySheet({ cards, selection }: ExportSummary): ExportSheet {
  const headings = (first: string): Row => [first, "Value"].map(value => ({
    ...headerStyle, value, backgroundColor: "#174b8c", textColor: "#ffffff",
  }));
  const data: Row[] = [headings("Metric")];
  for (const card of cards) {
    data.push([{ value: card.label }, {
      type: Number, value: card.value, align: "right", fontWeight: "bold",
      format: card.currency ? moneyFormat : Number.isInteger(card.value) ? "0" : "0.00",
      textColor: card.debit ? "#b42332" : card.credit ? "#047857" : "#174b8c",
    }]);
  }
  data.push([], headings("Selection"), ...selection.map(([label, value]): Row =>
    [{ value: label }, { type: String, value, wrap: true }]));
  return { data, sheet: "Summary", columns: [{ width: 33 }, { width: 50 }] };
}

async function downloadWorkbook(filename: string, sheets: ExportSheet[]) {
  const feature: Feature<FileContent | string> = { files: { transform: { "xl/worksheets/sheet{id}.xml": {
    transform(xml, _options, { sheetIndex }) {
      const { filterRange, subtotals } = sheets[sheetIndex];
      if (!filterRange) return xml;
      // Store the on-screen totals as the cached results, including for viewers without a calculation engine.
      if (subtotals?.size) xml = xml.replace(/<f>(SUBTOTAL\(109,[A-Z]+\d+:[A-Z]+\d+\))<\/f>/g,
        (formulaXml, formula: string) => formulaXml + "<v>" + subtotals.get(formula) + "</v>");
      return insertElementMarkupAccordingToOrderOfSiblings(xml, "xl/worksheets/sheet{id}.xml", "worksheet",
        `<autoFilter ref="${filterRange}"/>`);
    },
  } } } };
  const workbook = await writeXlsxFile(sheets, { ...workbookStyle, features: [feature] }).toBlob();
  downloadFile(filename, workbook);
}

export async function exportOrderRegister(rows: OrderRow[], sort: Sort, view: OrderTableView, highlightUnbilled: boolean, summary: ExportSummary) {
  const { data, orders, sections } = inrRegisterExportData(rows, sort, view, highlightUnbilled);
  const sheets = [registerSheet(data, view === "grouped" ? "Grouped" : "Classic", sections, "#1a56a0"), summarySheet(summary)];
  sheets.push(registerSheet(poCoverageExportData(orders), "PO coverage", [], "#174b8c"));
  const breakdown = resourceBreakdown(orders, highlightUnbilled);
  if (breakdown.records.length) sheets.push(registerSheet(breakdown, "Resource breakdown", [], "#174b8c"));
  if (orders.some(row => (row.resources?.length ?? 0) > 1 || row.entries.length > 1)) {
    sheets.push(registerSheet(resourceEntrySheet(orders, highlightUnbilled), "Resource entries", [], "#174b8c"));
  }
  await downloadWorkbook(`purchase-orders-${view}.xlsx`, sheets);
}

function resourceBreakdown(orders: Iterable<{ number: string; company: string; resources?: PoResourceDetail[] }>, highlight: boolean, includeFinancials = false): RegisterExportData {
  const financialColumns = includeFinancials ? [
    { key: "cost", label: "Cost (INR)" }, { key: "expenses", label: "Expenses (INR)" },
    { key: "bonus", label: "Bonus (INR)" }, { key: "bgv", label: "BGV (INR)" },
    { key: "tax", label: "Tax (INR)" }, { key: "profit", label: "Profit (INR)" },
  ] as const : [];
  const columns: RegisterExportData["columns"] = [
    { key: "number", label: "PO Number" }, { key: "company", label: "Company" }, { key: "resource", label: "Resource" },
    { key: "rate", label: "Rate (INR/day)" }, { key: "worked", label: "Worked Days" }, { key: "billed", label: "Billed Days" },
    { key: "gap", label: "Unbilled Days" }, { key: "revenue", label: "Revenue (INR)" }, ...financialColumns,
  ];
  const records: RegisterExportData["records"] = [];
  for (const { number, company, resources } of orders) {
    if (!resources || resources.length < 2) continue;
    for (const person of resources) records.push({
      hasUnbilled: highlight && person.gap > 0, estimated: person.estimated ? "Includes estimates" : "",
      cells: [number, company, person.name, person.rateVaries ? "Varies" : person.rate ?? null,
        person.worked, person.billed, person.gap, person.revenue, ...financialColumns.map(({ key }) => person[key])],
    });
  }
  return { columns, records };
}

type EntrySheetOrder = Pick<OrderRow, "number" | "company" | "project" | "resource" | "resources" | "entries">;

function resourceEntrySheet(orders: EntrySheetOrder[], highlightUnbilled: boolean): RegisterExportData {
  const columns: RegisterExportData["columns"] = [
    { key: "number", label: "PO Number" }, { key: "company", label: "Company" }, { key: "project", label: "Project" },
    { key: "resource", label: "Resource" }, { key: "period", label: "Billing month" }, { key: "rate", label: "Rate (INR/day)" },
    { key: "worked", label: "Worked Days" }, { key: "billed", label: "Billed Days" }, { key: "gap", label: "Unbilled Days" },
    { key: "revenue", label: "Revenue (INR)" }, { key: "cost", label: "Cost (INR)" }, { key: "expenses", label: "Expenses (INR)" },
    { key: "bonus", label: "One-time Bonus (INR)" }, { key: "bgv", label: "BGV Amount (INR)" }, { key: "tax", label: "Tax (INR)" },
    { key: "profit", label: "Net Profit (INR)" }, { key: "remark", label: "Remark" },
  ];
  const records: RegisterExportData["records"] = [];
  for (const row of orders) {
    const resources = row.resources ?? [];
    const names = new Map(resources.map(person => [person.id, person.name]));
    const billedIds = new Set<string>();
    for (const entry of row.entries) {
      billedIds.add(entry.resourceId);
      const amount = periodEntryAmounts(entry);
      records.push({
        hasUnbilled: highlightUnbilled && amount.gap > 0, estimated: entry.periodEstimate ? "Estimated" : "",
        cells: [row.number, row.company, row.project, names.get(entry.resourceId) ?? row.resource, entry.month, entry.rate,
          amount.worked, amount.billed, amount.gap, amount.revenue, amount.cost, amount.expenses, amount.bonus, amount.bgv,
          amount.tax, amount.profit, entry.remark],
      });
    }
    for (const person of resources) {
      if (billedIds.has(person.id)) continue;
      records.push({ hasUnbilled: false, cells: [row.number, row.company, row.project, person.name, null, person.rate ?? null,
        null, null, null, null, null, null, null, null, null, null, null] });
    }
  }
  return { columns, records };
}

function classicReportColor(name: string, hue: string | number | undefined) {
  if (name.toLowerCase() === "oracle") return "#a82e22";
  // Resolve the same HSL colour used by the company table to Excel's RGB format.
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return "#174b8c";
  context.fillStyle = `hsl(${hue ?? 215}, 55%, 34%)`;
  return context.fillStyle;
}

function companyBreakdown(resources: ReturnType<typeof companyReports>[number]["records"], highlightUnbilled: boolean): RegisterExportData {
  const { columns } = reportLayout("resource-profitability");
  const records: RegisterExportData["records"] = [];
  for (const resource of resources) {
    for (const company of resource.companyDetails ?? []) {
      const values = { ...resource.values, ...company.amounts, company: company.name, period: company.coverage.exportLabel };
      records.push({
        hasUnbilled: highlightUnbilled && company.amounts.gap > 0,
        estimated: company.estimated,
        cells: columns.map(({ key }) => values[key]),
      });
    }
  }
  return { columns, records };
}

export async function exportCompanyReports(reports: ReturnType<typeof companyReports>, view: OrderTableView, report: ReportView, highlightUnbilled: boolean, summary: ExportSummary) {
  const names = new Set(["summary", "po coverage", "resource breakdown", "resource entries", "history"]);
  const { columns, sections, totalSpan } = reportLayout(report);
  const sheets = reports.map(({ name, records, totals, totalLabel, style }) => {
    const base = name.replace(/[\\/:?*\[\]]/g, " ").trim().replace(/^'+|'+$/g, "") || "Company";
    let sheet = base.slice(0, 31).replace(/'+$/, "");
    for (let index = 2; names.has(sheet.toLowerCase()); index++) {
      const suffix = ` (${index})`;
      sheet = base.slice(0, 31 - suffix.length) + suffix;
    }
    names.add(sheet.toLowerCase());
    const rows: RegisterExportData["records"] = records.map(({ values, estimated, resources, companyDetails }) => ({
      hasUnbilled: highlightUnbilled && values.gap > 0,
      estimated,
      cells: columns.map(({ key }) => {
        if (key === "resource" && values.resource.length > 32_767) return `${resources.length} resources (see Resource breakdown)`;
        if (key === "company" && companyDetails && values.company.length > 32_767) return `${companyDetails.length} companies (see Company breakdown)`;
        return values[key];
      }),
    }));
    rows.push({
      hasUnbilled: false, total: true,
      estimated: records.some((record) => record.estimated) ? "Includes estimates" : "",
      cells: columns.map(({ key }, index) =>
        index === 0 ? totalLabel : index < totalSpan ? null : totals[key]),
    });
    const color = classicReportColor(name, (style as { "--company-hue"?: string | number } | undefined)?.["--company-hue"]);
    return registerSheet({ columns, records: rows }, sheet, view === "grouped" ? sections : [], color,
      report === "company-reports" ? undefined : "#dff3e5");
  });
  sheets.push(summarySheet(summary), registerSheet(poCoverageExportData(reportCoverageContexts(reports)), "PO coverage", [], "#174b8c"));
  const records = reports.flatMap(table => table.records);
  if (report === "resource-profitability") {
    sheets.push(registerSheet(companyBreakdown(records, highlightUnbilled), "Company breakdown", [], "#174b8c"));
  } else {
    const breakdown = resourceBreakdown(records.map(row => ({
      number: row.values.number, company: row.values.company, resources: row.resourceDetails,
    })), highlightUnbilled, report === "company-reports");
    if (breakdown.records.length) sheets.push(registerSheet(breakdown, "Resource breakdown", [], "#174b8c"));
    if (report === "company-reports" && records.some(row => (row.billingEntries?.length ?? 0) > 1)) {
      const orders = records.map(row => ({
        number: row.values.number, company: row.values.company, project: row.project,
        resource: row.values.resource, resources: row.resourceDetails, entries: row.billingEntries ?? [],
      }));
      sheets.push(registerSheet(resourceEntrySheet(orders, highlightUnbilled), "Resource entries", [], "#174b8c"));
    }
  }
  await downloadWorkbook(`${report}-${view}.xlsx`, sheets);
}

function registerSheet(
  { columns, records }: RegisterExportData,
  sheet: string,
  sections: readonly TableSection[],
  headerColor: string,
  totalColor = "#f4f6f9",
): ExportSheet {
  const grouped = sections.length > 0;
  if (records.some((row) => row.estimated)) {
    columns = [...columns, { key: "basis", label: "Period amounts" }];
    records = records.map((row) => ({
      ...row, cells: [...row.cells, row.estimated === undefined ? null : row.estimated || "Recorded"],
    }));
    if (grouped) sections = [...sections, { label: "Calculation", span: 1, tone: "notes" }];
  }
  const data: Row[] = [];
  if (grouped) {
    data.push(sections.flatMap(({ label, span, tone }) => [
      { value: label, columnSpan: span, ...headerStyle, ...bandStyles[tone] },
      ...Array<null>(span - 1).fill(null),
    ]));
  }
  const headerFills = sections.flatMap(section => Array<string>(section.span).fill(bandStyles[section.tone].backgroundColor));
  data.push(columns.map(({ label }, index) => ({
    value: label,
    ...headerStyle,
    backgroundColor: grouped ? headerFills[index] : headerColor,
    textColor: grouped ? "#0f172a" : "#ffffff",
  })));
  const headerRow = data.length;
  const lastDataRow = headerRow + records.length - (records.at(-1)?.total ? 1 : 0);
  const subtotals = new Map<string, number>();
  for (const { cells, hasUnbilled, total } of records) {
    const lineCount = cells.reduce<number>((max, value, index) => {
      if (typeof value !== "string") return max;
      const width = columns[index].key === "remark" ? 48 : 42;
      const lines = value.split("\n").reduce((total, line) => total + Math.max(1, Math.ceil(line.length / width)), 0);
      return Math.max(max, lines);
    }, 1);
    const height = Math.min(400, lineCount * 14);
    data.push(cells.map((value, index) => {
      const { key, label } = columns[index];
      const style = {
        ...cellBorder,
        alignVertical: "center" as const,
        backgroundColor: total ? totalColor : hasUnbilled ? "#f9dedb" : undefined,
        fontWeight: total ? "bold" as const : undefined,
        height,
      };
      if ((key === "createdAt" || key === "startDate" || key === "endDate") && typeof value === "string" && value >= "1900-01-01") {
        return { ...style, type: Date, value: new Date(value + "T00:00:00Z"), format: "d mmm yyyy" };
      }
      if (key === "period" && ["month", "billing month", "billing months"].includes(label.toLowerCase()) &&
          typeof value === "string" && /^\d{4}-\d{2}$/.test(value) && value >= "1900-01") {
        return { ...style, type: Date, value: new Date(value + "-01T00:00:00Z"), format: "mmm yyyy" };
      }
      if (typeof value === "number") {
        const result = key === "profit" || key === "unbilled";
        const numericStyle = {
          ...style, align: "right" as const,
          textColor: result ? value < 0 ? "#a32435" : value > 0 ? "#047857" : undefined : undefined,
          format: label.includes("INR") ? moneyFormat : Number.isInteger(value) ? "0" : "0.00",
        };
        if (total && lastDataRow > headerRow) {
          const formula = `SUBTOTAL(109,${getCellAddress(headerRow, index)}:${getCellAddress(lastDataRow - 1, index)})`;
          subtotals.set(formula, value);
          return { ...numericStyle, type: "Formula", value: formula };
        }
        return { ...numericStyle, value, type: Number };
      }
      return { ...style, value: value ?? undefined, type: String, wrap: key === "remark" || (typeof value === "string" && (value.length > 42 || value.includes("\n"))) };
    }));
  }
  return {
    data, sheet,
    stickyRowsCount: headerRow, subtotals,
    filterRange: lastDataRow > headerRow ? `A${headerRow}:${getCellAddress(lastDataRow - 1, columns.length - 1)}` : undefined,
    columns: columns.map(({ key, label }, index) => ({
      width: key === "remark" ? 56 : records.reduce((width, { cells }) => {
        const value = cells[index];
        return typeof value === "string" ? Math.min(48, Math.max(width, value.length + 3)) : width;
      }, Math.max(16, label.length + 5)),
    })),
  };
}
