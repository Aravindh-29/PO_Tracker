"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";
import { money } from "@/domain/finance";
import { ScrollRegion, TablePager, usePagedRows } from "./work/TablePager";
import "./dashboard-charts.css";

export const monthNames = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

type TrendPoint = {
  month: string;
  revenue: number;
  profit: number;
  unbilled?: number;
  worked: number;
  estimated?: boolean;
  yearEstimated?: boolean;
  count?: number;
};

type PlotPoint = {
  key: string; revenue: number; profit: number; unbilled: number;
  worked: number; estimated: boolean; count: number;
};
const number = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const pct = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1, style: "percent" });
const compact = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });
const axisNumber = (value: number) => Math.abs(value) >= 1000 ? compact.format(value) : number.format(value);
const periodLabel = (key: string) => key.length === 4 ? key : monthNames[Number(key.slice(5, 7)) - 1]?.slice(0, 3) + " " + key.slice(0, 4);
const monthIndex = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7));
const workedLabel = (days: number) => number.format(days) + (days === 1 ? " worked day" : " worked days");

function trendPeriods(points: TrendPoint[], yearly: boolean) {
  const periods = new Map<string, PlotPoint>();
  for (const p of points) {
    const key = yearly ? p.month.slice(0, 4) : p.month.slice(0, 7);
    let period = periods.get(key);
    if (!period) {
      period = { key, revenue: 0, profit: 0, unbilled: 0, worked: 0, estimated: false, count: 0 };
      periods.set(key, period);
    }
    period.revenue += p.revenue;
    period.profit += p.profit;
    period.unbilled += p.unbilled ?? 0;
    period.worked += p.worked;
    period.estimated ||= Boolean(yearly ? p.yearEstimated : p.estimated);
    period.count += p.count ?? 1;
  }
  return [...periods.values()].sort((a, b) => a.key.localeCompare(b.key));
}

function valueAxis(minimum: number, maximum: number) {
  const span = (maximum - minimum) || 1;
  const power = 10 ** Math.floor(Math.log10(span / 4));
  const step = ([1, 2, 2.5, 5, 10].find(n => n * power >= span / 4) ?? 10) * power;
  const first = Math.floor(minimum / step);
  const last = Math.max(first + 1, Math.ceil(maximum / step));
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

export function FinancialTrend({ points, showExposure = false }: {
  points: TrendPoint[];
  showExposure?: boolean;
}) {
  const [frequency, setFrequency] = useState<"month" | "year" | null>(null);
  const [pageFromEnd, setPageFromEnd] = useState(0);
  const [hoverKey, setHoverKey] = useState("");
  const [showUnbilled, setShowUnbilled] = useState(true);
  const yearly = frequency ? frequency === "year" : points.length > 24;
  const periods = useMemo(() => trendPeriods(points, yearly), [points, yearly]);
  const pageSize = 12;
  const pages = Math.max(1, Math.ceil(periods.length / pageSize));
  const page = Math.min(pageFromEnd, pages - 1);
  const end = periods.length - page * pageSize;
  const visible = periods.slice(Math.max(0, end - pageSize), end);
  const id = useId();
  const holder = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(620);
  useEffect(() => {
    if (!holder.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(Math.max(200, Math.floor(entry.contentRect.width)));
    });
    observer.observe(holder.current);
    return () => observer.disconnect();
  }, [periods.length > 0]);
  const height = 155;
  const left = 47, right = width - 7, top = 9, bottom = height - 23;
  const exposure = showExposure && showUnbilled;
  const values = visible.flatMap(p => exposure ? [p.revenue, p.profit, p.unbilled] : [p.revenue, p.profit]);
  const ticks = valueAxis(Math.min(0, ...values), Math.max(0, ...values));
  const min = ticks[0], max = ticks[ticks.length - 1];
  const y = (v: number) => bottom - (v - min) / (max - min) * (bottom - top);
  const step = (right - left) / Math.max(1, visible.length);
  const x = (i: number) => left + (i + 0.5) * step;
  const barWidth = Math.max(1, Math.min(38, step * 0.54));
  const tickStep = Math.max(1, Math.ceil(visible.length / Math.max(2, Math.floor((right - left) / 48))));
  const hoveredIndex = visible.findIndex(p => p.key === hoverKey);
  const latestRecordedIndex = visible.findLastIndex(p => p.count > 0);
  const activeIndex = hoveredIndex >= 0 ? hoveredIndex : latestRecordedIndex >= 0 ? latestRecordedIndex : visible.length - 1;
  const active = visible[activeIndex];
  const hasEstimates = visible.some(p => p.estimated);
  function labelFor(p: PlotPoint) {
    const period = periodLabel(p.key);
    if (!p.count) return period + ", no entries";
    const labels = [period, workedLabel(p.worked), "billed " + money(p.revenue), "net profit " + money(p.profit)];
    if (exposure) labels.push("unbilled value " + money(p.unbilled));
    if (p.estimated) labels.push("includes calendar-day allocation");
    return labels.join(", ");
  }
  function trace(field: "profit" | "unbilled") {
    return visible.map((p, i) => {
      if (!p.count) return "";
      const prev = visible[i - 1];
      const adjacent = prev && (yearly ? Number(p.key) - Number(prev.key) === 1 : monthIndex(p.key) - monthIndex(prev.key) === 1);
      return (prev?.count && adjacent ? "L" : "M") + x(i) + "," + y(p[field]);
    }).join(" ");
  }
  return (
    <section className="dx-card dx-trend" aria-labelledby={id + "-title"}>
      <header className="dx-head">
        <h2 id={id + "-title"}>Financial performance</h2>
        <div className="dx-frequency" role="group" aria-label="Chart interval">
          {(["month", "year"] as const).map(option => <button type="button" key={option} aria-pressed={yearly === (option === "year")} onClick={() => {
            setFrequency(option); setPageFromEnd(0); setHoverKey("");
          }}>{option === "year" ? "Yearly" : "Monthly"}</button>)}
        </div>
      </header>
      <div className="dx-legend">
        <span><i className="dx-swatch-revenue" />Billed revenue</span>
        <span><i className="dx-swatch-profit" />Net profit</span>
        {showExposure && <button type="button" aria-pressed={exposure} onClick={() => setShowUnbilled(v => !v)}><i className="dx-swatch-exposure" />Unbilled value</button>}
        <small>INR</small>
      </div>
      {active ? <>
        <div ref={holder} className="dx-plot">
          <svg width="100%" height={height} viewBox={"0 0 " + width + " " + height} role="slider" tabIndex={0}
            aria-label="Inspect financial performance by period" aria-valuemin={1} aria-valuemax={visible.length}
            aria-valuenow={activeIndex + 1} aria-valuetext={labelFor(active)}
            onKeyDown={event => {
              const next = { ArrowLeft: activeIndex - 1, ArrowDown: activeIndex - 1, ArrowRight: activeIndex + 1, ArrowUp: activeIndex + 1, Home: 0, End: visible.length - 1 }[event.key];
              if (next === undefined) return;
              event.preventDefault(); setHoverKey(visible[Math.max(0, Math.min(visible.length - 1, next))].key);
            }}>
            <defs>
              <linearGradient id={id + "-bars"} x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#af9aff"/><stop offset="100%" stopColor="#8170c2"/>
              </linearGradient>
            </defs>
            {ticks.map(tick => <g key={tick} aria-hidden="true">
              <line x1={left} x2={right} y1={y(tick)} y2={y(tick)} className={tick === 0 ? "dx-zero" : "dx-gridline"}/>
              <text x={left - 7} y={y(tick) + 3} textAnchor="end">{axisNumber(tick)}</text>
            </g>)}
            {visible.map((p, i) => <g key={p.key} aria-hidden="true">
              {p.key === active.key && <rect x={x(i) - step * 0.41} y={top} width={step * 0.82} height={bottom - top} fill="#ffffff" opacity=".055" rx="4"/>}
              {p.count > 0 && p.revenue !== 0 && <rect className="dx-revenue-bar" x={x(i) - barWidth / 2} y={Math.min(y(p.revenue), y(0))} width={barWidth} height={Math.abs(y(p.revenue) - y(0))} rx={3} fill={"url(#" + id + "-bars)"}/>}
              {i % tickStep === 0 && <text x={x(i)} y={height - 5} textAnchor="middle">{yearly ? p.key : monthNames[Number(p.key.slice(5, 7)) - 1].slice(0, 3) + (visible[0].key.slice(0, 4) !== visible[visible.length - 1].key.slice(0, 4) ? " ’" + p.key.slice(2, 4) : "")}</text>}
            </g>)}
            <path className="dx-profit-line" d={trace("profit")} pathLength={1}/>
            {exposure && <path className="dx-exposure-line" d={trace("unbilled")}/>}
            {visible.map((p, i) => <g key={p.key} aria-hidden="true">
              {p.count > 0 && <circle cx={x(i)} cy={y(p.profit)} r={p.key === active.key ? 4.6 : 3.4} className="dx-profit-dot"/>}
              {p.count > 0 && exposure && <circle cx={x(i)} cy={y(p.unbilled)} r={2.6} className="dx-exposure-dot"/>}
              <rect x={x(i) - step / 2} y={top} width={step} height={height - top} fill="transparent" onPointerEnter={() => setHoverKey(p.key)} onClick={() => setHoverKey(p.key)}><title>{labelFor(p)}</title></rect>
            </g>)}
          </svg>
        </div>
        <div className="dx-readout">
          <strong>{periodLabel(active.key)}</strong>
          {active.count ? <>
            <span>Billed <b>{money(active.revenue)}</b></span>
            <span>Net profit <b>{money(active.profit)}</b></span>
            {exposure && <span>Unbilled <b>{money(active.unbilled)}</b></span>}
            <span>{workedLabel(active.worked)}</span>
          </> : <span>No billing entries</span>}
          {pages > 1 && <div className="dx-paging">
            <span>{pages - page} / {pages}</span>
            <button type="button" disabled={page >= pages - 1} aria-label="Previous periods" onClick={() => setPageFromEnd(page + 1)}><ChevronLeft size={14}/></button>
            <button type="button" disabled={page === 0} aria-label="Next periods" onClick={() => setPageFromEnd(page - 1)}><ChevronRight size={14}/></button>
          </div>}
        </div>
        {hasEstimates && <p className="dx-allocation-note">Period estimates use calendar days covered when daily work logs are unavailable.</p>}
      </> : <p className="dx-empty">No billing entries in this selection.</p>}
    </section>
  );
}

export function BillingCoverage({ worked, billed, unbilled, unbilledValue }: {
  worked: number; billed: number; unbilled: number; unbilledValue?: number;
}) {
  const [selected, setSelected] = useState<"billed" | "unbilled">("billed");
  const total = billed + unbilled;
  const selectedDays = selected === "billed" ? billed : unbilled;
  const share = worked > 0 ? selectedDays / worked : null;
  const differs = Math.abs(worked - total) >= .005;
  const split = worked > 0 && !differs;
  // With an overridden gap, the two recorded day counts need not fill one ring.
  const arc = split ? billed / worked : share !== null && share <= 1 ? share : 0;
  return (
    <section className="dx-card dx-coverage" aria-label="Billing coverage">
      <header className="dx-head"><h2>Billing coverage</h2><span className="dx-unit">Days</span></header>
      <div className="dx-coverage-body">
        <div className="dx-ring">
          <svg viewBox="0 0 126 126" aria-hidden="true">
            <circle cx="63" cy="63" r="47" fill="none" stroke={split ? "#f0b168" : "#e9e6ef"} strokeWidth="14"/>
            <circle className="dx-ring-fill" cx="63" cy="63" r="47" fill="none" stroke={split || selected === "billed" ? "#35877a" : "#f0b168"} strokeWidth="14" pathLength="100" strokeDasharray={(arc * 100) + " 100"} transform="rotate(-90 63 63)" />
          </svg>
          <div><strong>{share === null ? "—" : pct.format(share)}</strong><small>{selected === "billed" ? "Billed" : "Unbilled"}</small></div>
        </div>
        <div className="dx-day-list">
          {(["billed", "unbilled"] as const).map(kind => <button type="button" key={kind} aria-pressed={selected === kind} onClick={() => setSelected(kind)}>
            <span><i className={"dx-dot-" + kind}/>{kind === "billed" ? "Billed" : "Unbilled"}</span>
            <b>{number.format(kind === "billed" ? billed : unbilled)}</b>
          </button>)}
          <div className="dx-worked"><span>Worked</span><b>{number.format(worked)}</b></div>
        </div>
      </div>
      {differs && <p className="dx-reconcile">{worked > 0
        ? `Coverage uses ${number.format(worked)} worked days. Billed and unbilled entries total ${number.format(total)} days.`
        : `No worked days recorded. Billed and unbilled entries total ${number.format(total)} days.`}</p>}
      {unbilledValue !== undefined && <footer className="dx-foot"><span>Unbilled value</span><strong>{money(unbilledValue)}</strong></footer>}
    </section>
  );
}

type ComparisonItem = { id: string; name: string; profit: number };
export function ProfitComparison({ items, group, onSelect }: {
  items: ComparisonItem[]; group: string; onSelect?: (id: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const ranked = useMemo(() => [...items].sort((a, b) => b.profit - a.profit || a.name.localeCompare(b.name)), [items]);
  const lo = ranked.length ? Math.min(0, ranked[ranked.length - 1].profit) : 0;
  const hi = ranked.length ? Math.max(0, ranked[0].profit) : 0;
  const span = hi - lo || 1;
  const zero = (Math.abs(lo) / span) * 100;
  const page = usePagedRows(ranked.length, group + "/" + showAll);
  const rows = showAll ? ranked.slice(page.start, page.end) : ranked.slice(0, 5);
  const bars = <ul className="dx-ranks">
        {rows.map(item => {
          const negative = item.profit < 0;
          const barWidth = Math.abs(item.profit) / span * 100;
          const canDrill = Boolean(item.id) && onSelect;
          const contents = <><span className="dx-rank-name">{item.name}{canDrill && <ArrowUpRight size={12} aria-hidden="true"/>}</span>
            <span className="dx-rank-track" aria-hidden="true">
              {lo < 0 && hi > 0 && <i className="dx-rank-zero" style={{left: zero + "%"}}/>}
              <i className={negative ? "dx-rank-bar dx-loss" : "dx-rank-bar"} style={{width: barWidth + "%", left: (negative ? zero - barWidth : zero) + "%"}}/>
            </span>
            <b className={negative ? "dx-loss-text" : undefined}>{money(item.profit)}</b></>;
          return <li key={item.id}>{canDrill ? <button type="button" onClick={() => onSelect(item.id)}>{contents}</button> : <div>{contents}</div>}</li>;
        })}
      </ul>;
  return (
    <section className="dx-card dx-ranking">
      <header className="dx-head"><h2>Net profit by {group.toLowerCase()}</h2><span className="dx-unit">INR</span></header>
      {showAll && rows.length > 0
        ? <ScrollRegion className="dx-ranks-expanded" label="Profit ranking" key={page.index} ref={page.scrollRef}>{bars}</ScrollRegion>
        : rows.length ? bars : <p className="dx-empty">No profit figures in this selection.</p>}
      {showAll && <TablePager page={page} label="Profit ranking" />}
      {ranked.length > 5 && <button type="button" className="dx-more" aria-expanded={showAll} onClick={() => setShowAll(v => !v)}>{showAll ? "Show top 5" : "Show all " + ranked.length}</button>}
    </section>
  );
}

export function CostBreakdown({ cost, tax, expenses, bonus, bgv }: {
  cost: number; tax: number; expenses: number; bonus: number; bgv: number;
}) {
  const parts = [
    { label: "Resource cost", value: cost, color: "#7360b4" },
    { label: "Tax on revenue", value: tax, color: "#568caa" },
    { label: "Expenses", value: expenses, color: "#d7a158" },
    { label: "One-time bonus", value: bonus, color: "#c77e9e" },
    { label: "BGV", value: bgv, color: "#829c6e" },
  ];
  const total = parts.reduce((sum, p) => sum + p.value, 0);
  return (
    <section className="dx-card dx-cost">
      <header className="dx-head"><h2>Cost and tax breakdown</h2><span className="dx-unit">INR</span></header>
      <div className="dx-cost-stack" aria-hidden="true">{total > 0 && parts.map(p => <i key={p.label} style={{ width: p.value / total * 100 + "%", background: p.color }}/>)}</div>
      <dl className="dx-cost-list">{parts.map(p => <div key={p.label}>
        <dt><i style={{background: p.color}}/>{p.label}</dt><dd>{money(p.value)}</dd>
      </div>)}</dl>
      <footer className="dx-foot"><span>Total deductions</span><strong>{money(total)}</strong></footer>
    </section>
  );
}
