"use client";

import { useMemo, type CSSProperties, type ReactNode } from "react";
import { TablePager, usePagedRows } from "./TablePager";
import { ArrowDown, ArrowDownUp, ArrowUp, Paperclip } from "lucide-react";
import { dateLabel, poCreationDate } from "@/domain/date-filter";
import { money } from "@/domain/finance";
import { periodEstimateLabel, type PeriodEntry } from "@/domain/period-entries";
import { poMonthCoverage, type PoMonthCoverage } from "@/domain/po-months";
import { poResourceDetails, type PoResourceDetail } from "@/domain/po-resources";
import type { InrEntry, PurchaseOrder } from "@/server/types";
import { registerMoney } from "./InrRegisterSummary";
import MonthsCovered from "./MonthsCovered";
import PoResourcesButton from "./PoResourcesButton";
import { RecordLink } from "./RecordLink";
import { RemarkDisclosure, type RemarkGroup } from "./RemarkDisclosure";
import { collect, monthLabel } from "./shared";

const registerColumns = {
  resource: "Resource",
  number: "PO Number",
  company: "Company",
  project: "Project",
  location: "Location",
  period: "PO Period",
  rate: "Rate (INR/day)",
  authorised: "Authorised Days",
  worked: "Worked Days",
  billed: "Billed Days",
  gap: "Unbilled",
  expenses: "Expenses (INR)",
  bonus: "One-time Bonus (INR)",
  bgv: "BGV Amount (INR)",
  revenue: "Revenue (INR)",
  cost: "Cost (INR)",
  remark: "Remark",
} as const;
export const sortColumns = {
  ...registerColumns,
  coverage: "Months Covered",
  createdAt: "PO creation date",
  tax: "Tax (INR)",
  profit: "Profit (INR)",
  unbilled: "Unbilled Loss (INR)",
} as const;
export type SortKey = keyof typeof sortColumns;
export type Sort = { key: SortKey; direction: "ascending" | "descending" };
export type OrderTableView = "grouped" | "classic";

export const groupedSections = [
  { label: "PO Details", span: 6, tone: "details" },
  { label: "Billing", span: 5, tone: "time" },
  { label: "Financials", span: 5, tone: "financial" },
  { label: "Notes", span: 1, tone: "notes" },
] as const;
export type TableSection = { label: string; span: number; tone: (typeof groupedSections)[number]["tone"] };

export type OrderRow = {
  order: PurchaseOrder;
  coverage: PoMonthCoverage;
  number: string;
  company: string;
  project: string;
  location: string;
  companyStyle: CSSProperties;
  attachmentCount: number;
  resource: string;
  resourceId?: string;
  rate?: number;
  entries: PeriodEntry<InrEntry>[];
  resources?: PoResourceDetail[];
  rateVaries?: boolean;
};

export const days = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const collator = new Intl.Collator("en-IN", { numeric: true, sensitivity: "base" });
export { dateLabel };
export { RecordLink } from "./RecordLink";

/** Collapse only the register. Resource ledgers and the editable PO detail keep their own rows. */
export function groupRegisterRows(rows: OrderRow[]): OrderRow[] {
  const byOrder = new Map<string, OrderRow[]>();
  for (const row of rows) {
    const group = byOrder.get(row.order.id);
    if (group) group.push(row);
    else byOrder.set(row.order.id, [row]);
  }
  return Array.from(byOrder.values(), group => {
    const first = group[0];
    const entries = group.flatMap(row => row.entries);
    const names = new Map<string, string>();
    for (const row of group) if (row.resourceId) names.set(row.resourceId, row.resource);
    const resources = poResourceDetails(first.order, entries, names, [...names.keys()]);
    const rates = new Set(resources.map(person => person.rate));
    const rateVaries = rates.size > 1 || resources.some(person => person.rateVaries);
    return {
      ...first, entries, resources, rateVaries,
      rate: rateVaries ? undefined : resources[0]?.rate,
      resource: resources.map(person => person.name).join(", "),
      resourceId: resources.length === 1 ? resources[0].id : undefined,
    };
  });
}

function PurchaseOrderNumber({ order, number, openOrder }: {
  order: PurchaseOrder;
  number: string;
  openOrder?: (id: string) => void;
}) {
  const date = poCreationDate(order.createdAt);
  return <>
    {openOrder ? <RecordLink view="orders" id={order.id} open={openOrder}>{number}</RecordLink> : number}
    <span className="inr-po-created">Created {date ? <time dateTime={date}>{dateLabel(date)}</time> : "—"}</span>
  </>;
}

function Amount({ value, tone }: { value: number; tone?: "revenue" | "cost" | "expense" }) {
  const color = value < 0 ? "inr-negative"
    : value === 0 ? "inr-zero"
    : tone ? "inr-value-" + tone : undefined;
  return <span className={color}>{money(value)}</span>;
}

function ResourceCell({ row, openResource }: { row: OrderRow; openResource: (id: string) => void }) {
  if (row.resources?.length) {
    return <PoResourcesButton resources={row.resources} poNumber={row.number} openResource={openResource} />;
  }
  return row.resourceId && row.resource
    ? <RecordLink id={row.resourceId} view="resources" open={openResource}>{row.resource}</RecordLink>
    : "—";
}

function OrderNotesCell({ row, remarkGroups, openOrder, classic = false }: {
  row: OrderRow;
  remarkGroups: RemarkGroup[];
  openOrder?: (id: string) => void;
  classic?: boolean;
}) {
  const { number, order, attachmentCount } = row;
  const attachments = `${attachmentCount} ${attachmentCount === 1 ? "attachment" : "attachments"}`;
  return <td className={classic ? "inr-classic-remark" : "inr-remark"}>
    <div className="inr-note-actions">
      {remarkGroups.length > 0 && <RemarkDisclosure groups={remarkGroups} number={number} />}
      {openOrder && attachmentCount > 0 && (
        <RecordLink id={order.id} view="orders" open={openOrder}
          className={classic ? "inr-classic-attachments" : "inr-attachments-link"} label={`${attachments} for ${number}`}>
          <Paperclip size={14} aria-hidden="true" /> {attachments}
        </RecordLink>
      )}
    </div>
  </td>;
}

export function SortHeader({ field, sort, onSort, className = "", children }: {
  field: SortKey;
  sort: Sort;
  onSort: (field: SortKey) => void;
  className?: string;
  children?: ReactNode;
}) {
  const direction = sort.key === field ? sort.direction : undefined;
  const Icon = direction === "ascending" ? ArrowUp
    : direction === "descending" ? ArrowDown : ArrowDownUp;
  const inline = field === "resource" || field === "number" || field === "company" || field === "project";
  return (
    <th scope="col" aria-sort={direction} className={className}>
      <button className={inline ? "inr-sort-header inr-sort-inline" : "inr-sort-header"}
        type="button" onClick={() => onSort(field)}>
        {children ?? sortColumns[field]} <Icon size={12} aria-hidden="true" />
      </button>
    </th>
  );
}

type SortValue = string | number | undefined;
export function compareSortValues(a: SortValue, b: SortValue, direction: Sort["direction"]) {
  const aMissing = a == null || a === "";
  const bMissing = b == null || b === "";
  if (aMissing !== bMissing) return aMissing ? 1 : -1;
  const primary = typeof a === "number" && typeof b === "number"
    ? a - b : collator.compare(String(a ?? ""), String(b ?? ""));
  return direction === "ascending" ? primary : -primary;
}

function sortRows(rows: OrderRow[], sort: Sort, view: OrderTableView = "grouped") {
  const monthly = view === "classic";
  const visibleRows = monthly ? rows.flatMap((row) => !row.resources && row.entries.length
    ? row.entries.map((entry) => ({ ...row, entries: [entry], rate: entry.rate }))
    : [row]) : rows;
  return visibleRows.map((row) => {
    const entry = row.entries[0];
    const totals = entry ? collect(row.entries) : undefined;
    const singlePeriod = row.coverage.periods.length === 1 ? row.coverage.periods[0] : undefined;
    const start = row.order.poStartDate ?? (row.resources ? singlePeriod?.start : entry?.poStartDate);
    const end = row.order.poEndDate ?? (row.resources ? singlePeriod?.end : entry?.poEndDate);
    const months = [...new Set(row.entries.map(entry => entry.month))].sort();
    const multipleMonths = months.length > 1 ? poMonthCoverage({}, months.map(month => ({ month }))) : undefined;
    const monthCaption = multipleMonths?.label ?? months[0] ?? row.coverage.label;
    const shared = row.resources && row.resources.length > 1 ? row.resources : undefined;
    const authorised = shared && shared.every(person => person.authorisedDays !== undefined)
      ? shared.reduce((sum, person) => sum + Math.round((person.authorisedDays ?? 0) * 100), 0) / 100
      : row.resourceId ? row.order.authorisedDaysByResource[row.resourceId] : undefined;
    const remarkGroups = (row.resources ?? [{
      id: row.resourceId ?? row.order.id, name: row.resource || "Unknown resource",
      remarks: [...new Set(row.entries.map(entry => entry.remark.trim()).filter(Boolean))],
    }]).filter(person => person.remarks.length);
    const remarks = remarkGroups.flatMap(person => shared
      ? person.remarks.map(remark => person.name + " · " + remark)
      : person.remarks);
    const values: Partial<Record<SortKey, SortValue>> = {
      resource: row.resource, number: row.number, company: row.company, project: row.project, location: row.location,
      createdAt: row.order.createdAt ? Date.parse(row.order.createdAt) : undefined,
      period: monthly ? (sort.direction === "descending" ? months.at(-1) : months[0]) ?? row.coverage.first
        : start ? start + "/" + (end ?? "") : row.coverage.first || entry?.month,
      rate: row.rate, authorised, worked: totals?.worked, billed: totals?.billed, gap: totals?.gap,
      expenses: totals?.expenses, bonus: totals?.bonus, bgv: totals?.bgv, revenue: totals?.revenue, cost: totals?.cost,
      remark: remarks.join(" "),
    };
    const estimated = periodEstimateLabel(row.entries);
    return { row, values, value: values[sort.key], entry, totals, start, end, authorised, remarkGroups, estimated, monthCaption,
      monthExport: multipleMonths?.exportLabel ?? monthCaption };
  }).sort((a, b) => {
    return compareSortValues(a.value, b.value, sort.direction) ||
      (sort.key === "createdAt" ? collator.compare(a.row.number, b.row.number) : 0) ||
      collator.compare(a.row.company, b.row.company) ||
      collator.compare(a.row.resource, b.row.resource) ||
      collator.compare(a.row.number, b.row.number);
  });
}

const classicAmountColumns = ["revenue", "cost", "expenses", "bonus", "bgv"] as const;
const classicColumns = [
  "resource", "number", "company", "period", "rate", "worked", "billed", "gap",
  ...classicAmountColumns, "remark",
] as const;
const groupedColumns = Object.keys(registerColumns) as (keyof typeof registerColumns)[];

export function orderTableColumns(view: OrderTableView): readonly SortKey[] {
  const columns = view === "classic" ? classicColumns : groupedColumns;
  return columns.flatMap<SortKey>((key) => key === "number" ? [key, "createdAt"] : [key]);
}

type RegisterColumnKey = SortKey | "resourceCount" | "attachments";
const excelCellTextLimit = 32_767;

export type RegisterExportData = {
  columns: readonly { key: RegisterColumnKey | "startDate" | "endDate" | "basis"; label: string }[];
  records: { hasUnbilled: boolean; total?: boolean; estimated?: string; cells: (string | number | null)[] }[];
};

export function inrRegisterExportData(rows: OrderRow[], sort: Sort, view: OrderTableView, highlightUnbilled: boolean) {
  const classic = view === "classic";
  const expandColumn = (key: SortKey): { key: RegisterColumnKey; label: string }[] => {
    const column = { key, label: classic && key === "period" ? "Month" : sortColumns[key] };
    if (key === "resource") return [column, { key: "resourceCount", label: "Resource count" }];
    if (key === "number") return [column, { key: "createdAt", label: sortColumns.createdAt }];
    if (key === "remark") return [column, { key: "attachments", label: "Attachments" }];
    return [column];
  };
  const columns = (classic ? classicColumns : groupedColumns).flatMap(expandColumn);
  let firstColumn = 0;
  const sections = classic ? [] : groupedSections.map(section => {
    const sectionColumns = groupedColumns.slice(firstColumn, firstColumn + section.span);
    firstColumn += section.span;
    return { ...section, span: sectionColumns.flatMap(expandColumn).length };
  });
  const sorted = sortRows(rows, sort, view);
  const data: RegisterExportData = {
    columns,
    records: sorted.map(({ row, values, start, end, entry, remarkGroups, totals, estimated, monthExport }) => ({
      estimated: entry ? estimated : undefined,
      hasUnbilled: highlightUnbilled && (totals?.gap ?? 0) > 0,
      cells: columns.map(({ key }) => {
        if (key === "resourceCount") return row.resources?.length ?? (row.resourceId ? 1 : 0);
        if (key === "resource" && row.resource.length > excelCellTextLimit) {
          return `${row.resources?.length ?? 0} resources (see Resource entries)`;
        }
        if (key === "attachments") return row.attachmentCount;
        if (key === "createdAt") return poCreationDate(row.order.createdAt) ?? null;
        if (key === "remark") {
          const text = remarkGroups.map(group => {
            const notes = group.remarks.join("\n");
            return (row.resources?.length ?? 0) > 1 ? group.name + "\n" + notes : notes;
          }).join("\n\n");
          return text.length > excelCellTextLimit ? "See Resource entries for all remarks." : text || null;
        }
        if (key === "rate" && row.rateVaries) return "Varies";
        if (key === "period") {
          if (classic) return monthExport || null;
          return start && end ? dateLabel(start) + " to " + dateLabel(end) : row.coverage.exportLabel || null;
        }
        return values[key] ?? null;
      }),
    })),
  };
  return { data, orders: sorted.map(item => item.row), sections };
}

export function InrClassicOrderTable({ rows, sort, onSort, openOrder, openResource, highlightUnbilled, pageResetKey }: {
  pageResetKey?: string;
  rows: OrderRow[];
  sort: Sort;
  onSort: (key: SortKey) => void;
  openOrder: (id: string) => void;
  openResource: (id: string) => void;
  highlightUnbilled: boolean;
}) {
  const sorted = useMemo(() => sortRows(rows, sort, "classic"), [rows, sort]);
  const page = usePagedRows(sorted.length, pageResetKey);
  return (
    <><div key={page.index} ref={page.scrollRef} className="wp-table-scroll inr-ledger inr-classic-ledger" tabIndex={0} role="region" aria-label="Purchase order table">
      <table className="inr-classic-table" aria-label="INR purchase orders">
        <thead>
          <tr>
            {classicColumns.map((field) => (
              <SortHeader key={field} field={field} sort={sort} onSort={onSort}
                className={field === "remark" ? "inr-classic-remark" : undefined}>
                {field === "period" ? "Month" : sortColumns[field]}
              </SortHeader>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.slice(page.start, page.end).map(({ row, entry, totals: amounts, remarkGroups, estimated, monthCaption }) => {
            const { order, number, company, companyStyle, rate } = row;
            const companyName = company.toLowerCase();
            return (
              <tr key={row.resources ? order.id : entry?.id ?? order.id + "/" + row.resourceId}
                className={highlightUnbilled && amounts && amounts.gap > 0 ? "inr-classic-gap" : undefined}>
                <th scope="row">
                  <ResourceCell row={row} openResource={openResource} />
                </th>
                <td><PurchaseOrderNumber order={order} number={number} openOrder={openOrder} />
                  {estimated && <small className="inr-estimate-label">{estimated}</small>}
                </td>
                <td>
                  {company ? <span className="inr-classic-company" data-company={companyName} style={companyStyle}>{company}</span> : "—"}
                </td>
                <td>
                  {entry || row.coverage.count > 0 ? (
                    <MonthsCovered coverage={row.coverage} subject={number}>
                      {entry && monthCaption === entry.month ? <time dateTime={entry.month}>{monthCaption}</time> : monthCaption}
                    </MonthsCovered>
                  ) : "—"}
                </td>
                <td className="inr-classic-amount">{row.rateVaries ? "Varies" : rate === undefined ? "—" : registerMoney(rate)}</td>
                <td className="inr-classic-amount">{amounts ? days.format(amounts.worked) : "—"}</td>
                <td className="inr-classic-amount">{amounts ? days.format(amounts.billed) : "—"}</td>
                <td className="inr-classic-amount">
                  {amounts && amounts.gap > 0 ? <span className="inr-classic-tag">{days.format(amounts.gap)}</span>
                    : amounts ? days.format(amounts.gap) : "—"}
                </td>
                {classicAmountColumns.map((key) => (
                  <td className="inr-classic-amount" key={key}>{amounts ? registerMoney(amounts[key]) : "—"}</td>
                ))}
                <OrderNotesCell row={row} remarkGroups={remarkGroups} openOrder={openOrder} classic />
              </tr>
            );
          })}
        </tbody>
      </table>
    </div><TablePager page={page} label="Purchase orders" /></>
  );
}

export default function InrOrderTable({
  pageResetKey,
  rows,
  sort,
  onSort,
  openOrder,
  openResource,
  highlightUnbilled,
}: {
  pageResetKey?: string;
  rows: OrderRow[];
  sort: Sort;
  onSort: (key: SortKey) => void;
  openOrder?: (id: string) => void;
  openResource: (id: string) => void;
  highlightUnbilled: boolean;
}) {
  const sorted = useMemo(() => sortRows(rows, sort), [rows, sort]);
  const page = usePagedRows(sorted.length, pageResetKey);
  return (
      <><div key={page.index} ref={page.scrollRef} className="wp-table-scroll inr-ledger" tabIndex={0} role="region" aria-label="Purchase order table">
        <table className="wp-table inr-register-table inr-order-table" aria-label="INR purchase orders">
          <colgroup>
            <col className="inr-col-resource" /><col className="inr-col-po" />
            <col className="inr-col-company" /><col className="inr-col-project" /><col className="inr-col-location" /><col className="inr-col-period" />
          </colgroup>
          <colgroup>
            <col className="inr-col-rate" /><col className="inr-col-authorised" /><col className="inr-col-worked" />
            <col className="inr-col-billed" /><col className="inr-col-unbilled" />
          </colgroup>
          <colgroup>
            <col className="inr-col-charge" /><col className="inr-col-bonus" /><col className="inr-col-charge" />
            <col className="inr-col-revenue" /><col className="inr-col-cost" />
          </colgroup>
          <colgroup>
            <col className="inr-col-remark" />
          </colgroup>
          <thead>
            <tr className="inr-table-groups">
              {groupedSections.map(({label, span, tone}) => (
                <th key={label} scope="colgroup" colSpan={span} className={"inr-heading-" + tone}>{label}</th>
              ))}
            </tr>
            <tr>
              <SortHeader field="resource" sort={sort} onSort={onSort} />
              <SortHeader field="number" sort={sort} onSort={onSort} className="inr-single-line-heading" />
              <SortHeader field="company" sort={sort} onSort={onSort} className="inr-single-line-heading" />
              <SortHeader field="project" sort={sort} onSort={onSort} />
              <SortHeader field="location" sort={sort} onSort={onSort} />
              <SortHeader field="period" sort={sort} onSort={onSort} />
              <SortHeader field="rate" sort={sort} onSort={onSort} className="inr-heading-time inr-rate-heading">
                Rate<br /><span>(INR/day)</span>
              </SortHeader>
              <SortHeader field="authorised" sort={sort} onSort={onSort} className="inr-heading-time" />
              <SortHeader field="worked" sort={sort} onSort={onSort} className="inr-heading-time" />
              <SortHeader field="billed" sort={sort} onSort={onSort} className="inr-heading-time" />
              <SortHeader field="gap" sort={sort} onSort={onSort} className="inr-heading-time inr-single-line-heading" />
              <SortHeader field="expenses" sort={sort} onSort={onSort} className="inr-heading-financial" />
              <SortHeader field="bonus" sort={sort} onSort={onSort} className="inr-heading-financial" />
              <SortHeader field="bgv" sort={sort} onSort={onSort} className="inr-heading-financial" />
              <SortHeader field="revenue" sort={sort} onSort={onSort} className="inr-heading-financial" />
              <SortHeader field="cost" sort={sort} onSort={onSort} className="inr-heading-financial" />
              <SortHeader field="remark" sort={sort} onSort={onSort} className="inr-heading-notes" />
            </tr>
          </thead>
          <tbody>
            {sorted.slice(page.start, page.end).map(({ row, entry, totals, start, end, remarkGroups, authorised, estimated }) => {
              const { order, number, company, project, location, companyStyle, resourceId, rate } = row;
              return (
                <tr key={row.resources ? order.id : order.poStartDate || !entry ? order.id + "/" + (resourceId ?? "") : entry.id}
                  className={highlightUnbilled && totals && totals.gap > 0 ? "inr-gap-row" : undefined}>
                  <th scope="row">
                    <ResourceCell row={row} openResource={openResource} />
                  </th>
                  <td className="inr-po-number">
                    <PurchaseOrderNumber order={order} number={number} openOrder={openOrder} />
                    {estimated && <small className="inr-estimate-label">{estimated}</small>}
                  </td>
                  <td>
                    {company
                      ? <span className="inr-company-label" style={companyStyle}>{company}</span>
                      : "—"}
                  </td>
                  <td className="inr-project-name">{project || "—"}</td>
                  <td>{location || <span className="inr-zero">—</span>}</td>
                  <td>
                    <MonthsCovered coverage={row.coverage} subject={number}>
                      {start && end ? (
                        <span className="inr-period">
                          <time dateTime={start}>{dateLabel(start)}</time>
                          <span>
                            <span className="inr-period-to">to </span>
                            <time dateTime={end}>{dateLabel(end)}</time>
                          </span>
                        </span>
                      ) : !row.resources && entry ? monthLabel(entry.month) : undefined}
                    </MonthsCovered>
                  </td>
                      <td className="inr-numeric">{row.rateVaries ? "Varies" : rate === undefined ? "—" : <Amount value={rate} />}</td>
                      <td className="inr-numeric">{authorised === undefined ? "—" : days.format(authorised)}</td>
                      <td className="inr-numeric">{totals ? days.format(totals.worked) : "—"}</td>
                      <td className="inr-numeric">{totals ? days.format(totals.billed) : "—"}</td>
                      <td className="inr-numeric">
                        {totals && totals.gap > 0 ? <span className="inr-unbilled-badge">{days.format(totals.gap)}</span>
                          : <span className="inr-zero">{totals ? days.format(totals.gap) : "—"}</span>}
                      </td>
                      <td className="inr-numeric">{totals ? <Amount value={totals.expenses} tone="expense" /> : "—"}</td>
                      <td className="inr-numeric">{totals ? <Amount value={totals.bonus} tone="expense" /> : "—"}</td>
                      <td className="inr-numeric">{totals ? <Amount value={totals.bgv} tone="expense" /> : "—"}</td>
                      <td className="inr-numeric">{totals ? <Amount value={totals.revenue} tone="revenue" /> : "—"}</td>
                      <td className="inr-numeric">
                        {totals ? <Amount value={totals.cost} tone="cost" /> : "—"}
                      </td>
                      <OrderNotesCell row={row} remarkGroups={remarkGroups} openOrder={openOrder} />
                </tr>
              );
            })}
          </tbody>
        </table>
      </div><TablePager page={page} label="Purchase orders" /></>
  );
}
