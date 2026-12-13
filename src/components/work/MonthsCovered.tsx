"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { dateLabel, monthLabel } from "@/domain/date-filter";
import { coveredMonthsByYear, shortMonths, type PoMonthCoverage } from "@/domain/po-months";
import { MenuSurface } from "../SelectMenu";
import { TablePager, usePagedRows } from "./TablePager";
import "./months-covered.css";

const yearsPerPage = 6;

function MonthList({ coverage, month, onLeave }: { coverage: PoMonthCoverage; month?: string; onLeave: () => void }) {
  const years = useMemo(() => coveredMonthsByYear(coverage), [coverage]);
  const selectedYear = month?.slice(0, 4);
  const selectedMonth = month ? shortMonths[Number(month.slice(5)) - 1] : undefined;
  const [page, setPage] = useState(() => Math.max(0, Math.floor(years.findIndex(item => item.year === selectedYear) / yearsPerPage)));
  const pageCount = Math.ceil(years.length / yearsPerPage);
  const currentPage = Math.min(page, pageCount - 1);
  const visibleYears = years.slice(currentPage * yearsPerPage, (currentPage + 1) * yearsPerPage);
  const content = useRef<HTMLDivElement>(null);
  const orders = usePagedRows(coverage.periods.length);
  const dates = orders.scrollRef;
  const calendar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = dates.current;
    const initialFocus = list && list.scrollHeight > list.clientHeight ? list : content.current;
    initialFocus?.focus({ preventScroll: true });
  }, [dates]);

  useEffect(() => {
    const region = calendar.current;
    if (!region) return;
    const chip = region.querySelector('[aria-current="true"]');
    region.scrollTop = chip ? region.scrollTop + chip.getBoundingClientRect().bottom - region.getBoundingClientRect().bottom : 0;
  }, [currentPage, month]);

  function handleTab(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab") return;
    const stops = event.currentTarget.querySelectorAll("button:enabled, [tabindex='0']");
    if (!stops.length || (event.shiftKey
      ? event.target === event.currentTarget || event.target === stops[0]
      : event.target === stops[stops.length - 1])) onLeave();
  }

  return (
    <div className="po-month-list" ref={content} tabIndex={-1} onKeyDown={handleTab}>
      {month && <div className="po-month-year-heading po-selected-month">
        <strong><time dateTime={month}>{monthLabel(month)}</time></strong>
        <span>Selected month</span>
      </div>}
      {years.length > 0 && <div ref={calendar} className="po-month-calendar" role="group" aria-label="Covered months" tabIndex={years.length > 1 ? 0 : undefined}>
        {pageCount > 1 && (
          <div className="po-month-paging">
            <button type="button" aria-label="Previous years" disabled={currentPage === 0}
              onClick={() => setPage(currentPage - 1)}><ChevronLeft size={15} aria-hidden="true" /></button>
            <span aria-live="polite">{visibleYears[0].year}–{visibleYears[visibleYears.length - 1].year}</span>
            <button type="button" aria-label="Next years" disabled={currentPage === pageCount - 1}
              onClick={() => setPage(currentPage + 1)}><ChevronRight size={15} aria-hidden="true" /></button>
          </div>
        )}
        {visibleYears.map(({ year, months }) => (
          <div className="po-month-year" key={year}>
            <div className="po-month-year-heading">
              <strong>{year}</strong>
              <span>{months.length} {months.length === 1 ? "month" : "months"}</span>
            </div>
            <ul aria-label={year}>
              {months.map((name) => <li key={name} aria-current={year === selectedYear && name === selectedMonth ? "true" : undefined}>{name}</li>)}
            </ul>
          </div>
        ))}
      </div>}
      <div className="po-month-dates-scroll" ref={dates} role="region" aria-label="Purchase order list" tabIndex={0}>
        <table className="po-month-dates" aria-label="Purchase order dates">
          <thead>
            <tr><th scope="col">PO number</th><th scope="col">PO start</th><th scope="col">PO end</th></tr>
          </thead>
          <tbody>
            {coverage.periods.slice(orders.start, orders.end).map(({ orderId, poNumber, start, end }) => (
              <tr key={JSON.stringify([orderId, poNumber, start, end])}>
                <th scope="row">{poNumber || "—"}</th>
                <td>{start ? <time dateTime={start}>{dateLabel(start)}</time> : "Not recorded"}</td>
                <td>{end ? <time dateTime={end}>{dateLabel(end)}</time> : "Not recorded"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <TablePager page={orders} label="Purchase orders in this period" />
    </div>
  );
}

export function BillingMonthButton({ month, coverage }: { month: string; coverage?: PoMonthCoverage }) {
  const caption = <time dateTime={month}>{monthLabel(month)}</time>;
  if (!coverage?.periods.length) return caption;
  return <MonthsCovered coverage={coverage} subject={monthLabel(month)} month={month}>{caption}</MonthsCovered>;
}

export default function MonthsCovered({ coverage, subject, children, month }: {
  coverage: PoMonthCoverage; subject: string; children?: ReactNode; month?: string;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const label = children ?? (coverage.label || "—");
  if (!month && !coverage.count) return <span className="po-month-label">{label}</span>;
  const panelLabel = month ? `Purchase orders for ${subject}` : `Months covered for ${subject}`;
  const description = month ? panelLabel : `${coverage.count} ${coverage.count === 1 ? "month" : "months"} covered for ${subject}`;

  // Portal events follow the React tree back to the row that owns the trigger.
  return <span onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
    <button ref={trigger} type="button" className="po-month-trigger"
      aria-label={children == null ? `${coverage.label}, ${description}` : undefined}
      aria-description={children == null ? undefined : description}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? panelId : undefined}
      onClick={() => setOpen((current) => !current)}>
      {label}<ChevronDown size={14} aria-hidden="true" />
    </button>
    {open && <MenuSurface id={panelId} anchor={trigger} minWidth={352} role="dialog"
      label={panelLabel} onDismiss={() => setOpen(false)}>
      <MonthList coverage={coverage} month={month} onLeave={() => {
        trigger.current?.focus({ preventScroll: true });
        setOpen(false);
      }} />
    </MenuSurface>}
  </span>;
}

