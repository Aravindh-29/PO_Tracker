"use client";

import { useMemo, type CSSProperties } from "react";
import { ScrollRegion, TablePager, usePagedRows } from "./TablePager";
import { ChevronRight, FileText, Paperclip, Trash2 } from "lucide-react";
import type {
  Company,
  Entry,
  InrEntry,
  PurchaseOrder,
  Resource,
  Workspace,
} from "@/server/types";
import { money } from "@/domain/finance";
import type { PeriodEntry } from "@/domain/period-entries";
import { poCoverageByOrder } from "@/domain/po-months";
import { poResourceDetails } from "@/domain/po-resources";
import MonthsCovered from "./MonthsCovered";
import PoResourcesButton from "./PoResourcesButton";
import { compareDates, dateRange, matchesDate, monthRange, type DateFilterValue, type DateSort } from "@/domain/date-filter";
import { collect, Empty, initials, Profit } from "./shared";

export function directoryDates(entries: (Entry & Partial<Pick<InrEntry, "poStartDate" | "poEndDate">>)[], orders: PurchaseOrder[]) {
  return [
    ...entries.flatMap((entry) => [entry.month, entry.poStartDate, entry.poEndDate]),
    ...orders.flatMap((order) => [order.poStartDate, order.poEndDate]),
  ];
}

// Company IDs supply repeatable colours across pages, filters and additions.
const referenceHues: Record<string, number> = {
  oracle: 8,
  everpuredata: 174,
  deloitte: 82,
};

export function companyHues(companies: Company[]) {
  return new Map(
    companies.map((company) => {
      const preferred = referenceHues[company.name.trim().toLowerCase()];
      if (typeof preferred === "number")
        return [company.id, preferred] as const;
      const hash = [...company.id].reduce(
        (seed, c) => Math.imul(seed ^ c.charCodeAt(0), 16777619) >>> 0,
        2166136261,
      );
      // Keep new companies visually distinct from the three reference companies.
      const ranges = [
        [28, 63],
        [102, 152],
        [194, 347],
      ];
      let offset = (hash / 4294967296) * 238;
      for (const [start, end] of ranges) {
        if (offset < end - start) return [company.id, start + offset] as const;
        offset -= end - start;
      }
      return [company.id, 347] as const;
    }),
  );
}
export function hueStyle(hues: Map<string, number>, companyId: string) {
  return {
    "--company-hue": String(hues.get(companyId) ?? 269),
  } as CSSProperties;
}

export function resourceRows(data: Workspace, companyId?: string) {
  const entries = new Map<string, Entry[]>();
  const orders = new Map<string, PurchaseOrder[]>();
  for (const entry of [...data.entries, ...data.inrEntries]) {
    if (companyId && entry.companyId !== companyId) continue;
    if (!entries.has(entry.resourceId)) entries.set(entry.resourceId, []);
    entries.get(entry.resourceId)!.push(entry);
  }
  for (const order of [...data.orders, ...data.inrOrders]) {
    if (companyId && order.companyId !== companyId) continue;
    for (const resourceId of order.resourceIds) {
      if (!orders.has(resourceId)) orders.set(resourceId, []);
      orders.get(resourceId)!.push(order);
    }
  }
  return { entries, orders };
}
export function resourceCompanies(data: Workspace) {
  const ids = new Map<string, Set<string>>();
  const projects = new Map(data.projects.map((project) => [project.id, project.companyId]));
  function add(resource: string, company: string) {
    const current = ids.get(resource);
    if (current) current.add(company);
    else ids.set(resource, new Set([company]));
  }
  for (const line of data.resourceProjects) {
    const company = projects.get(line.projectId);
    if (company) add(line.resourceId, company);
  }
  for (const orders of [data.orders, data.inrOrders]) {
    for (const order of orders) for (const resource of order.resourceIds) add(resource, order.companyId);
  }
  return ids;
}
export function ResourceRows({
  data,
  resources,
  open,
  onDelete,
  resetKey,
  companyId,
}: {
  data: Workspace;
  resources: Resource[];
  open: (id: string) => void;
  onDelete?: (resource: Resource) => void;
  resetKey?: string;
  companyId?: string;
}) {
  const page = usePagedRows(resources.length, resetKey);
  const grouped = useMemo(() => resourceRows(data, companyId), [data, companyId]);
  const assignments = useMemo(() => resourceCompanies(data), [data]);
  if (!resources.length) return <Empty title="No matching resources" />;
  const hues = companyHues(data.companies);
  const nameMap = new Map(data.companies.map((c) => [c.id, c.name]));
  return (
    <><ScrollRegion className="dir-items" label="Resource directory" key={page.index} ref={page.scrollRef}>
      {resources.slice(page.start, page.end).map((r) => {
        const entries = grouped.entries.get(r.id) ?? [];
        const totals = collect(entries);
        const companyIds = companyId ? [companyId] : assignments.get(r.id) ?? [r.companyId];
        return (
          <div key={r.id} className="dir-resource-row">
            <button
              className="dir-person"
              style={hueStyle(hues, companyId || r.companyId)}
              onClick={() => open(r.id)}
              aria-label={"Open " + r.name + " resource profile"}
            >
              <span className="dir-namegroup">
                <span className="dir-avatar">{initials(r.name)}</span>
                <span>
                  <strong>{r.name}</strong>
                  <small>{[...companyIds].map((id) => id && nameMap.get(id)).filter(Boolean).join(" · ")}</small>
                </span>
              </span>
              <span className="dir-value">
                <small>Purchase orders</small>
                <b>{grouped.orders.get(r.id)?.length ?? 0}</b>
              </span>
              <span className="dir-value">
                <small>Billed revenue</small>
                <b>{money(totals.revenue)}</b>
              </span>
              <span className="dir-value">
                <small>Net profit</small>
                <b>
                  <Profit value={totals.profit} />
                </b>
              </span>
              <ChevronRight className="dir-arrow" size={17} />
            </button>
            {onDelete && !r.archivedAt && (
              <button type="button" className="wp-btn record-danger dir-resource-delete"
                aria-label={"Delete " + r.name + " resource"} title={"Delete " + r.name}
                onClick={() => onDelete(r)}>
                <Trash2 size={15} aria-hidden="true" /><span>Delete</span>
              </button>
            )}
          </div>
        );
      })}
    </ScrollRegion><TablePager page={page} label="Resources" /></>
  );
}
export function OrderRows({
  data,
  orders,
  entries,
  open,
  openResource,
  resetKey,
}: {
  data: Workspace;
  orders: PurchaseOrder[];
  entries: PeriodEntry[];
  open: (id: string) => void;
  openResource?: (id: string) => void;
  resetKey?: string;
}) {
  const page = usePagedRows(orders.length, resetKey);
  if (!orders.length) return <Empty title="No assigned purchase orders" />;
  const coverageById = poCoverageByOrder(orders, [...data.entries, ...data.inrEntries]);
  const entriesByOrder = new Map<string, PeriodEntry[]>();
  for (const entry of entries) {
    const group = entriesByOrder.get(entry.orderId);
    if (group) group.push(entry);
    else entriesByOrder.set(entry.orderId, [entry]);
  }
  const fileCounts = new Map<string, number>();
  for (const document of [...data.documents, ...data.inrDocuments]) {
    fileCounts.set(document.orderId, (fileCounts.get(document.orderId) ?? 0) + 1);
  }
  const projectNames = new Map(data.projects.map((project) => [project.id, project.name]));
  const names = new Map(data.resources.map((person) => [person.id, person.name]));
  return (
    <><ScrollRegion className="dir-items" label="Assigned purchase orders" key={page.index} ref={page.scrollRef}>
      {orders.slice(page.start, page.end).map((o) => {
        const rows = entriesByOrder.get(o.id) ?? [];
        const fileCount = fileCounts.get(o.id) ?? 0;
        const coverage = coverageById.get(o.id)!;
        // The company directory shows the whole PO. A resource profile shows only that person's billing.
        const people = openResource ? poResourceDetails(o, rows, names) : [];
        return (
          <div className="dir-orderrow" key={o.id}>
            <span className="dir-namegroup">
              <span className="wp-avatar light">
                <FileText size={18} />
              </span>
              <span>
                <button type="button" className="dir-order-open" onClick={() => open(o.id)} aria-label={"Open " + o.number}>
                  <strong>{o.number}</strong>
                </button>
                <small>
                  {o.projectId && projectNames.has(o.projectId) && projectNames.get(o.projectId) + " · "}
                  {people.length > 1 ? <PoResourcesButton poNumber={o.number} resources={people} openResource={openResource} />
                    : <>{o.resourceIds.length} assigned</>} · {rows.length} billing{" "}
                  {rows.length === 1 ? "entry" : "entries"}
                </small>
              </span>
            </span>
            <span className="dir-value">
              <small>Months Covered</small>
              <MonthsCovered coverage={coverage} subject={o.number} />
            </span>
            <span className="dir-value">
              <small>{rows.some((entry) => entry.periodEstimate) ? "Estimated billed revenue" : "Billed revenue"}</small>
              <b>{money(collect(rows).revenue)}</b>
            </span>
            <span className="dir-files">
              <Paperclip size={14} />
              {fileCount} {fileCount === 1 ? "file" : "files"}
            </span>
            <ChevronRight size={17} className="dir-arrow" />
          </div>
        );
      })}
    </ScrollRegion><TablePager page={page} label="Purchase orders" /></>
  );
}

export function datedOrders(orders: PurchaseOrder[], selectedEntries: PeriodEntry[], date: DateFilterValue, sort: DateSort | "") {
  const range = dateRange(date);
  if (range === undefined && !sort) return orders;
  const datesByOrder = new Map<string, string>();
  for (const entry of selectedEntries) {
    const entryDate = entry.periodEstimate?.[sort === "newest" ? "end" : "start"] ?? entry.month + "-01";
    const previous = datesByOrder.get(entry.orderId);
    if (!previous || (sort && compareDates(entryDate, previous, sort) < 0)) datesByOrder.set(entry.orderId, entryDate);
  }
  const ranges = date.mode === "month" && date.months.length > 1
    ? date.months.map((month) => monthRange(`${date.year}-${month}`)) : [range];
  const matched = orders.filter((order) => range === undefined || datesByOrder.has(order.id) ||
    ranges.some((selected) => matchesDate(selected, order.poStartDate, order.poEndDate ?? order.poStartDate)));
  if (!sort) return matched;
  const sortDate = (order: PurchaseOrder) => order.poStartDate ?? datesByOrder.get(order.id) ?? "";
  return matched.sort((a, b) => compareDates(sortDate(a), sortDate(b), sort) || a.number.localeCompare(b.number));
}
