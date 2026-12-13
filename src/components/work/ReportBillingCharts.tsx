import { useMemo } from "react";
import type { DashboardEntity, DashboardTotals } from "@/domain/dashboard";
import { money } from "@/domain/finance";
import { rankReportGroups } from "@/domain/report-ranking";
import { Empty, Panel } from "./shared";
import "./financial-reports.css";

const percentage = new Intl.NumberFormat("en-IN", { style: "percent", maximumFractionDigits: 1 }).format;
const count = new Intl.NumberFormat("en-IN").format;

function BillingCoverage({ totals }: { totals: DashboardTotals }) {
  const combined = totals.revenue + totals.unbilled;
  const billedShare = combined ? totals.revenue / combined : 0;
  return <section className="fr-coverage" aria-label="Billing coverage by value">
    <h3>Billing coverage by value</h3>
    <div className="fr-share"><strong>{combined ? percentage(billedShare) : "—"}</strong><span>{combined ? "billed" : "No billing value"}</span></div>
    <div className="fr-share-track" aria-hidden="true">
      {combined > 0 && <><span style={{ flexGrow: totals.revenue }} /><span style={{ flexGrow: totals.unbilled }} /></>}
    </div>
    <dl className="fr-share-amounts">
      <div><dt><i />Billed</dt><dd>{money(totals.revenue)}</dd></div>
      <div><dt><i />Unbilled</dt><dd>{money(totals.unbilled)}</dd></div>
    </dl>
  </section>;
}

type Props = { group: "order" | "company" | "resource"; entities: DashboardEntity[]; totals: DashboardTotals };

export default function ReportBillingCharts({ group, entities, totals }: Props) {
  const orders = group === "order";
  const ranking = useMemo(() => rankReportGroups(entities, orders ? "unbilled" : "total"), [entities, orders]);
  const groupName = orders ? "POs" : group === "company" ? "companies" : "resources";
  const series = ranking.top.map(item => ({ ...item, aggregate: false }));
  if (ranking.other.count) {
    series.push({ ...ranking.other, id: "other", name: `Other ${groupName} (${count(ranking.other.count)})`, aggregate: true });
  }
  const maximum = series.reduce((max, row) => Math.max(max, orders ? row.unbilled : row.revenue + row.unbilled), 0) || 1;

  if (orders) return <Panel title="Purchase order billing" aside={<span className="wp-count">{count(entities.length)} {entities.length === 1 ? "PO" : "POs"}</span>}>
    {entities.length ? <div className="fr-po-overview">
      <BillingCoverage totals={totals} />
      <section className="fr-exposure" aria-label="Unbilled value by purchase order">
        <h3>Largest unbilled PO amounts</h3>
        {ranking.count ? <>
          <p>{count(ranking.count)} of {count(entities.length)} {entities.length === 1 ? "PO" : "POs"} with unbilled value</p>
          <ul>{series.map(row => <li className={row.aggregate ? "fr-others" : undefined} key={(row.aggregate ? "group-" : "po-") + row.id}>
            <span title={row.name}>{row.name}</span>
            <div aria-hidden="true"><i style={{ width: `${row.unbilled / maximum * 100}%` }} /></div>
            <strong>{money(row.unbilled)}</strong>
          </li>)}</ul>
        </> : <p>There is no unbilled value for these purchase orders.</p>}
      </section>
    </div> : <Empty title="No entries for these filters" />}
  </Panel>;

  return <Panel title="Revenue and billing gaps" aside={<span className="wp-count">{count(entities.length)} {entities.length === 1 ? group : groupName}</span>}>
    {series.length ? <>
      <div className="wp-reportplot fr-entities">
        <div className="fr-entities-caption"><span>{ranking.other.count ? `Top 5 ${groupName} by billing value` : "Highest billing value first"}</span><span>Billed + unbilled</span></div>
        {series.map(row => <div className={"wp-reportrow" + (row.aggregate ? " fr-others" : "")} key={(row.aggregate ? "group-" : "entity-") + row.id}>
          <span title={row.name}>{row.name}</span>
          <div role="img" title={`Billed ${money(row.revenue)} · Unbilled ${money(row.unbilled)}`}
            aria-label={`${row.name}, billed ${money(row.revenue)}, unbilled ${money(row.unbilled)}`}>
            <i style={{ width: `${row.revenue / maximum * 100}%` }} /><i style={{ width: `${row.unbilled / maximum * 100}%` }} />
          </div>
          <strong>{money(row.revenue + row.unbilled)}</strong>
        </div>)}
      </div>
      <div className="wp-legend"><span><i />Billed revenue</span><span><i />Unbilled revenue</span></div>
    </> : <Empty title="No entries for these filters" />}
  </Panel>;
}
