"use client";

import type { InrEntry } from "@/server/types";
import { compareDates } from "@/domain/date-filter";
import { periodEstimateLabel, type PeriodEntry } from "@/domain/period-entries";
import { billingMonthCoverage, combinedPoCoverage, type PoMonthCoverage } from "@/domain/po-months";
import { poResourceDetails, type PoResourceDetail } from "@/domain/po-resources";
import {
  compareSortValues, days, RecordLink, SortHeader,
  type OrderRow, type OrderTableView, type Sort, type SortKey, type TableSection,
} from "./InrOrderTable";
import { registerMoney } from "./InrRegisterSummary";
import MonthsCovered, { BillingMonthButton } from "./MonthsCovered";
import PoResourcesButton from "./PoResourcesButton";
import ResourceCompaniesButton from "./ResourceCompaniesButton";
import type { PoCoverageContext } from "./export-po-coverage";
import { TablePager, usePagedRows } from "./TablePager";
import { collect } from "./shared";

export const reportTitles = {
  "company-reports": "Company reports",
  "po-summary": "Per-PO Summary",
  "resource-profitability": "Per-Resource Profitability",
} as const;
export type ReportView = keyof typeof reportTitles;

function reportAmounts(entries: PeriodEntry<InrEntry>[]) {
  const totals = collect(entries);
  return { ...totals, unbilled: -totals.unbilled };
}
type TextField = "resource" | "number" | "company" | "period" | "coverage";
type ReportValues = Record<TextField, string> & ReturnType<typeof reportAmounts>;
export type ResourceCompanyDetail = {
  id: string;
  name: string;
  style: OrderRow["companyStyle"];
  coverage: PoMonthCoverage;
  orderCoverages: PoMonthCoverage[];
  amounts: ReturnType<typeof reportAmounts>;
  estimated: string;
};
export type ResourceResultFilters = {
  companyCount: "all" | "single" | "multiple";
  profitability: "all" | "profit" | "loss" | "even";
};
type ReportColumn = { key: keyof ReportValues & SortKey; label: string };
type ReportGroup = Omit<TableSection, "span"> & { columns: readonly ReportColumn[] };

const resource = { key: "resource", label: "Resource" } as const;
const number = { key: "number", label: "PO Number" } as const;
const company = { key: "company", label: "Company" } as const;
const worked = { key: "worked", label: "Worked Days" } as const;
const billed = { key: "billed", label: "Billed Days" } as const;
const revenue = { key: "revenue", label: "Revenue (INR)" } as const;
const cost = { key: "cost", label: "Cost (INR)" } as const;
const extras = [
  { key: "expenses", label: "Expenses (INR)" },
  { key: "bonus", label: "Bonus (INR)" },
  { key: "bgv", label: "BGV (INR)" },
] as const;
const tax = { key: "tax", label: "Tax (INR)" } as const;
const profit = { key: "profit", label: "Net Profit (INR)" } as const;

const layouts: Record<ReportView, { groups: readonly ReportGroup[]; totalSpan: number; initialSort: ReportColumn["key"] }> = {
  "company-reports": {
    groups: [
      { label: "PO Details", tone: "details", columns: [resource, number, { key: "period", label: "Billing Month" }, { key: "coverage", label: "Months Covered" }] },
      { label: "Billing", tone: "time", columns: [worked, billed, { key: "gap", label: "Unbilled" }] },
      { label: "Financials", tone: "financial", columns: [revenue, cost, ...extras, tax, { ...profit, label: "Profit (INR)" }] },
    ],
    totalSpan: 4, initialSort: "period",
  },
  "po-summary": {
    groups: [
      { label: "PO Details", tone: "details", columns: [number, resource, company] },
      { label: "Billing", tone: "time", columns: [{ key: "period", label: "Months Covered" }, { ...billed, label: "Total Billable Days" }] },
      { label: "Financials", tone: "financial", columns: [{ ...revenue, label: "Billing (INR)" }, ...extras, cost, tax, profit] },
    ],
    totalSpan: 4, initialSort: "number",
  },
  "resource-profitability": {
    groups: [
      { label: "Resource Details", tone: "details", columns: [resource, company, { key: "period", label: "Months Covered" }] },
      { label: "Billing", tone: "time", columns: [worked, billed] },
      { label: "Financials", tone: "financial", columns: [revenue, { key: "unbilled", label: "Unbilled Loss (INR)" }, cost, ...extras, tax, profit] },
    ],
    totalSpan: 3, initialSort: "resource",
  },
};

export function reportLayout(report: ReportView) {
  const layout = layouts[report];
  return {
    ...layout,
    columns: layout.groups.flatMap(({ columns }) => columns),
    sections: layout.groups.map(({ label, tone, columns }) => ({ label, tone, span: columns.length })),
  };
}

type ReportRecord = {
  id: string;
  orderId: string;
  project: string;
  estimated: string;
  resources: { id: string; name: string }[];
  resourceDetails?: PoResourceDetail[];
  companyStyle: OrderRow["companyStyle"];
  firstMonth: string;
  lastMonth: string;
  coverage: PoMonthCoverage;
  billingCoverage?: PoMonthCoverage;
  billingEntries?: PeriodEntry<InrEntry>[];
  companyDetails?: ResourceCompanyDetail[];
  values: ReportValues;
};
type ReportTable = {
  id: string;
  name: string;
  style?: OrderRow["companyStyle"];
  totalLabel: string;
  totals: ReportValues;
  records: ReportRecord[];
  entries: PeriodEntry<InrEntry>[];
};

function companyBreakdown(rows: OrderRow[]): ResourceCompanyDetail[] {
  return Array.from(groupReportRows(rows, row => row.order.companyId), ([id, group]) => {
    const first = group[0];
    const orderCoverages = [...new Map(group.map(row => [row.order.id, row.coverage])).values()];
    const entries = group.flatMap(row => row.entries);
    return {
      id, name: first.company || "Unknown company", style: first.companyStyle, orderCoverages,
      coverage: combinedPoCoverage(orderCoverages), amounts: reportAmounts(entries), estimated: periodEstimateLabel(entries),
    };
  }).sort((a, b) => compareSortValues(a.name, b.name, "ascending") || a.id.localeCompare(b.id));
}

function record(id: string, rows: OrderRow[], entries: PeriodEntry<InrEntry>[], report: ReportView, names: ReadonlyMap<string, string>, assignedIds: readonly string[]): ReportRecord {
  const first = rows[0];
  const perOrder = report !== "resource-profitability";
  const people = new Map<string, string>();
  if (perOrder) {
    for (const resourceId of assignedIds) people.set(resourceId, names.get(resourceId) ?? "Unknown resource");
  }
  for (const { resourceId, resource } of rows) {
    if (resourceId) people.set(resourceId, resource || people.get(resourceId) || "Unknown resource");
  }
  const resources = Array.from(people, ([id, name]) => ({ id, name }))
    .sort((a, b) => compareSortValues(a.name, b.name, "ascending"));
  const companyDetails = perOrder ? undefined : companyBreakdown(rows);
  const coverage = companyDetails ? combinedPoCoverage(companyDetails.map(detail => detail.coverage)) : first.coverage;
  const billingCoverage = report === "company-reports" ? billingMonthCoverage(entries, coverage.periods) : undefined;
  return {
    id, orderId: first.order.id, project: first.project, resources, companyStyle: first.companyStyle,
    resourceDetails: perOrder && resources.length > 1
      ? poResourceDetails(first.order, entries, people, [...people.keys()])
      : undefined,
    coverage, companyDetails, billingCoverage, billingEntries: billingCoverage ? entries : undefined,
    estimated: periodEstimateLabel(entries),
    firstMonth: billingCoverage?.first ?? coverage.first,
    lastMonth: billingCoverage?.last ?? coverage.last,
    values: {
      number: first.number, company: companyDetails?.map(detail => detail.name).join(", ") ?? first.company,
      resource: resources.map(({ name }) => name).join(", "),
      period: billingCoverage?.count === 1 ? billingCoverage.first : (billingCoverage ?? coverage).exportLabel,
      coverage: coverage.exportLabel,
      ...(companyDetails?.length === 1 ? companyDetails[0].amounts : reportAmounts(entries)),
    },
  };
}

function groupReportRows(rows: OrderRow[], keyFor: (row: OrderRow) => string) {
  const groups = new Map<string, OrderRow[]>();
  for (const row of rows) {
    const key = keyFor(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

function matchesResourceResult(row: ReportRecord, filters?: ResourceResultFilters) {
  if (!filters || !row.companyDetails) return true;
  const count = row.companyDetails.length;
  if (filters.companyCount === "single" && count !== 1 || filters.companyCount === "multiple" && count < 2) return false;
  const profit = row.values.profit;
  switch (filters.profitability) {
    case "profit": return profit > 0;
    case "loss": return profit < 0;
    case "even": return profit === 0;
    default: return true;
  }
}

export function companyReports(rows: OrderRow[], sort: Sort, report: ReportView, names: ReadonlyMap<string, string>, assigneesByOrder: ReadonlyMap<string, readonly string[]>, filters?: ResourceResultFilters): ReportTable[] {
  if (!rows.length) return [];

  const sortKey = reportLayout(report).columns.find((column) => column.key === sort.key)?.key ?? layouts[report].initialSort;
  const descending = sort.direction === "descending";
  const boundary = (row: ReportRecord) => {
    if (sortKey === "coverage") return descending ? row.coverage.last : row.coverage.first;
    return descending ? row.lastMonth : row.firstMonth;
  };
  const sorted = (records: ReportRecord[]) => records.sort((a, b) =>
    (sortKey === "period" || sortKey === "coverage"
      ? compareDates(boundary(a), boundary(b), descending ? "newest" : "oldest")
      : compareSortValues(a.values[sortKey], b.values[sortKey], sort.direction)) ||
    (report === "po-summary" ? compareDates(a.firstMonth, b.firstMonth, "oldest") : compareSortValues(a.values.period, b.values.period, "ascending")) ||
    compareSortValues(a.values.number, b.values.number, "ascending") ||
    compareSortValues(a.values.company, b.values.company, "ascending"));
  function tableFor(tableRows: OrderRow[]) {
    const groups = groupReportRows(tableRows, row => report === "resource-profitability"
      ? row.resourceId ?? "" : row.order.id);
    const records: ReportRecord[] = [];
    const entries: PeriodEntry<InrEntry>[] = [];
    for (const [id, group] of groups) {
      const order = group[0].order;
      const groupEntries = group.flatMap(row => row.entries);
      const row = record(id, group, groupEntries, report, names, assigneesByOrder.get(order.id) ?? order.resourceIds);
      if (!matchesResourceResult(row, filters)) continue;
      records.push(row);
      for (const entry of groupEntries) entries.push(entry);
    }
    return { records: sorted(records), entries, totals: {
      resource: "", number: "", company: "", period: "", coverage: "", ...reportAmounts(entries),
    } };
  }
  if (report === "company-reports") {
    const groups = groupReportRows(rows, row => row.order.companyId);
    return Array.from(groups, ([id, group]) => ({
      id, name: group[0].company, style: group[0].companyStyle,
      totalLabel: group[0].company + " Total", ...tableFor(group),
    })).sort((a, b) => compareSortValues(a.name, b.name, "ascending"));
  }
  const table = tableFor(rows);
  return table.records.length ? [{ id: report, name: reportTitles[report], totalLabel: "Grand Total", ...table }] : [];
}

export function* reportCoverageContexts(tables: ReportTable[]): Generator<PoCoverageContext> {
  for (const table of tables) {
    for (const row of table.records) {
      const common = { resource: row.values.resource, resources: row.resources,
        resourceId: row.resources.length === 1 ? row.resources[0].id : undefined };
      if (row.companyDetails) {
        for (const detail of row.companyDetails) {
          for (const coverage of detail.orderCoverages) {
            yield { ...common, number: coverage.periods[0]?.poNumber ?? "", company: detail.name, coverage };
          }
        }
      } else {
        yield { ...common, number: row.values.number, company: row.values.company, coverage: row.coverage };
      }
    }
  }
}

function amount(column: ReportColumn, value: number) {
  return <span className={column.key === "profit" && value > 0 ? "inr-value-revenue"
    : value < 0 ? "inr-negative" : undefined}>
    {column.label.includes("INR") ? registerMoney(value) : days.format(value)}
  </span>;
}

export default function CompanyReportTable({ reports, report, company, view, sort, onSort, openOrder, openResource, highlightUnbilled, pageResetKey }: {
  pageResetKey?: string;
  reports: ReportTable[];
  report: ReportView;
  company?: { name: string; style: OrderRow["companyStyle"] };
  view: OrderTableView;
  sort: Sort;
  onSort: (key: SortKey) => void;
  openOrder: (id: string) => void;
  openResource: (id: string) => void;
  highlightUnbilled: boolean;
}) {
  const grouped = view === "grouped";
  const { groups, columns, sections, totalSpan } = reportLayout(report);
  const tables = reports.length ? reports : [{
    id: report, name: company?.name ?? reportTitles[report], style: company?.style,
    records: [], totals: undefined, totalLabel: "",
  }];
  const page = usePagedRows(tables.reduce((count, table) => count + table.records.length, 0), pageResetKey);
  let offset = 0;
  const visibleTables = tables.flatMap((table) => {
    const start = Math.max(0, page.start - offset);
    const end = page.end - offset;
    offset += table.records.length;
    if (page.count && (end <= 0 || start >= table.records.length)) return [];
    return [{ ...table, records: table.records.slice(start, end) }];
  });
  function cell(column: ReportColumn, row: ReportRecord) {
    const value = row.values[column.key];
    if (column.key === "period" && row.billingCoverage) {
      if (row.billingCoverage.count === 1)
        return <BillingMonthButton month={row.billingCoverage.first} coverage={row.billingCoverage} />;
      return <MonthsCovered coverage={row.billingCoverage} subject={row.values.number} />;
    }
    if (column.key === "coverage" || column.key === "period") {
      const subject = report === "resource-profitability" ? row.values.resource : row.values.number;
      return <MonthsCovered coverage={row.coverage} subject={subject} />;
    }
    if (column.key === "number") return <RecordLink id={row.orderId} view="orders" open={openOrder}>{value}</RecordLink>;
    if (column.key === "resource" && row.resourceDetails)
      return <PoResourcesButton poNumber={row.values.number} resources={row.resourceDetails} openResource={openResource}
        showFinancials={report === "company-reports"} />;
    if (column.key === "resource") return row.resources.length ? row.resources.map(({ id, name }, index) => (
      <span key={id}>{index > 0 && ", "}<RecordLink id={id} view="resources" open={openResource}>{name}</RecordLink></span>
    )) : value;
    if (column.key === "company" && row.companyDetails) return <ResourceCompaniesButton
      resource={row.values.resource} companies={row.companyDetails} totals={row.values} grouped={grouped} />;
    if (column.key === "company") return (
      <span className={grouped ? "inr-company-label" : "inr-classic-company"}
        data-company={row.values.company.toLowerCase()} style={row.companyStyle}>{value}</span>
    );
    return typeof value === "number" ? amount(column, value) : value;
  }
  return (
    <><div key={page.index} ref={page.scrollRef} className="wp-table-scroll inr-ledger company-report-ledger"
      data-report={report}
      tabIndex={0} role="region"
      aria-label={report === "company-reports" ? "Company report tables" : reportTitles[report] + " table"}>
      {visibleTables.map(({ id, name, style, records, totals, totalLabel }) => (
        <table key={id} className={grouped ? "wp-table inr-register-table company-report-table" : "inr-classic-table company-report-table"}
          style={style} data-company={name.toLowerCase()} aria-label={report === "company-reports" ? name + " report" : name}>
          {grouped && sections.map(({ label, span }) => <colgroup key={label} span={span} />)}
          <thead>
            {reports.length > 1 && <tr className="company-report-title"><td colSpan={columns.length}>{name}</td></tr>}
            {grouped && (
              <tr className="inr-table-groups">
                {sections.map(({ label, span, tone }) => (
                  <th key={label} scope="colgroup" colSpan={span} className={"inr-heading-" + tone}>{label}</th>
                ))}
              </tr>
            )}
            <tr>
              {groups.flatMap(({ tone, columns }) => columns.map(({ key, label }) => (
                <SortHeader key={key} field={key} sort={sort} onSort={onSort}
                  className={grouped ? "inr-heading-" + tone : undefined}>{label}</SortHeader>
              )))}
            </tr>
          </thead>
          <tbody>
            {records.map((row) => (
              <tr key={row.id} className={highlightUnbilled && row.values.gap > 0 ? (grouped ? "inr-gap-row" : "inr-classic-gap") : undefined}>
                {columns.map((column, index) => {
                  const Cell = index === 0 ? "th" : "td";
                  const key = column.key;
                  return <Cell key={key} scope={index === 0 ? "row" : undefined}
                    className={key === "number" ? "inr-po-number"
                      : key === "coverage" || (key === "period" && report !== "company-reports") || (key === "resource" && row.resources.length > 1) ? "inr-report-list"
                      : typeof row.values[key] === "number" || key === "period" ? "inr-numeric" : undefined}>
                    {cell(column, row)}
                    {index === 0 && row.estimated && <small className="inr-estimate-label">{row.estimated}</small>}
                  </Cell>;
                })}
              </tr>
            ))}
          </tbody>
          {totals && <tfoot>
            <tr>
              <th scope="row" colSpan={totalSpan}>{totalLabel}</th>
              {columns.slice(totalSpan).map((column) => {
                const value = totals[column.key];
                return <td key={column.key} className="inr-numeric">{typeof value === "number" ? amount(column, value) : value}</td>;
              })}
            </tr>
          </tfoot>}
        </table>
      ))}
    </div><TablePager page={page} label={reportTitles[report]} /></>
  );
}
