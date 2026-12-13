"use client";

import { useId, useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { money } from "@/domain/finance";
import { poCoverageByOrder } from "@/domain/po-months";
import { periodEntryAmounts, type PeriodEntry } from "@/domain/period-entries";
import type { Workspace } from "@/server/types";
import MonthsCovered, { BillingMonthButton } from "./MonthsCovered";
import { RemarkDisclosure } from "./RemarkDisclosure";
import { TablePager, usePagedRows } from "./TablePager";
import { collect, monthLabel, Profit } from "./shared";
import "./resource-billing-ledger.css";

const dayCount = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format;
const headers = ["Purchase order", "Billing month", "Months covered", "Worked", "Billed", "Unbilled", "Revenue", "Net profit"];

function EntryCosts({ entry, number, person, id }: { entry: PeriodEntry; number: string; person: string; id: string }) {
  const amounts = periodEntryAmounts(entry);
  const fields = [
    ["Rate / day", entry.rate], ["Resource cost", amounts.cost], ["Expenses", amounts.expenses],
    ["Bonus", amounts.bonus], ["BGV", amounts.bgv], ["Tax", amounts.tax],
  ] as const;
  return <section className="resource-entry-costs" id={id} aria-labelledby={id + "-title"}>
    <header>
      <h3 id={id + "-title"}>{number} <span>·</span> Billing details</h3>
      {entry.remark?.trim() && <RemarkDisclosure number={number}
        groups={[{ id: entry.resourceId, name: person, remarks: [entry.remark] }]} />}
    </header>
    {entry.periodEstimate && <p>Estimated amounts for the selected dates.</p>}
    <dl>{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>)}</dl>
  </section>;
}

export default function ResourceBillingLedger({ data, entries, open, highlightUnbilled, resetKey }: {
  data: Workspace; entries: PeriodEntry[]; open: (entry: PeriodEntry) => void; highlightUnbilled: boolean; resetKey: string;
}) {
  const page = usePagedRows(entries.length, resetKey);
  const detailId = useId();
  const [selection, setSelection] = useState<{ scope: string; entryId: string | null }>();
  const scope = JSON.stringify([resetKey, page.index]);
  const visible = entries.slice(page.start, page.end);
  const selectedId = selection?.scope === scope ? selection.entryId : undefined;
  const selected = selectedId === null ? undefined : visible.find(entry => entry.id === selectedId) ?? visible[0];
  const totals = useMemo(() => collect(entries), [entries]);
  const resourceId = entries[0]?.resourceId;
  const { ordersById, coverageById, companies, person } = useMemo(() => {
    const recorded = [...data.entries, ...data.inrEntries];
    const orderIds = new Set(recorded.filter(entry => entry.resourceId === resourceId).map(entry => entry.orderId));
    const orders = [...data.orders, ...data.inrOrders].filter(order => orderIds.has(order.id));
    return {
      ordersById: new Map(orders.map(order => [order.id, order])),
      coverageById: poCoverageByOrder(orders, recorded.filter(entry => orderIds.has(entry.orderId))),
      companies: new Map(data.companies.map(company => [company.id, company.name])),
      person: data.resources.find(resource => resource.id === resourceId)?.name ?? "Unknown resource",
    };
  }, [data, resourceId]);
  return <>
    <div className="wp-table-scroll resource-billing-scroll" key={page.index} ref={page.scrollRef} tabIndex={0} role="region" aria-label="Billing entries">
      <table className="wp-table resource-billing-table" aria-label="Resource billing entries">
        <thead><tr>{headers.map(title => <th key={title} scope="col">{title}</th>)}</tr></thead>
        <tbody>{visible.map(entry => {
          const amount = periodEntryAmounts(entry);
          const number = ordersById.get(entry.orderId)?.number ?? "Unknown PO";
          const coverage = coverageById.get(entry.orderId);
          const expanded = entry.id === selected?.id;
          const month = monthLabel(entry.month);
          return <tr key={entry.id} data-selected={expanded || undefined}
            className={highlightUnbilled && amount.gap > 0 ? "wp-gaprow" : undefined}>
            <th scope="row"><div className="resource-billing-order">
              <button type="button" className="resource-cost-toggle" aria-expanded={expanded}
                aria-controls={expanded ? detailId : undefined}
                aria-label={`${expanded ? "Hide" : "Show"} billing details for ${number}, ${month}`}
                onClick={() => setSelection({ scope, entryId: expanded ? null : entry.id })}>
                {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </button>
              <div><button type="button" className="wp-textbtn"
                aria-label={`Open ${month} billing entry for ${person}, ${number}`}
                onClick={() => { setSelection({ scope, entryId: entry.id }); open(entry); }}>{number}</button>
                <small>{companies.get(entry.companyId)}</small>
              </div>
            </div></th>
            <td><BillingMonthButton month={entry.month} coverage={coverage} />
              {entry.periodEstimate && <small>Estimated for selection</small>}
            </td>
            <td>{coverage ? <MonthsCovered coverage={coverage} subject={number} /> : "—"}</td>
            <td>{dayCount(amount.worked)}</td>
            <td>{dayCount(amount.billed)}</td>
            <td>{amount.gap > 0 ? <span className="resource-unbilled">{dayCount(amount.gap)}</span> : "0"}</td>
            <td>{money(amount.revenue)}</td><td><Profit value={amount.profit} /></td>
          </tr>;
        })}</tbody>
        {!!entries.length && <tfoot><tr>
          <th scope="row" colSpan={3}>Total</th>
          <td>{dayCount(totals.worked)}</td><td>{dayCount(totals.billed)}</td><td>{dayCount(totals.gap)}</td>
          <td>{money(totals.revenue)}</td><td><Profit value={totals.profit} /></td>
        </tr></tfoot>}
      </table>
    </div>
    {!entries.length && <p className="resource-billing-empty">No billing entries for this selection.</p>}
    <TablePager page={page} label="Billing ledger" />
    {selected && <EntryCosts key={selected.id} entry={selected} number={ordersById.get(selected.orderId)?.number ?? "Unknown PO"}
      person={person} id={detailId} />}
  </>;
}
