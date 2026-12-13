"use client";

import { useMemo, useRef, useState } from "react";
import { Building2, ChevronRight, CircleDollarSign, GitBranch, ListFilter, Pencil, PieChart, Wallet } from "lucide-react";
import { initialDateFilter, type DateSort } from "@/domain/date-filter";
import { money } from "@/domain/finance";
import { buildProfitSharing, type SharingCompany } from "@/domain/profit-sharing";
import SelectMenu from "../SelectMenu";
import DateFilter from "./DateFilter";
import ProfitShareEditor from "./ProfitShareEditor";
import { Dialog, SearchBox, Title, type PageProps } from "./shared";
import { TablePager, usePagedRows } from "./TablePager";
import "./sharing.css";

const pageSize = 12;
const shareColors = ["#6d50bf", "#207d79", "#be803b", "#6989b3", "#a45f8c"];
const otherColor = "#9a9bab";
const orders = [
  { value: "name", label: "Company A–Z" },
  { value: "high", label: "Highest net profit" },
  { value: "low", label: "Lowest net profit" },
  { value: "newest", label: "Newest billing first" },
  { value: "oldest", label: "Oldest billing first" },
];
const count = new Intl.NumberFormat("en-IN").format;
function quantity(value: number, singular: string, plural = singular + "s") {
  return count(value) + " " + (value === 1 ? singular : plural);
}
function valueClass(value: number) {
  if (value > 0) return "sharing-positive";
  if (value < 0) return "sharing-negative";
  return "sharing-zero";
}

function StakeholderAllocation({ row, refresh }: { row: SharingCompany; refresh: PageProps["refresh"] }) {
  const { company } = row;
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(false);
  const split = useMemo(() => {
    const positive = company.shares.filter(share => share.percentage > 0).sort((a, b) => b.percentage - a.percentage);
    const top = positive.slice(0, shareColors.length);
    const colors = new Map(top.map((share, i) => [share.id, shareColors[i]]));
    const segments = top.map((share, i) => ({ color: shareColors[i], weight: share.percentage }));
    const others = positive.slice(top.length);
    const otherWeight = others.reduce((sum, share) => sum + Math.round(share.percentage * 100), 0) / 100;
    if (others.length) segments.push({ color: otherColor, weight: otherWeight });
    let end = 0;
    const stops = segments.map(segment => {
      const start = end;
      end += segment.weight;
      return segment.color + " " + start + "% " + end + "%";
    });
    return { colors, background: stops.length ? "conic-gradient(" + stops.join(", ") + ")" : undefined,
      otherCount: others.length, otherWeight, total: Math.round(end * 100) / 100 };
  }, [company.shares]);
  const search = company.shares.length > 8 ? query.trim().toLocaleLowerCase() : "";
  const stakeholders = useMemo(() => company.shares.map((share, index) => ({ share, amount: row.amounts[index] }))
    .filter(({ share }) => share.name.toLocaleLowerCase().includes(search)), [company.shares, row.amounts, search]);
  const page = usePagedRows(stakeholders.length, search, pageSize);
  return <section className="sharing-panel sharing-detail" aria-label="Stakeholder allocation">
    <header className="sharing-detail-head">
      <div><span className="sharing-label">Stakeholder allocation</span><h2>{company.name}</h2></div>
      <button type="button" className="wp-btn" onClick={() => setEditing(true)}><Pencil size={14} />Manage shares</button>
    </header>
    <div className="sharing-split">
      <div className="sharing-ring" style={{ backgroundImage: split.background }} aria-hidden="true">
        <span><strong>{count(company.shares.length)}</strong><small>{company.shares.length === 1 ? "stakeholder" : "stakeholders"}</small></span>
      </div>
      <div className="sharing-split-info">
        <span>Company net profit</span>
        <strong className={valueClass(row.profit)}>{money(row.profit)}</strong>
        <small>{row.entryCount ? quantity(row.entryCount, "billing entry", "billing entries") : "No billing in this period"}</small>
        {row.estimated && <small className="sharing-estimate">Includes profit estimated by covered days</small>}
        {split.otherCount > 0 && <small className="sharing-others"><i style={{ background: otherColor }} />
          Other {quantity(split.otherCount, "stakeholder")} · {split.otherWeight}%</small>}
      </div>
    </div>
    {company.shares.length > 8 && <div className="sharing-search"><SearchBox placeholder="Search stakeholders" value={query} onChange={setQuery} /></div>}
    <div className="sharing-table-scroll" role="region" aria-label="Stakeholder allocation rows" tabIndex={0} key={page.index} ref={page.scrollRef}>
      <table className="sharing-stakeholders" aria-label="Stakeholder shares">
        <thead><tr><th scope="col">Stakeholder</th><th scope="col">Share</th><th scope="col">Allocation</th></tr></thead>
        <tbody>{stakeholders.slice(page.start, page.end).map(({ share, amount }) => <tr key={share.id}>
          <th scope="row"><span><i aria-hidden="true" style={{ background: split.colors.get(share.id) ?? otherColor }} />{share.name}</span></th>
          <td>{share.percentage}%</td><td className={valueClass(amount)}>{money(amount)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {!stakeholders.length && <p className="sharing-empty">{company.shares.length ? "No matching stakeholders." : "No stakeholders assigned. Use Manage shares to add the first one."}</p>}
    <TablePager page={page} label="Stakeholder allocations" />
    <div className="sharing-total"><span>Total allocated</span><span>{split.total}%</span><strong className={valueClass(row.allocated)}>{money(row.allocated)}</strong></div>
    {editing && <Dialog title={"Manage shares · " + company.name} onClose={() => setEditing(false)} wide>
      <ProfitShareEditor company={company} profit={row.profit} refresh={refresh} onSaved={() => setEditing(false)} />
    </Dialog>}
  </section>;
}

export default function Sharing({ data, navigate, refresh }: PageProps) {
  const [date, setDate] = useState(initialDateFilter);
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState("name");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [highlight, setHighlight] = useState(false);
  const detailPane = useRef<HTMLDivElement>(null);
  const dateSort: DateSort | "" = sort === "newest" || sort === "oldest" ? sort : "";
  const summary = useMemo(() => buildProfitSharing(data, filter, date, dateSort), [data, filter, date, dateSort]);
  const companyOptions = useMemo(() => [{ value: "", label: "All companies" }, ...data.companies.map(company =>
    ({ value: company.id, label: company.name }))], [data.companies]);
  const term = summary.companies.length > 8 ? query.trim().toLocaleLowerCase() : "";
  const companies = useMemo(() => {
    const rows = summary.companies.filter(row => row.company.name.toLocaleLowerCase().includes(term));
    if (sort === "high" || sort === "low") rows.sort((a, b) => (sort === "high" ? b.profit - a.profit : a.profit - b.profit)
      || a.company.name.localeCompare(b.company.name));
    else if (sort === "name") rows.sort((a, b) => a.company.name.localeCompare(b.company.name));
    return rows;
  }, [summary.companies, sort, term]);
  const page = usePagedRows(companies.length, JSON.stringify([filter, date, sort, term]), pageSize);
  const visible = companies.slice(page.start, page.end);
  const current = visible.find(row => row.company.id === selected) ?? visible[0];
  const unassigned = summary.companies.filter(row => row.unallocated !== 0).length;
  function openCompany(id: string, button: HTMLButtonElement) {
    setSelected(id);
    // When the panels are stacked, take the reader directly to the selected allocation.
    const pane = detailPane.current;
    if (pane && pane.getBoundingClientRect().top >= button.getBoundingClientRect().bottom) {
      requestAnimationFrame(() => {
        pane.focus({ preventScroll: true });
        pane.scrollIntoView({ block: "start" });
      });
    }
  }
  return <div className="sharing-dashboard">
    <Title title="Profit sharing" actions={<>
      <SelectMenu variant="filter" label="Sharing company" value={filter} options={companyOptions}
        onChange={id => { setFilter(id); setQuery(""); setSelected(id); }} />
      <DateFilter value={date} onChange={setDate} dates={summary.availableMonths} />
    </>} />
    <dl className="sharing-metrics" aria-label="Allocation summary">
      <div className="sharing-net"><dt><CircleDollarSign size={17} /> Net profit</dt>
        <dd>{money(summary.netProfit)}</dd><dd className="sharing-context">{quantity(summary.companies.length, "company", "companies")} · {quantity(summary.entryCount, "billing entry", "billing entries")}
          {summary.estimated && <span className="sharing-estimate">Includes profit estimated by covered days</span>}</dd></div>
      <div><dt><GitBranch size={17} /> Allocated to stakeholders</dt>
        <dd className={valueClass(summary.allocated)}>{money(summary.allocated)}</dd><dd className="sharing-context">{quantity(summary.stakeholderCount, "stakeholder share")}</dd></div>
      <div><dt><Wallet size={17} /> Unallocated</dt>
        <dd className={summary.unallocated === 0 ? "sharing-zero" : "sharing-pending"}>{money(summary.unallocated)}</dd>
        <dd className="sharing-context">{unassigned ? quantity(unassigned, "company", "companies") + " with an unallocated balance" : "No outstanding allocation"}</dd></div>
    </dl>
    <div className="sharing-workspace">
      <section className="sharing-panel sharing-directory" aria-label="Company allocations">
        <header className="sharing-directory-head"><div><Building2 size={19} /><h2>Company allocations</h2></div>
          <SelectMenu variant="filter" label="Company order" value={sort} options={orders} onChange={setSort} icon={<ListFilter size={14} />} />
        </header>
        {summary.companies.length > 8 && <div className="sharing-search"><SearchBox placeholder="Search companies" value={query} onChange={setQuery} /></div>}
        <div className="sharing-company-list" role="region" aria-label="Company allocation rows" tabIndex={0} key={page.index} ref={page.scrollRef}>
          {visible.map(row => <button key={row.company.id} type="button" className="sharing-company"
            data-gap={highlight && row.gap > 0 || undefined}
            aria-label={"View allocations for " + row.company.name} aria-pressed={current?.company.id === row.company.id}
            aria-controls="sharing-focus-pane" onClick={event => openCompany(row.company.id, event.currentTarget)}>
            <span className="sharing-company-name"><strong>{row.company.name}</strong><small>{quantity(row.company.shares.length, "stakeholder")}</small></span>
            <span className={"sharing-company-value " + valueClass(row.profit)}>{money(row.profit)}</span><ChevronRight size={16} />
          </button>)}
        </div>
        {!visible.length && <p className="sharing-empty">{data.companies.length ? "No matching companies." : "No companies yet."}</p>}
        <TablePager page={page} label="Company allocations" />
        <footer className="sharing-directory-foot"><label><input type="checkbox" checked={highlight} onChange={event => setHighlight(event.target.checked)} /> Highlight unbilled days</label>
          <span>{quantity(companies.length, "company", "companies")}</span></footer>
      </section>
      <div id="sharing-focus-pane" className="sharing-focus-pane" ref={detailPane} tabIndex={-1}>
        {current ? <StakeholderAllocation key={current.company.id} row={current} refresh={refresh} />
        : <section className="sharing-panel sharing-placeholder"><PieChart size={28} />
          {data.companies.length ? <p>Select a company to see its allocation.</p> :
            <button className="wp-btn" onClick={() => navigate("companies", "new")}>Add company</button>}</section>}
      </div>
    </div>
  </div>;
}
