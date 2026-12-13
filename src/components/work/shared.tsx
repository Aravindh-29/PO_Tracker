"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ArrowDownToLine,
  CircleAlert,
  FolderOpen,
  Search,
  X,
} from "lucide-react";
import type { Entry, Workspace } from "../../server/types";
import { compareDates, monthLabel, type DateSort } from "@/domain/date-filter";
import { poCoverageByOrder } from "@/domain/po-months";
import { collectPeriodEntries as collect, periodEntryAmounts, type PeriodEntry } from "@/domain/period-entries";
import type { BillingCoverage } from "@/domain/billing-coverage";
import SelectMenu from "../SelectMenu";
import MonthsCovered, { BillingMonthButton } from "./MonthsCovered";
import { RemarkDisclosure } from "./RemarkDisclosure";
import { ScrollRegion, TablePager, usePagedRows } from "./TablePager";
import { estimateUnbilledDays, MAX_BILLING_DAYS, money } from "../../domain/finance";

export interface PageProps {
  data: Workspace;
  refresh: () => Promise<void>;
  target?: string;
  search?: string;
  navigate: (
    page: string,
    target?: string,
    options?: { replace?: boolean; dialog?: "open" | "close"; preserveScroll?: boolean },
  ) => void;
}

export { collect, monthLabel };
export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .map((word) => word.charAt(0))
    .slice(0, 2)
    .join("")
    .toUpperCase();
export const matches = (search: string | undefined, ...text: string[]) =>
  !search || text.join(" ").toLowerCase().includes(search.trim().toLowerCase());
export function orderedEntries(entries: PeriodEntry[], sort: DateSort = "newest") {
  const sortDate = (entry: PeriodEntry) => entry.periodEstimate?.[sort === "newest" ? "end" : "start"] ?? entry.month + "-01";
  return [...entries].sort((a, b) => compareDates(sortDate(a), sortDate(b), sort) || a.id.localeCompare(b.id));
}
export function Profit({ value }: { value: number }) {
  return (
    <span className={value < 0 ? "wp-loss" : "wp-positive"}>
      {money(value)}
    </span>
  );
}
export function Title({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="wp-heading">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <div className="wp-actions">{actions}</div>
    </header>
  );
}
export function Panel({
  title,
  beforeTitle,
  aside,
  children,
  className = "",
}: {
  title?: string;
  beforeTitle?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={"wp-panel " + className}>
      {(title || beforeTitle || aside) && (
        <header className="wp-panelhead">
          {beforeTitle ? (
            <div>
              {beforeTitle}
              {title && <h2>{title}</h2>}
            </div>
          ) : title && <h2>{title}</h2>}
          {aside}
        </header>
      )}
      {children}
    </section>
  );
}
export function Metric({
  label,
  value,
  children,
  tone = "",
}: {
  label: string;
  value: ReactNode;
  children?: ReactNode;
  tone?: string;
}) {
  return (
    <div className={"wp-metric " + tone}>
      <span>{label}</span>
      <strong>{value}</strong>
      {children && <small>{children}</small>}
    </div>
  );
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="wp-empty">
      <FolderOpen size={24} strokeWidth={1.6} />
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}
export function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <label className="wp-search">
      <Search size={16} />
      <input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
export function Field({
  label,
  children,
  wide,
}: {
  label: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <label className={"wp-field" + (wide ? " wide" : "")}>
      <span>{label}</span>
      {children}
    </label>
  );
}
export function BillingCoverageField({ name, initial }: { name: string; initial: BillingCoverage }) {
  const [choice, setChoice] = useState<string>();
  return <Field label="Billing coverage">
    <SelectMenu label="Billing coverage" name={name} value={choice ?? initial} onChange={setChoice}
      options={[{ value: "month", label: "Billing month only" }, { value: "po", label: "Full PO period" }]} />
  </Field>;
}

export function useUnbilledDays(worked: string, billed: string, entry?: Pick<Entry, "workedDays" | "billedDays" | "unbilledDays">) {
  const [override, setOverride] = useState<string | null>();
  const estimate = estimateUnbilledDays(worked, billed);
  // Keep the saved count until a source value changes or the estimate is chosen.
  const saved = override === undefined && estimate !== undefined && entry &&
    Number(worked) === entry.workedDays && Number(billed) === entry.billedDays
    ? entry.unbilledDays
    : undefined;
  return {
    value: override ?? saved ?? estimate ?? "",
    estimate,
    onChange: (event: ChangeEvent<HTMLInputElement>) => setOverride(event.target.value),
    onUseEstimate: () => setOverride(null),
  };
}

export function UnbilledDaysField({
  value, onChange, estimate, onUseEstimate, name = "unbilledDays", required = true, disabled = false,
}: {
  value: number | string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  estimate?: number;
  onUseEstimate?: () => void;
  name?: string;
  required?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="wp-unbilled-field">
      <Field label="Unbilled days">
        <input
          type="number"
          name={name}
          required={required}
          disabled={disabled}
          min="0"
          max={MAX_BILLING_DAYS}
          step="0.01"
          value={value}
          onChange={onChange}
          className={Number(value) > 0 ? "wp-unbilled-positive" : undefined}
        />
      </Field>
      {estimate !== undefined && onUseEstimate && (value === "" || Number(value) !== estimate) && (
        <button className="wp-textbtn" type="button" onClick={onUseEstimate}>
          Use estimate ({estimate})
        </button>
      )}
    </div>
  );
}
export function Dialog({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={"wp-dialog" + (wide ? " wp-wide-dialog" : "")}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button
          type="button"
          className="wp-icon"
          aria-label="Close dialog"
          onClick={onClose}
        >
          <X size={19} />
        </button>
      </header>
      {children}
    </dialog>
  );
}
export function useSave(refresh: () => Promise<void>) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  async function execute(
    action: () => Promise<Response>,
    done?: (id?: string) => void,
  ) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const res = await action();
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Unable to save this change.");
      await refresh();
      done?.(body.id);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Unable to complete this action.",
      );
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }
  function save(
    payload: Record<string, unknown>,
    done?: (id?: string) => void,
  ) {
    return execute(
      () =>
        fetch("/api/workspace", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
      done,
    );
  }
  return { save, execute, busy, error, setError };
}
export function ErrorBox({ error }: { error: string }) {
  return error ? (
    <div role="alert" className="wp-error">
      <CircleAlert size={17} />
      {error}
    </div>
  ) : null;
}
export function FormActions({
  busy,
  onClose,
  label,
}: {
  busy: boolean;
  onClose: () => void;
  label: string;
}) {
  return (
    <footer className="wp-formactions">
      <button
        type="button"
        className="wp-btn"
        onClick={onClose}
        disabled={busy}
      >
        Cancel
      </button>
      <button className="wp-btn primary" disabled={busy}>
        {busy ? "Saving…" : label}
      </button>
    </footer>
  );
}
export function values(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return new FormData(e.currentTarget);
}
export function downloadFile(name: string, file: Blob) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function csvFile(name: string, rows: (string | number)[][]) {
  const escape = (val: string | number) => {
    const str =
      typeof val === "string" && /^(?:[\t\r\n]|\s*[=+@\-＝＋＠－])/.test(val)
        ? "'" + val
        : String(val);
    return '"' + str.replaceAll('"', '""') + '"';
  };
  downloadFile(
    name,
    new Blob(
      ["\uFEFF" + rows.map((row) => row.map(escape).join(",")).join("\r\n")],
      { type: "text/csv;charset=utf-8" },
    ),
  );
}
export function Export({ action }: { action: () => void }) {
  return (
    <button className="wp-btn" onClick={action}>
      <ArrowDownToLine size={16} />
      Export CSV
    </button>
  );
}
export function HighlightRows({ checked, onChange }: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="wp-highlight-rows" title="Shade rows with unbilled days">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      Highlight rows
    </label>
  );
}

export function Ledger({
  entries,
  data,
  open,
  highlightUnbilled,
  details = false,
  total = false,
  resetKey,
}: {
  entries: PeriodEntry[];
  data: Workspace;
  open?: (entry: Entry) => void;
  highlightUnbilled: boolean;
  details?: boolean;
  total?: boolean;
  resetKey?: string;
}) {
  const page = usePagedRows(entries.length, resetKey);
  const totals = collect(entries);
  const orders = [...data.orders, ...data.inrOrders];
  const coverageById = poCoverageByOrder(orders, [...data.entries, ...data.inrEntries]);
  const ordersById = new Map(orders.map((order) => [order.id, order]));
  const resourcesById = new Map(data.resources.map((resource) => [resource.id, resource]));
  const companiesById = new Map(data.companies.map((company) => [company.id, company]));
  return (
    <><ScrollRegion className="wp-table-scroll" key={page.index} ref={page.scrollRef} label="Billing ledger entries">
      <table className="wp-table">
        <thead>
          <tr>
            <th>Resource / PO</th>
            <th>Billing month</th>
            <th>Months Covered</th>
            <th>Worked</th>
            <th>Billed</th>
            <th>Gap</th>
            <th>Revenue</th>
            {details && (
              <>
                <th>Rate / day</th>
                <th>Cost</th>
                <th>Expenses</th>
                <th>Bonus</th>
                <th>BGV</th>
                <th>Tax</th>
                <th>Remark</th>
              </>
            )}
            <th>Net profit</th>
          </tr>
        </thead>
        <tbody>
          {entries.slice(page.start, page.end).map((entry) => {
            const m = periodEntryAmounts(entry),
              user = resourcesById.get(entry.resourceId),
              po = ordersById.get(entry.orderId);
            const coverage = coverageById.get(entry.orderId);
            return (
              <tr key={entry.id} className={highlightUnbilled && m.gap > 0 ? "wp-gaprow" : undefined}>
                <td>
                  {open ? <button type="button" className="wp-textbtn"
                    aria-label={`Open ${monthLabel(entry.month)} billing entry for ${user?.name}, ${po?.number}`}
                    onClick={() => open(entry)}>{user?.name}</button> : <strong>{user?.name}</strong>}
                  <small>
                    {po?.number} ·{" "}
                    {companiesById.get(entry.companyId)?.name}
                  </small>
                </td>
                <td><BillingMonthButton month={entry.month} coverage={coverage} />
                  {entry.periodEstimate && <small>Estimated for selection</small>}
                </td>
                <td>{coverage && po ? <MonthsCovered coverage={coverage} subject={po.number} /> : "—"}</td>
                <td>{entry.workedDays}</td>
                <td>{entry.billedDays}</td>
                <td>
                  <span className={m.gap > 0 ? "wp-pill warn" : "wp-muted"}>
                    {m.gap || "—"}
                  </span>
                </td>
                <td>{money(m.revenue)}</td>
                {details && (
                  <>
                    <td>{money(entry.rate)}</td>
                    <td>{money(m.cost)}</td>
                    <td>{money(entry.expenses)}</td>
                    <td>{money(entry.bonus)}</td>
                    <td>{money(entry.bgv)}</td>
                    <td>{money(m.tax)}</td>
                    <td className="wp-remark">{entry.remark?.trim() ? (
                      <RemarkDisclosure groups={[{ id: entry.resourceId, name: user?.name || "Unknown resource", remarks: [entry.remark] }]}
                        number={po?.number ?? "billing entry"} />
                    ) : "—"}</td>
                  </>
                )}
                <td>
                  <Profit value={m.profit} />
                </td>
              </tr>
            );
          })}
        </tbody>
        {total && entries.length > 0 && (
          <tfoot>
            <tr>
              <th colSpan={3}>Total</th>
              <td>{totals.worked}</td>
              <td>{totals.billed}</td>
              <td>{totals.gap}</td>
              <td>{money(totals.revenue)}</td>
              {details && (
                <>
                  <td>—</td>
                  <td>{money(totals.cost)}</td>
                  <td>{money(totals.expenses)}</td>
                  <td>{money(totals.bonus)}</td>
                  <td>{money(totals.bgv)}</td>
                  <td>{money(totals.tax)}</td>
                  <td></td>
                </>
              )}
              <td>
                <Profit value={totals.profit} />
              </td>
            </tr>
          </tfoot>
        )}
      </table>
    </ScrollRegion><TablePager page={page} label="Billing ledger" /></>
  );
}
