"use client";

import { useMemo, useState } from "react";
import SelectMenu from "../SelectMenu";
import { FinancialTrend } from "../DashboardCharts";
import { buildDashboardModel, dashboardResources } from "@/domain/dashboard";
import {
  Building2,
  ChevronRight,
  CircleDollarSign,
  Pencil,
  Users,
} from "lucide-react";
import { money } from "../../domain/finance";
import { combinedPoCoverage, poCoverageByOrder, type PoMonthCoverage } from "@/domain/po-months";
import { poResourceDetails, type PoResourceDetail } from "@/domain/po-resources";
import { projectPeriodEntries, type PeriodEntry } from "@/domain/period-entries";
import MonthsCovered, { BillingMonthButton } from "./MonthsCovered";
import PoResourcesButton from "./PoResourcesButton";
import { adminDisplayName } from "@/domain/admin-display-name";
import { compareDates, initialDateFilter, type DateSort } from "@/domain/date-filter";
import DateFilter, { DateSortMenu } from "./DateFilter";
import ReportBillingCharts from "./ReportBillingCharts";
import SettingsUsers from "./SettingsUsers";
import { ScrollRegion, TablePager, usePagedRows } from "./TablePager";
import {
  collect,
  csvFile,
  Export,
  HighlightRows,
  Metric,
  monthLabel,
  Panel,
  type PageProps,
  Profit,
  Title,
} from "./shared";


export function Reports({ data, navigate }: PageProps) {
  const [by, setBy] = useState<"month" | "company" | "resource" | "order">(
    "month",
  );
  const [company, setCompany] = useState("");
  const [dateFilter, setDateFilter] = useState(initialDateFilter);
  const [dateSort, setDateSort] = useState<DateSort | "">("");
  const [person, setPerson] = useState("");
  const [highlightUnbilled, setHighlightUnbilled] = useState(false);
  const allData = useMemo(() => ({
    ...data, entries: [...data.entries, ...data.inrEntries], orders: [...data.orders, ...data.inrOrders],
  }), [data]);
  const { entries: allEntries, orders } = allData;
  const coverageById = useMemo(() => poCoverageByOrder(orders, allEntries), [orders, allEntries]);
  const report = useMemo(() => buildDashboardModel(allData, {
    scope: person ? "User" : "Global", users: person ? [person] : [], company,
    date: dateFilter, dateSort,
  }), [allData, person, company, dateFilter, dateSort]);
  const resourcesByOrder = useMemo(() => {
    const breakdowns = new Map<string, PoResourceDetail[]>();
    if (by !== "order") return breakdowns;
    const sources = allEntries.filter(entry => (!person || entry.resourceId === person) && (!company || entry.companyId === company));
    const entriesByOrder = new Map<string, PeriodEntry[]>();
    for (const entry of projectPeriodEntries(sources, orders, dateFilter)) {
      const group = entriesByOrder.get(entry.orderId);
      if (group) group.push(entry);
      else entriesByOrder.set(entry.orderId, [entry]);
    }
    const names = new Map(data.resources.map(resource => [resource.id, resource.name]));
    for (const order of orders) {
      const entries = entriesByOrder.get(order.id);
      if (entries) breakdowns.set(order.id, poResourceDetails(order, entries, names, person ? [person] : undefined));
    }
    return breakdowns;
  }, [by, allEntries, orders, dateFilter, company, person, data.resources]);
  const monthCoverage = useMemo(() => {
    const periods = new Map<string, Set<PoMonthCoverage>>();
    if (by === "month") {
      for (const row of report.rows) {
        const coverage = coverageById.get(row.orderId);
        if (!coverage) continue;
        if (!periods.has(row.month)) periods.set(row.month, new Set());
        periods.get(row.month)!.add(coverage);
      }
    }
    return new Map(Array.from(periods, ([month, items]) => [month, combinedPoCoverage([...items])]));
  }, [by, report.rows, coverageById]);
  const rows = useMemo(() => (by === "month"
    ? report.series.filter((point) => point.count).map((point) => ({
        ...point, key: point.month, label: monthLabel(point.month), date: point.month, coverage: monthCoverage.get(point.month),
      }))
    : (by === "order" ? report.orders : by === "company" ? report.companies : report.people).map((entity) => ({
        ...entity, key: entity.id, label: entity.name, coverage: by === "order" ? coverageById.get(entity.id) : undefined,
      }))).sort((a, b) =>
    dateSort ? compareDates(a.date, b.date, dateSort) || a.label.localeCompare(b.label)
      : by === "month"
      ? a.key.localeCompare(b.key)
      : a.label.localeCompare(b.label),
  ), [by, report, monthCoverage, coverageById, dateSort]);
  const selection = JSON.stringify([by, dateFilter, company, person, dateSort]);
  const breakdown = usePagedRows(rows.length, selection);
  const total = report.totals;
  const headings = [
    {
      month: "Month",
      resource: "Resource",
      order: "Purchase order",
      company: "Company",
    }[by],
    ...(by === "order" ? ["Resources", "Months Covered"] : []),
    "Worked",
    "Billed",
    "Unbilled days",
    "Revenue",
    "Unbilled revenue",
    "Cost",
    "Expenses",
    "Bonus",
    "BGV",
    "Tax",
    "Net profit",
  ];
  function cells(t: ReturnType<typeof collect>) {
    return [
      t.worked,
      t.billed,
      t.gap,
      t.revenue,
      t.unbilled,
      t.cost,
      t.expenses,
      t.bonus,
      t.bgv,
      t.tax,
      t.profit,
    ].map((v) => Math.round(v * 100) / 100);
  }
  return (
    <>
      <Title
        title="Financial reports"
        subtitle="Summarise billing and costs by month, company, resource or purchase order."
        actions={
          <Export
            action={() =>
              csvFile("billing-report-" + by + ".csv", [
                [...headings.map((heading, index) => index >= headings.indexOf("Revenue") ? `${heading} (INR)` : heading), "Allocation basis"],
                ...rows.map((r) => [r.label, ...(by === "order" ? [resourcesByOrder.get(r.key)?.map(person => person.name).join(", ") ?? "", r.coverage?.exportLabel ?? ""] : []), ...cells(r), r.estimated ? "Includes estimates by covered days" : "Recorded"]),
                ["Total", ...(by === "order" ? ["", ""] : []), ...cells(total), report.estimated ? "Includes estimates by covered days" : "Recorded"],
              ])
            }
          />
        }
      />
      <div className="wp-filters wp-filtercard">
        <SelectMenu
          variant="filter"
          label="Report company"
          value={company}
          onChange={(id) => {
            setCompany(id);
            setPerson("");
          }}
          options={[
            { value: "", label: "All companies" },
            ...data.companies.map((c) => ({ value: c.id, label: c.name })),
          ]}
        />
        <SelectMenu
          variant="filter"
          label="Report resource"
          value={person}
          onChange={setPerson}
          options={[
            { value: "", label: "All resources" },
            ...dashboardResources(allData, company)
              .map((r) => ({ value: r.id, label: r.name })),
          ]}
        />
        <DateFilter value={dateFilter} onChange={setDateFilter} dates={report.availableMonths} />
        <DateSortMenu value={dateSort} onChange={setDateSort} />
        <div className="wp-segment" role="group" aria-label="Report grouping">
            {(["month", "company", "resource", "order"] as const).map((t) => (
              <button
                aria-pressed={by === t}
                key={t}
                className={by === t ? "on" : ""}
                onClick={() => setBy(t)}
              >
                {t === "order" ? "PO" : t.charAt(0).toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
      </div>
      <div className="wp-metrics">
        <Metric
          label="Billed revenue"
          value={money(total.revenue)}
          tone="feature"
        >
          {total.count} {total.count === 1 ? "entry" : "entries"}
          {report.estimated && " · Includes estimates by covered days"}
        </Metric>
        <Metric label="Unbilled revenue" value={money(total.unbilled)}>
          {total.gap} unbilled days
        </Metric>
        <Metric
          label="Total cost & tax"
          value={money(total.deductions)}
        >
          Including one-time expenses
        </Metric>
        <Metric label="Net profit" value={<Profit value={total.profit} />}>
          {total.revenue
            ? ((total.profit / total.revenue) * 100).toFixed(1) + "% margin"
            : "No billed revenue"}
        </Metric>
      </div>
      {by === "month" ? <FinancialTrend points={report.series} showExposure /> : <ReportBillingCharts
        group={by} entities={by === "order" ? report.orders : by === "company" ? report.companies : report.people} totals={total} />}
      <Panel
        title="Report breakdown"
        aside={<div className="wp-actions">
          <HighlightRows checked={highlightUnbilled} onChange={setHighlightUnbilled} />
          <span className="wp-count">INR</span>
        </div>}
      >
        <div className="wp-table-scroll fr-breakdown-scroll" role="region" aria-label="Scrollable report breakdown" tabIndex={0} key={breakdown.index} ref={breakdown.scrollRef}>
          <table className="wp-table" aria-label="Report breakdown">
            <thead>
              <tr>
                {headings.map((h) => (
                  <th key={h} scope="col">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(breakdown.start, breakdown.end).map((r) => (
                <tr key={r.key} className={highlightUnbilled && r.gap > 0 ? "wp-gaprow" : undefined}>
                  <th scope="row">{by === "month" && r.coverage
                    ? <BillingMonthButton month={r.key} coverage={r.coverage} />
                    : r.label}
                    {r.estimated && <small className="wp-breakdown-estimate">Includes estimates</small>}
                  </th>
                  {by === "order" && <>
                    <td><PoResourcesButton poNumber={r.label} resources={resourcesByOrder.get(r.key) ?? []}
                      openResource={id => navigate("resources", id)} /></td>
                    <td>{r.coverage ? <MonthsCovered coverage={r.coverage} subject={r.label} /> : "—"}</td>
                  </>}
                  {cells(r).map((v, i) => (
                    <td key={i}>
                      {i < 3 ? v : i === 10 ? <Profit value={v} /> : money(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && <tfoot>
              <tr>
                <th>Total</th>
                {by === "order" && <><td /><td /></>}
                {cells(total).map((v, i) => (
                  <td key={i}>
                    {i < 3 ? v : i === 10 ? <Profit value={v} /> : money(v)}
                  </td>
                ))}
              </tr>
            </tfoot>}
          </table>
        </div>
        <TablePager page={breakdown} label="Report breakdown" />
      </Panel>
    </>
  );
}
export function Settings({ data, navigate, refresh, target }: PageProps) {
  const defaultsPage = usePagedRows(data.companies.length);
  if (target === "users") {
    return <SettingsUsers currentUserId={data.actor.id} refresh={refresh} onBack={() => navigate("settings")} />;
  }
  return (
    <>
      <Title
        title="Settings"
        subtitle="Manage user access, default rates, tax assumptions and company allocations."
        actions={
          <button className="wp-btn" onClick={() => navigate("settings", "users")}>
            <Users size={16} />
            Users
          </button>
        }
      />
      <Panel title="Company billing defaults">
        <ScrollRegion className="wp-settingsrows" key={defaultsPage.index} ref={defaultsPage.scrollRef} label="Company billing defaults">
          {data.companies.slice(defaultsPage.start, defaultsPage.end).map((c) => (
            <article key={c.id}>
              <span className="wp-avatar">
                <Building2 size={20} />
              </span>
              <div>
                <strong>{c.name}</strong>
                <small>New billing entries</small>
              </div>
              <div>
                <small>Daily cost</small>
                <b>{money(c.costPerDay)}</b>
              </div>
              <div>
                <small>Revenue tax</small>
                <b>{c.taxRate}%</b>
              </div>
              <button
                className="wp-btn"
                onClick={() => navigate("companies", c.id + "/defaults")}
              >
                <Pencil size={14} />
                Edit defaults
              </button>
            </article>
          ))}
        </ScrollRegion>
        <TablePager page={defaultsPage} label="Company billing defaults" />
      </Panel>
      <div className="wp-settinglinks">
        <button className="wp-doclink" onClick={() => navigate("companies")}>
          <span className="wp-avatar">
            <Users size={20} />
          </span>
          <span>
            <strong>Resource cost overrides</strong>
            <small>
              Manage daily rates in Company defaults
            </small>
          </span>
          <ChevronRight size={16} />
        </button>
        <button className="wp-doclink" onClick={() => navigate("sharing")}>
          <span className="wp-avatar">
            <CircleDollarSign size={20} />
          </span>
          <span>
            <strong>Profit allocations</strong>
            <small>Configure company share percentages</small>
          </span>
          <ChevronRight size={16} />
        </button>
      </div>
      <Panel title="Workspace preferences">
        <dl className="wp-static">
          <div>
            <dt>Currency</dt>
            <dd>Indian rupee (INR)</dd>
          </div>
          <div>
            <dt>Reporting period</dt>
            <dd>Calendar month</dd>
          </div>
          <div>
            <dt>Document uploads</dt>
            <dd>PDF, PNG and JPG · up to 20 MB</dd>
          </div>
          <div>
            <dt>Signed in as</dt>
            <dd>{adminDisplayName(data.actor)}</dd>
          </div>
        </dl>
      </Panel>
    </>
  );
}
