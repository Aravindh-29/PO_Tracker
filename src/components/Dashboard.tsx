"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Wallet,
  ArrowDownToLine,
  ArrowUpRight,
  Building2,
  CalendarDays,
  ChevronRight,
  CircleDollarSign,
  CircleAlert,
  FileText,
  Plus,
  TrendingUp,
  UsersRound,
} from "lucide-react";
import type { Workspace } from "@/server/types";
import { compareDates, dateRange } from "@/domain/date-filter";
import { buildDashboardModel, restoreDashboardYear, type DashboardEntity, type DashboardRow } from "@/domain/dashboard";
import { money } from "@/domain/finance";
import { poCoverageByOrder, type PoMonthCoverage } from "@/domain/po-months";
import MonthsCovered, { BillingMonthButton } from "./work/MonthsCovered";
import DashboardFilters, {
  dashboardResources,
  type Filters,
  initialFilters,
} from "./DashboardFilters";
import {
  FinancialTrend, BillingCoverage, ProfitComparison, CostBreakdown, monthNames,
} from "./DashboardCharts";
import { csvFile, HighlightRows } from "./work/shared";
import { TablePager, usePagedRows } from "./work/TablePager";
import "./dashboard.css";

type Props = {
  data: Workspace;
  target?: string;
  navigate: (page: string, target?: string) => void;
};
const number = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format;
const fullMonth = (m: string) =>
  monthNames[Number(m.slice(5, 7)) - 1] + " " + m.slice(0, 4);

function exportRows(rows: DashboardRow[], data: Workspace, coverageById: Map<string, PoMonthCoverage>) {
  const header = [
    "Company",
    "Project",
    "Resource",
    "Purchase order",
    "Billing month",
    "Performance month",
    "Period start",
    "Period end",
    "Allocation",
    "Months Covered",
    "Worked days",
    "Billed days",
    "Unbilled days",
    "Revenue (INR)",
    "Resource cost (INR)",
    "Expenses, bonus and BGV (INR)",
    "Tax (INR)",
    "Total deductions (INR)",
    "Unbilled value (INR)",
    "Net profit (INR)",
  ];
  const companies = new Map(data.companies.map((c) => [c.id, c.name]));
  const projects = new Map(data.projects.map((p) => [p.id, p.name]));
  const resources = new Map(data.resources.map((r) => [r.id, r.name]));
  const orders = new Map(data.orders.map((o) => [o.id, o]));
  const content = rows.map((e) => {
    const order = orders.get(e.orderId);
    return [
      companies.get(e.companyId) ?? "",
      projects.get(order?.projectId ?? "") ?? "",
      resources.get(e.resourceId) ?? "",
      order?.number ?? "",
      e.billingMonth, e.month, e.start, e.end, e.estimated ? "Estimated by calendar days" : "Recorded",
      coverageById.get(e.orderId)?.exportLabel ?? "",
      e.worked, e.billed, e.gap, e.revenue, e.cost, e.extras, e.tax, e.deductions, e.unbilled, e.profit,
    ];
  });
  csvFile("billing-overview.csv", [header, ...content]);
}

function PerformanceTable({
  rows,
  grouping,
  selection,
  coverageById,
  open,
  highlightUnbilled,
  onHighlight,
}: {
  rows: DashboardEntity[];
  grouping: "Company" | "Resource" | "Purchase order";
  selection: string;
  coverageById: Map<string, PoMonthCoverage>;
  open: (id: string) => void;
  highlightUnbilled: boolean;
  onHighlight: (checked: boolean) => void;
}) {
  const page = usePagedRows(rows.length, selection);
  return (
    <section className="db-card db-performance">
      <header className="db-card-title">
        <div>
          <h2 id="db-performance-title">
            {grouping === "Purchase order"
              ? "Purchase orders"
              : grouping + " performance"}
          </h2>
          <p>
            {rows.length}{" "}
            {grouping === "Company"
              ? rows.length === 1
                ? "company"
                : "companies"
              : grouping === "Resource"
                ? rows.length === 1
                  ? "resource"
                  : "resources"
                : rows.length === 1
                  ? "order"
                  : "orders"}
          </p>
        </div>
        <HighlightRows checked={highlightUnbilled} onChange={onHighlight} />
      </header>
      <div className="db-table-wrap" key={grouping + page.index} ref={page.scrollRef} role="region" aria-labelledby="db-performance-title" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>{grouping}</th>
              {grouping === "Purchase order" && <th>Months Covered</th>}
              <th>Worked / billed</th>
              <th>Revenue</th>
              <th>Net profit</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(page.start, page.end).map((r, i) => {
              const coverage = grouping === "Purchase order" ? coverageById.get(r.id) : undefined;
              return (
                <tr key={r.id} className={highlightUnbilled && r.gap > 0 ? "wp-gaprow" : undefined}>
                  <td>
                    <button
                      className="db-entity"
                      type="button"
                      onClick={() => open(r.id)}
                    >
                      <i data-index={i % 3}>
                        {grouping === "Company" ? (
                          <Building2 size={15} />
                        ) : grouping === "Purchase order" ? (
                          <FileText size={15} />
                        ) : (
                          r.name
                            .split(" ")
                            .map((w) => w[0])
                            .slice(0, 2)
                            .join("")
                        )}
                      </i>
                      {r.name}
                      <ChevronRight size={13} />
                    </button>
                  </td>
                  {grouping === "Purchase order" && <td>{coverage ? <MonthsCovered coverage={coverage} subject={r.name} /> : "—"}</td>}
                  <td>
                    {number(r.worked)} / {number(r.billed)}
                  </td>
                  <td>{money(r.revenue)}</td>
                  <td className={r.profit < 0 ? "db-negative" : "db-positive"}>
                    {money(r.profit)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <TablePager page={page} label={grouping + " performance"} />
    </section>
  );
}

export default function Dashboard({ data: workspace, navigate, target }: Props) {
  const data = useMemo(() => ({
    ...workspace,
    entries: [...workspace.entries, ...workspace.inrEntries],
    orders: [...workspace.orders, ...workspace.inrOrders],
  }), [workspace]);
  const coverageById = useMemo(() => poCoverageByOrder(data.orders, data.entries), [data]);
  const openOrder = (id: string) => navigate("orders", id);
  const [filters, setFilters] = useState(() => initialFilters(data, target));
  const [highlightUnbilled, setHighlightUnbilled] = useState(false);
  const [lastTarget, setLastTarget] = useState(target);
  if (lastTarget !== target) {
    setLastTarget(target);
    setFilters(initialFilters(data, target));
  }
  const didRestore = useRef(false);
  const storageKey = "infocus-po.filters." + data.actor.id;
  useEffect(() => {
    if (didRestore.current || target) return;
    didRestore.current = true;
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (!raw) return;
      const saved = JSON.parse(raw) as Omit<Filters, "scope"> & {
        scope: Filters["scope"] | "Selected users"; year?: string; months?: string[];
      };
      if (
        !["Global", "Company", "User", "Selected users"].includes(
          saved.scope,
        ) ||
        !Array.isArray(saved.users)
      )
        return;
      if (saved.company && !data.companies.some((c) => c.id === saved.company))
        return;
      const project = data.projects.find((p) => p.id === saved.project && (!saved.company || p.companyId === saved.company));
      const eligible = dashboardResources(data, saved.company, project?.id);
      const eligibleIds = new Set(eligible.map((r) => r.id));
      const scope = saved.scope === "Selected users" ? (saved.company ? "Company" : "Global") : saved.scope;
      const users = scope === "User" ? saved.users.filter((id) => eligibleIds.has(id)).slice(0, 1) : [];
      const defaults = initialFilters(data);
      const storedDate = saved.date ?? { ...defaults.date, year: saved.year, months: saved.months,
        mode: saved.months?.length ? "month" : "year" };
      const date = typeof storedDate.year === "string" && /^\d{4}$/.test(storedDate.year) && Array.isArray(storedDate.months) &&
        ["all", "year", "month", "custom", "this-year", "last-month"].includes(storedDate.mode)
        ? { ...storedDate, year: storedDate.year, months: storedDate.months.filter((month) => /^(0[1-9]|1[0-2])$/.test(month)) }
        : defaults.date;
      const dateSort = saved.dateSort === "oldest" || saved.dateSort === "newest" ? saved.dateSort : "";
      const restored = restoreDashboardYear(data, { scope, company: saved.company, project: project?.id ?? "", users, date, dateSort });
      setFilters(restored);
      if (scope !== saved.scope || users.length !== saved.users.length || restored.date.year !== date.year) {
        sessionStorage.setItem(storageKey, JSON.stringify(restored));
      }
    } catch {
      /* The dashboard remains usable with browser storage disabled. */
    }
  }, [data, storageKey, target]);
  function changeFilters(next: Filters) {
    setFilters(next);
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      /* In-memory filters still work. */
    }
  }
  const range = dateRange(filters.date);
  const { rows, totals, estimated, series, people, companies, projects, orders, gaps, availableMonths } = useMemo(
    () => buildDashboardModel(data, filters), [data, filters],
  );
  const latestYear = availableMonths.at(-1)?.slice(0, 4);
  const names = useMemo(() => ({
    resources: new Map(data.resources.map((resource) => [resource.id, resource.name])),
    orders: new Map(data.orders.map((order) => [order.id, order.number])),
  }), [data]);
  const selectedProject = data.projects.find((project) => project.id === filters.project);
  const user = data.resources.find((r) => r.id === filters.users[0]);
  const company = data.companies.find((c) => c.id === filters.company);
  const headline = filters.scope === "User" ? (user ? `${user.name} overview` : "Resource overview")
    : selectedProject ? `${selectedProject.name} overview`
    : company ? `${company.name} overview` : "Portfolio overview";
  const { mode, months, year } = filters.date;
  const label = mode === "month" && months.length
    ? months
        .slice()
        .sort()
        .map((m) => monthNames[Number(m) - 1].slice(0, 3))
        .join(", ") +
      " " +
      year
    : mode === "all" ? "All dates"
      : mode === "last-month" && range ? fullMonth(range.start)
        : mode === "custom" ? range ? `${range.start} to ${range.end}` : "Custom range"
          : "Calendar year " + (range?.start.slice(0, 4) ?? year);
  const drillCompany = (id: string) =>
    changeFilters({ ...filters, scope: "Company", company: id, project: "", users: [] });
  const drillUser = (id: string) =>
    changeFilters({
      ...filters,
      scope: "User",
      users: [id],
      company: filters.company,
    });
  const group = filters.scope === "Global" ? "Company" : filters.scope === "User" ? "Purchase order" : "Resource";
  const comparison = group === "Company" ? companies : group === "Resource" ? people : orders;
  const openEntity = group === "Company" ? drillCompany : group === "Resource" ? drillUser : openOrder;
  const dateSort = filters.dateSort;
  const performance = useMemo(() => dateSort ? [...comparison].sort((a, b) => compareDates(a.date, b.date, dateSort)) : comparison,
    [comparison, dateSort]);
  const selection = JSON.stringify(filters);
  const gapPage = usePagedRows(gaps.length, selection);
  const showHistory = filters.scope === "User";
  const history = useMemo(() => {
    if (!showHistory) return [];
    return dateSort ? rows : [...rows].sort((a, b) => compareDates(a.end, b.end, "newest") || a.id.localeCompare(b.id));
  }, [rows, showHistory, dateSort]);
  const historyPage = usePagedRows(history.length, selection);
  const compareProjects = filters.scope === "Company" && !selectedProject && projects.some((p) => p.id);
  const stats = [
    { label: "Billed revenue", value: totals.revenue, note: `${number(totals.billed)} billed days`, tone: "revenue", icon: CircleDollarSign },
    { label: "Total deductions", value: totals.deductions, note: "Resource cost, expenses and tax", tone: "deductions", icon: Wallet },
    { label: "Net profit", value: totals.profit, note: totals.revenue ? `${number(100 * totals.profit / totals.revenue)}% of billed revenue` : "After costs and tax", tone: totals.profit < 0 ? "loss" : "profit", icon: TrendingUp },
    { label: "Unbilled value", value: totals.unbilled, note: `${number(totals.gap)} unbilled days`, tone: "unbilled", icon: CircleAlert },
  ];
  return (
    <div className="db-view">
      <header className="db-heading">
        <div>
          <div className="db-crumb">
            <CalendarDays size={13} />
            {label}
          </div>
          <h1>{headline}</h1>
          <p>
            {totals.count} billing {totals.count === 1 ? "entry" : "entries"}{" "}
            <span>·</span> {people.length}{" "}
            {people.length === 1 ? "resource" : "resources"} <span>·</span>{" "}
            {orders.length} purchase {orders.length === 1 ? "order" : "orders"}
            {estimated && <> <span>·</span> Includes estimates by covered days</>}
          </p>
        </div>
        <div className="db-actions">
          <button
            type="button"
            className="db-secondary"
            disabled={!rows.length}
            onClick={() => exportRows(rows, data, coverageById)}
          >
            <ArrowDownToLine size={15} />
            Export CSV
          </button>
          <button
            type="button"
            className="db-primary"
            onClick={() => navigate("orders", "new")}
          >
            <Plus size={16} />
            New purchase order
          </button>
        </div>
      </header>
      <DashboardFilters data={data} filters={filters} billingMonths={availableMonths} change={changeFilters} />
      {!rows.length && latestYear && (
        <div className="db-period-hint">
          <span>No billing entries for this period.</span>
          <button type="button" className="db-secondary" onClick={() =>
            changeFilters({ ...filters, date: { ...filters.date, mode: "year", year: latestYear, months: [] } })
          }>Show {latestYear} records</button>
        </div>
      )}
      <div className="db-stats">
        {stats.map(({ icon: Icon, ...stat }) => (
          <article className={`db-stat db-stat--${stat.tone}`} key={stat.label}>
            <div className="db-stat-head"><span>{stat.label}</span><Icon size={18} aria-hidden="true" /></div>
            <strong>{money(stat.value)}</strong>
            <small>{stat.note}</small>
          </article>
        ))}
      </div>
      <div className="db-chart-row">
        <FinancialTrend points={series} />
        <BillingCoverage worked={totals.worked} billed={totals.billed} unbilled={totals.gap} unbilledValue={totals.unbilled} />
      </div>
      <div className="db-analysis-row">
        <ProfitComparison key={selection} items={compareProjects ? projects : comparison} group={compareProjects ? "project" : group.toLowerCase()}
          onSelect={compareProjects ? (id) => {
            if (id) changeFilters({ ...filters, project: id, users: [] });
          } : openEntity} />
        <CostBreakdown cost={totals.cost} tax={totals.tax} expenses={totals.expenses} bonus={totals.bonus} bgv={totals.bgv} />
      </div>
      <div className="db-detail-row">
        <PerformanceTable
          rows={performance}
          grouping={group}
          selection={selection}
          coverageById={coverageById}
          highlightUnbilled={highlightUnbilled}
          onHighlight={setHighlightUnbilled}
          open={openEntity}
        />
        <section className="db-card db-issues">
          <header className="db-card-title">
            <div>
              <h2 id="db-gaps-title">Billing gaps</h2>
              <p>{number(totals.gap)} days to review</p>
            </div>
            <span>{gaps.length}</span>
          </header>
          <div className="db-issues-list db-table-wrap" key={gapPage.index} ref={gapPage.scrollRef} role="region" aria-labelledby="db-gaps-title" tabIndex={0}>
            <table>
              <thead><tr>
                <th>Resource / PO</th>
                <th>Performance month</th>
                <th>Months Covered</th>
                <th>Unbilled</th>
              </tr></thead>
              <tbody>{gaps.slice(gapPage.start, gapPage.end).map((e) => {
                const coverage = coverageById.get(e.orderId);
                const poNumber = names.orders.get(e.orderId) ?? "";
                return <tr key={e.id + "/" + e.month}>
                  <td>
                    <strong>{names.resources.get(e.resourceId)}</strong>
                    <button type="button" className="db-files" onClick={() => openOrder(e.orderId)}>
                      {poNumber}<ArrowUpRight size={13} />
                    </button>
                  </td>
                  <td><BillingMonthButton month={e.month} coverage={coverage} />
                    {e.estimated && <small className="inr-estimate-label">Estimated</small>}</td>
                  <td>{coverage ? <MonthsCovered coverage={coverage} subject={poNumber} /> : "—"}</td>
                  <td className="db-gap-amount">
                    <strong>{money(e.unbilled)}</strong>
                    <small>{number(e.gap)} {e.gap === 1 ? "day" : "days"}</small>
                  </td>
                </tr>;
              })}</tbody>
            </table>
            {!gaps.length && (
              <p className="db-empty">No billing gaps in this selection.</p>
            )}
          </div>
          <TablePager page={gapPage} label="Billing gaps" />
        </section>
      </div>
      {showHistory ? (
        <section className="db-card db-user-history">
          <header className="db-card-title">
            <h2 id="db-history-title">Billing history &amp; PO files</h2>
            <UsersRound size={18} />
          </header>
          <div className="db-table-wrap" key={historyPage.index} ref={historyPage.scrollRef} role="region" aria-labelledby="db-history-title" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th>Performance month</th>
                  <th>Months Covered</th>
                  <th>Resource</th>
                  <th>Purchase order</th>
                  <th>Worked / billed</th>
                  <th>Documents</th>
                </tr>
              </thead>
              <tbody>
                {history.slice(historyPage.start, historyPage.end)
                  .map((e) => {
                    const coverage = coverageById.get(e.orderId);
                    const poNumber = names.orders.get(e.orderId) ?? "";
                    return (
                      <tr key={e.id + "/" + e.month} className={highlightUnbilled && e.gap > 0 ? "wp-gaprow" : undefined}>
                        <td><BillingMonthButton month={e.month} coverage={coverage} />
                          {e.estimated && <small className="inr-estimate-label">Estimated</small>}</td>
                        <td>{coverage ? <MonthsCovered coverage={coverage} subject={poNumber} /> : "—"}</td>
                        <td>
                          {
                            names.resources.get(e.resourceId)
                          }
                        </td>
                        <td>
                          {poNumber}
                        </td>
                        <td>
                          {number(e.worked)} / {number(e.billed)}
                        </td>
                        <td>
                          <button
                            className="db-files"
                            type="button"
                            onClick={() => openOrder(e.orderId)}
                          >
                            <FileText size={13} />
                            View files
                          </button>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
            {!rows.length && (
              <p className="db-empty">No billing entries in this period.</p>
            )}
          </div>
          <TablePager page={historyPage} label="Billing history" />
        </section>
      ) : null}
    </div>
  );
}
