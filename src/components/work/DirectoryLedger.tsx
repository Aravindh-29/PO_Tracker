"use client";

import { useEffect, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { metrics, money } from "@/domain/finance";
import { dateLabel, monthLabel } from "@/domain/date-filter";
import type { InrEntry, PurchaseOrder, Workspace } from "@/server/types";
import type { PeriodEntry } from "@/domain/period-entries";
import InrOrderForm from "./InrOrderForm";
import ProjectBillingForm from "./ProjectBillingForm";
import ResourceBillingLedger from "./ResourceBillingLedger";
import { Dialog, Ledger, type PageProps } from "./shared";

function billingFigure(label: string, value: number, color: string, format: (n: number) => string = money) {
  return [label, format(value), value === 0 ? "dir-value-zero" : color] as const;
}

function BillingEntryDialog({ data, entry, order, monthlyOrder, estimated, refresh, close }: {
  data: Workspace; entry: InrEntry; order: PurchaseOrder; monthlyOrder: boolean;
  estimated: boolean; refresh: PageProps["refresh"]; close: () => void;
}) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    if (monthlyOrder || order.poStartDate) {
      return <ProjectBillingForm data={data} order={order} entry={entry} monthlyOrder={monthlyOrder}
        refresh={refresh} onClose={close} />;
    }
    return <InrOrderForm data={data} order={order} entry={entry} asDialog
      refresh={refresh} onClose={close} onSaved={close} />;
  }

  const amounts = metrics(entry);
  const start = order.poStartDate ?? entry.poStartDate;
  const end = order.poEndDate ?? entry.poEndDate;
  const fields = [
    ["Resource", data.resources.find((r) => r.id === entry.resourceId)?.name ?? "—"],
    ["Purchase order", order.number],
    ["Billing month", monthLabel(entry.month)],
    ["PO period", start && end ? `${dateLabel(start)} – ${dateLabel(end)}` : "—"],
    billingFigure("Worked days", entry.workedDays, "dir-value-billing", String),
    billingFigure("Billed days", entry.billedDays, "dir-value-billing", String),
    billingFigure("Unbilled days", amounts.gap, "dir-value-unbilled", String),
    billingFigure("Billing rate / day", entry.rate, "dir-value-billing"),
    billingFigure("Revenue", amounts.revenue, "wp-positive"),
    billingFigure("Resource cost", amounts.cost, "dir-value-cost"),
    billingFigure("Expenses", entry.expenses, "dir-value-cost"),
    billingFigure("Bonus", entry.bonus, "dir-value-cost"),
    billingFigure("BGV", entry.bgv, "dir-value-cost"),
    billingFigure("Tax", amounts.tax, "dir-value-cost"),
    billingFigure("Net profit", amounts.profit, amounts.profit < 0 ? "wp-loss" : "wp-positive"),
  ] as const;
  return <Dialog title="Billing entry details" onClose={close} wide>
    <div className="dir-entry-details">
      {estimated && <p className="wp-muted">These are the full recorded amounts. The ledger shows the portion for your selected dates.</p>}
      <dl>{fields.map(([label, value, color]) => <div key={label}><dt>{label}</dt><dd className={color}>{value}</dd></div>)}
        {entry.remark && <div className="dir-entry-remark"><dt>Remark</dt><dd>{entry.remark}</dd></div>}
      </dl>
      <footer className="wp-formactions">
        <button className="wp-btn" type="button" onClick={close}>Close</button>
        <button className="wp-btn primary" type="button" onClick={() => setEditing(true)}>
          <Pencil size={15} aria-hidden="true" /> Edit billing entry
        </button>
      </footer>
    </div>
  </Dialog>;
}

export default function DirectoryLedger({ data, entries, highlightUnbilled, resetKey, page, ledgerPath, entryId, navigate, refresh }: {
  data: Workspace; entries: PeriodEntry[]; highlightUnbilled: boolean; page: "resources" | "companies";
  resetKey: string; ledgerPath: string; entryId?: string; navigate: PageProps["navigate"]; refresh: PageProps["refresh"];
}) {
  const trigger = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!entryId) {
      trigger.current?.focus({ preventScroll: true });
      trigger.current = null;
    }
  }, [entryId]);
  const row = entryId ? entries.find((entry) => entry.id === entryId) : undefined;
  const monthlyOrder = row && data.orders.find((order) => order.id === row.orderId);
  const order = row && (monthlyOrder ?? data.inrOrders.find((order) => order.id === row.orderId));
  // Monthly entries have no separately stored period; date-range entries carry the saved PO dates.
  const originalMonthly = monthlyOrder && data.entries.find((item) => item.id === row?.id);
  const entry = row && (originalMonthly ? { ...originalMonthly, poStartDate: null, poEndDate: null }
    : data.inrEntries.find((item) => item.id === row.id));
  const close = () => {
    // A save may finish after the user has already pressed the browser's Back button.
    const current = new URLSearchParams(window.location.search);
    if (current.get("view") === page && current.get("id") === ledgerPath + "/entry/" + entryId)
      navigate(page, ledgerPath, { dialog: "close" });
  };
  const openEntry = (item: PeriodEntry) => {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    navigate(page, ledgerPath + "/entry/" + item.id, { dialog: "open" });
  };
  return <>
    {page === "resources"
      ? <ResourceBillingLedger key={ledgerPath} data={data} entries={entries} resetKey={resetKey} highlightUnbilled={highlightUnbilled} open={openEntry} />
      : <Ledger data={data} entries={entries} details total resetKey={resetKey} highlightUnbilled={highlightUnbilled} open={openEntry} />}
    {entry && order && <BillingEntryDialog key={entry.id} data={data} entry={entry} order={order}
      monthlyOrder={!!monthlyOrder} estimated={!!row?.periodEstimate} refresh={refresh} close={close} />}
  </>;
}
