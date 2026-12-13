"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, CalendarDays, ChartNoAxesColumnIncreasing, ChevronRight, FileText, FolderKanban, Layers, TriangleAlert } from "lucide-react";
import { monthLabel, monthRange } from "@/domain/date-filter";
import { buildResourceActivity } from "@/domain/resource-project-activity";
import type { Workspace } from "@/server/types";
import SelectMenu from "../SelectMenu";
import { RecordLink } from "./RecordLink";
import { TablePager, usePagedRows } from "./TablePager";
import "./resource-project-activity.css";

type Activity = ReturnType<typeof buildResourceActivity>;
type ActivityMonth = Activity["months"][number];
type ActivityProject = ActivityMonth["projects"][number];
type DayTotals = Pick<ActivityMonth, "worked" | "billed" | "unbilled">;

const days = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });
const longMonth = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" });

function DayCells({ values }: { values: DayTotals }) {
  return <><td>{days.format(values.worked)}</td><td>{days.format(values.billed)}</td><td>{days.format(values.unbilled)}</td></>;
}

function Basis({ value }: { value: ActivityProject["basis"] }) {
  return <span className="activity-basis" data-basis={value}
    title={value === "Mixed" ? "Includes recorded and estimated days" : undefined}>{value}</span>;
}

function PurchaseOrderRows({ project, openOrder }: { project: ActivityProject; openOrder: (id: string) => void }) {
  const page = usePagedRows(project.orders.length, project.id, 12);
  return <>
    {project.orders.slice(page.start, page.end).map(order => <tr className="activity-po-row" key={order.id}>
      <th scope="row"><div><FileText size={14} aria-hidden="true" />
        <RecordLink id={order.id} view="orders" open={openOrder}>{order.number}</RecordLink></div></th>
      <DayCells values={order} /><td><Basis value={order.basis} /></td>
    </tr>)}
    {page.pages > 1 && <tr><td className="activity-pager-cell" colSpan={5}>
      <TablePager page={page} label={`Purchase orders for ${project.name}`} /></td></tr>}
  </>;
}

function ProjectBreakdown({ month, openOrder }: { month?: ActivityMonth; openOrder: (id: string) => void }) {
  const [expandedId, setExpandedId] = useState("");
  const projects = month?.projects ?? [];
  const page = usePagedRows(projects.length, month?.month);
  const date = month && new Date(month.month + "-01T12:00:00Z");
  const title = date ? longMonth.format(date) : "Project breakdown";
  const hasEstimates = projects.some(project => project.basis === "Estimated" || project.basis === "Mixed");
  const calendarDays = month ? Number(monthRange(month.month).end.slice(-2)) : 0;
  const exceedsMonth = month && month.worked > calendarDays;
  return <section className="activity-panel activity-breakdown" aria-label="Monthly project breakdown">
    <header className="activity-panel-head"><div>
      <h3>{title}</h3>
      {month && <span>{projects.length} {projects.length === 1 ? "project" : "projects"}</span>}
    </div></header>
    <div className="activity-scroll" key={page.index} ref={page.scrollRef} role="region" aria-label="Project days" tabIndex={0}>
      <table className="activity-table activity-projects" aria-label={month ? "Project days for " + title : "Project days"}>
        <thead><tr><th scope="col">Project / Company</th><th scope="col">Worked</th><th scope="col">Billed</th>
          <th scope="col">Unbilled</th><th scope="col">Basis</th></tr></thead>
        <tbody>{projects.slice(page.start, page.end).map(project => {
          const expanded = expandedId === project.id;
          return <Fragment key={project.id}>
            <tr className="activity-project-row">
              <th scope="row"><button type="button" className="activity-project-button" aria-expanded={expanded}
                aria-label={`Purchase orders for ${project.name} at ${project.company}`}
                onClick={() => setExpandedId(expanded ? "" : project.id)}>
                <ChevronRight size={16} aria-hidden="true" />
                <span><strong>{project.name}</strong><small>{project.company}</small></span>
              </button></th>
              <DayCells values={project} /><td><Basis value={project.basis} /></td>
            </tr>
            {expanded && <PurchaseOrderRows project={project} openOrder={openOrder} />}
          </Fragment>;
        })}</tbody>
        {month && date && <tfoot><tr><th scope="row">{monthName.format(date)} total</th>
          <DayCells values={month} /><td /></tr></tfoot>}
      </table>
      {!month && <p className="activity-empty">No project days in this selection.</p>}
    </div>
    <TablePager page={page} label="Monthly projects" />
    {(hasEstimates || exceedsMonth) && <div className="activity-basis-notes">
      {exceedsMonth && date && <p>Worked days are added across PO entries. {monthName.format(date)} has {calendarDays} calendar days.</p>}
      {hasEstimates && <p>Estimates use the days covered by a full-period PO.</p>}
    </div>}
  </section>;
}

export default function ResourceProjectActivity({ data, resourceId, openOrder }: {
  data: Workspace; resourceId: string; openOrder: (id: string) => void;
}) {
  const [year, setYear] = useState<string>();
  const [projectId, setProjectId] = useState("");
  const [selectedMonth, setSelectedMonth] = useState("");
  const monthsScroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const selection = window.history.state?.resourceActivity;
    if (selection?.resourceId === resourceId) {
      setYear(selection.year);
      setProjectId(selection.projectId);
      setSelectedMonth(selection.month);
    }
  }, [resourceId]);
  const model = useMemo(() => buildResourceActivity(data, resourceId, year, projectId), [data, resourceId, year, projectId]);
  const activeMonth = model.months.find(item => item.month === selectedMonth)
    ?? model.months.findLast(item => item.projects.some(project => project.basis !== "No billing"))
    ?? model.months.at(-1);
  useEffect(() => {
    const scroll = monthsScroll.current;
    const row = scroll?.querySelector('tr[data-selected="true"]');
    if (!scroll || !row) return;
    const bounds = scroll.getBoundingClientRect();
    const top = bounds.top + (scroll.querySelector("thead")?.getBoundingClientRect().height ?? 0);
    const bottom = bounds.bottom - (scroll.querySelector("tfoot")?.getBoundingClientRect().height ?? 0);
    const rect = row.getBoundingClientRect();
    if (rect.bottom > bottom) scroll.scrollTop += rect.bottom - bottom;
    else if (rect.top < top) scroll.scrollTop += rect.top - top;
  }, [activeMonth?.month]);
  function visitOrder(id: string) {
    window.history.replaceState({ ...window.history.state, resourceActivity: {
      resourceId, year: model.year, projectId: model.projectId, month: activeMonth?.month ?? "",
    } }, "");
    openOrder(id);
  }
  const projectOptions = [{ value: "", label: "All projects" }, ...model.projects.map(project => ({
    value: project.id, label: project.name + " · " + project.company,
  }))];
  const cards = [
    { label: "Worked days", value: days.format(model.totals.worked), icon: CalendarDays, tone: "worked" },
    { label: "Billed days", value: days.format(model.totals.billed), icon: Layers, tone: "billed" },
    { label: "Unbilled days", value: days.format(model.totals.unbilled), icon: TriangleAlert, tone: "unbilled" },
    { label: "Billing coverage", value: model.coverage == null ? "—" : percent.format(model.coverage) + "%", icon: ChartNoAxesColumnIncreasing, tone: "coverage" },
  ];

  return <section className="resource-project-activity" aria-label="Project activity">
    <header className="activity-heading"><h2>Project activity</h2>
      <div className="activity-filters">
        <SelectMenu label="Activity year" variant="filter" icon={<CalendarDays size={15} aria-hidden="true" />}
          value={model.year} options={model.years.map(value => ({ value, label: value }))} onChange={setYear} />
        <SelectMenu label="Activity project" variant="filter" icon={<FolderKanban size={15} aria-hidden="true" />}
          value={model.projectId} options={projectOptions} onChange={setProjectId} />
      </div>
    </header>
    <section className="activity-summary" aria-label={model.year + " totals"}>
      <h3>{model.year} totals</h3>
      <dl className="activity-cards" aria-label="Yearly activity totals">{cards.map(({ label, value, icon: Icon, tone }) => (
        <div className="activity-card" data-tone={tone} key={label}>
          <dt><Icon size={22} strokeWidth={1.7} aria-hidden="true" /><span>{label}</span></dt><dd>{value}</dd>
        </div>
      ))}</dl>
    </section>
    <div className="activity-panes">
      <section className="activity-panel activity-months" aria-label="Month selection">
        <div className="activity-scroll" ref={monthsScroll} role="region" aria-label="Months" tabIndex={0}>
          <table className="activity-table" aria-label="Monthly working days">
            <thead><tr><th scope="col">Months</th><th scope="col">Worked</th><th scope="col">Billed</th><th scope="col">Unbilled</th></tr></thead>
            <tbody>{model.months.map(month => <tr key={month.month} data-selected={month.month === activeMonth?.month || undefined}>
              <th scope="row"><button type="button" aria-pressed={month.month === activeMonth?.month}
                onClick={() => setSelectedMonth(month.month)}>{monthLabel(month.month)}
                {month.month === activeMonth?.month && <ArrowRight size={14} aria-hidden="true" />}</button></th>
              <DayCells values={month} />
            </tr>)}</tbody>
            <tfoot><tr><th scope="row">{model.year} total</th><DayCells values={model.totals} /></tr></tfoot>
          </table>
          {!model.months.length && <p className="activity-empty">No activity for this year and project.</p>}
        </div>
      </section>
      <ProjectBreakdown key={JSON.stringify([model.projectId, activeMonth?.month])} month={activeMonth} openOrder={visitOrder} />
    </div>
  </section>;
}
