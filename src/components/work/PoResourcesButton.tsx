"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, UsersRound } from "lucide-react";
import { money } from "@/domain/finance";
import type { PoResourceDetail } from "@/domain/po-resources";
import { MenuSurface } from "../SelectMenu";
import { RecordLink } from "./RecordLink";
import { TablePager, usePagedRows } from "./TablePager";
import "./months-covered.css";
import "./po-resources.css";

type Props = {
  poNumber: string;
  resources: readonly PoResourceDetail[];
  openResource?: (id: string) => void;
  showFinancials?: boolean;
};
const formatDays = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format;
const financialColumns = [
  ["cost", "Cost"], ["expenses", "Expenses"], ["bonus", "Bonus"], ["bgv", "BGV"], ["tax", "Tax"], ["profit", "Net profit"],
] as const;

function ResourceBreakdown({ poNumber, resources, openResource, showFinancials, onLeave }: Props & { onLeave: () => void }) {
  const page = usePagedRows(resources.length, poNumber);
  const scroll = page.scrollRef;
  useEffect(() => { scroll.current?.focus({ preventScroll: true }); }, [scroll]);

  function handleTab(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab") return;
    const stops = event.currentTarget.querySelectorAll("a[href], button:enabled, [tabindex='0']");
    if (event.target === stops[event.shiftKey ? 0 : stops.length - 1]) onLeave();
  }

  return <div className="po-resource-panel" onKeyDown={handleTab}>
    <h3>Resources · {poNumber}</h3>
    <div className="po-resource-scroll" ref={scroll} tabIndex={0} role="region" aria-label="Resource billing details">
      <table className="po-resource-table" data-financials={showFinancials || undefined} aria-label={`Resources for ${poNumber}`}>
        <thead><tr>
          {["Resource", "Rate / day", "Worked", "Billed", "Unbilled", "Revenue"].map(label => <th scope="col" key={label}>{label}</th>)}
          {showFinancials && financialColumns.map(([key, label]) => <th scope="col" key={key}>{label}</th>)}
        </tr></thead>
        <tbody>{resources.slice(page.start, page.end).map(row =>
          <tr key={row.id}>
            <th scope="row">{openResource
              ? <RecordLink view="resources" id={row.id} open={openResource} className="po-resource-name">{row.name}</RecordLink>
              : <span className="po-resource-name">{row.name}</span>}
              {row.estimated && <small>Includes estimates</small>}
            </th>
            <td>{row.rateVaries ? "Varies" : row.rate == null ? "—" : money(row.rate)}</td>
            <td>{formatDays(row.worked)}</td><td>{formatDays(row.billed)}</td><td>{formatDays(row.gap)}</td>
            <td className="po-resource-revenue">{money(row.revenue)}</td>
            {showFinancials && financialColumns.map(([key]) =>
              <td key={key} className={key === "profit" ? "po-resource-profit" : undefined}
                data-sign={key === "profit" ? Math.sign(row.profit) : undefined}>{money(row[key])}</td>)}
          </tr>)}</tbody>
      </table>
    </div>
    <TablePager page={page} label="Resources on this PO" />
  </div>;
}

export default function PoResourcesButton({ resources, poNumber, openResource, showFinancials }: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const [open, setOpen] = useState(false);
  if (!resources.length) return <span>—</span>;
  if (resources.length === 1) {
    const [row] = resources;
    return openResource ? <RecordLink view="resources" id={row.id} open={openResource}>{row.name}</RecordLink> : <span>{row.name}</span>;
  }
  const label = `Resources for ${poNumber}`;
  return <span onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    <button ref={trigger} type="button" className="po-month-trigger po-resource-trigger" aria-description={label}
      aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? panelId : undefined}
      onClick={() => setOpen(value => !value)}>
      <UsersRound size={14} aria-hidden="true" />{resources.length} resources<ChevronDown size={13} aria-hidden="true" />
    </button>
    {open && <MenuSurface anchor={trigger} id={panelId} label={label} role="dialog" minWidth={showFinancials ? 1040 : 610}
      onDismiss={() => setOpen(false)}>
      <ResourceBreakdown resources={resources} poNumber={poNumber} openResource={openResource} showFinancials={showFinancials} onLeave={() => {
        trigger.current?.focus({ preventScroll: true });
        setOpen(false);
      }} />
    </MenuSurface>}
  </span>;
}
