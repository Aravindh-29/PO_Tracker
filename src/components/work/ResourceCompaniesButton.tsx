"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Building2, ChevronDown } from "lucide-react";
import { MenuSurface } from "../SelectMenu";
import type { ResourceCompanyDetail } from "./CompanyReportTable";
import { days } from "./InrOrderTable";
import { registerMoney } from "./InrRegisterSummary";
import { TablePager, usePagedRows } from "./TablePager";
import "./months-covered.css";
import "./po-resources.css";
import "./resource-companies.css";

type CompanyAmounts = Pick<ResourceCompanyDetail["amounts"], "worked" | "billed" | "revenue" | "profit">;
type Props = { resource: string; companies: readonly ResourceCompanyDetail[]; totals: CompanyAmounts; grouped: boolean };

function CompanyBadge({ company, grouped }: { company: ResourceCompanyDetail; grouped: boolean }) {
  return <span className={grouped ? "inr-company-label" : "inr-classic-company"}
    data-company={company.name.toLowerCase()} style={company.style}>{company.name}</span>;
}

function AmountCells({ amounts }: { amounts: CompanyAmounts }) {
  return <><td>{days.format(amounts.worked)}</td><td>{days.format(amounts.billed)}</td>
    <td>{registerMoney(amounts.revenue)}</td>
    <td className="po-resource-profit" data-sign={Math.sign(amounts.profit)}>{registerMoney(amounts.profit)}</td></>;
}

function CompanyBreakdown({ resource, companies, totals, grouped, onLeave }: Props & { onLeave: () => void }) {
  const page = usePagedRows(companies.length, resource);
  const scroll = page.scrollRef;
  useEffect(() => { scroll.current?.focus({ preventScroll: true }); }, [scroll]);

  function handleTab(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab") return;
    const stops = event.currentTarget.querySelectorAll("button:enabled, [tabindex='0']");
    if (event.target === stops[event.shiftKey ? 0 : stops.length - 1]) onLeave();
  }

  return <div className="po-resource-panel resource-company-panel" onKeyDown={handleTab}>
    <h3>{resource} · Company breakdown</h3>
    <div className="po-resource-scroll" ref={scroll} role="region" aria-label="Company breakdown details" tabIndex={0}>
      <table className="po-resource-table resource-company-table" aria-label={`Company profitability for ${resource}`}>
        <thead><tr>{["Company", "Period", "Worked", "Billed", "Revenue", "Net profit"].map(label =>
          <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{companies.slice(page.start, page.end).map(company => <tr key={company.id}>
          <th scope="row"><CompanyBadge company={company} grouped={grouped} /></th>
          <td className="resource-company-period"><span>{company.coverage.exportLabel || "—"}</span>
            {company.estimated && <small>{company.estimated}</small>}
          </td>
          <AmountCells amounts={company.amounts} />
        </tr>)}</tbody>
        <tfoot><tr><th scope="row" colSpan={2}>Total</th><AmountCells amounts={totals} /></tr></tfoot>
      </table>
    </div>
    <TablePager page={page} label={`Companies for ${resource}`} />
  </div>;
}

export default function ResourceCompaniesButton(props: Props) {
  const { companies, resource, grouped } = props;
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const [open, setOpen] = useState(false);
  if (!companies.length) return <span>—</span>;
  if (companies.length === 1) return <CompanyBadge company={companies[0]} grouped={grouped} />;
  const label = `Company breakdown for ${resource}`;

  return <span onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    <button type="button" ref={trigger} className="po-month-trigger po-resource-trigger" aria-haspopup="dialog"
      aria-description={label} aria-expanded={open} aria-controls={open ? panelId : undefined}
      onClick={() => setOpen(current => !current)}>
      <Building2 size={14} aria-hidden="true" />{companies.length} companies<ChevronDown size={13} aria-hidden="true" />
    </button>
    {open && <MenuSurface anchor={trigger} id={panelId} role="dialog" label={label} minWidth={660} onDismiss={() => setOpen(false)}>
      <CompanyBreakdown {...props} onLeave={() => {
        trigger.current?.focus({ preventScroll: true });
        setOpen(false);
      }} />
    </MenuSurface>}
  </span>;
}
