import type { collect } from "./shared";

const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const days = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
export const registerMoney = (value: number) => currency.format(value === 0 ? 0 : value);

type SummaryMetric = { label: string; value: number; currency?: boolean; debit?: boolean; credit?: boolean; description?: string };

export function registerSummaryMetrics(count: number, totals: ReturnType<typeof collect>, reporting: boolean): SummaryMetric[] {
  const expenses = (Math.round(totals.expenses * 100) + Math.round(totals.bonus * 100) + Math.round(totals.bgv * 100)) / 100;
  const expenseDescription = "Includes expenses, one-time bonuses, and BGV charges.";
  return reporting ? [
    { label: "Billed Days", value: totals.billed },
    { label: "Unbilled Days", value: totals.gap, debit: totals.gap > 0 },
    { label: "Billed Revenue (INR)", value: totals.revenue, currency: true },
    { label: "Resource Cost (INR)", value: totals.cost, currency: true },
    { label: "Other Expenses (INR)", value: expenses, currency: true, description: expenseDescription },
    { label: "Tax on Revenue (INR)", value: totals.tax, currency: true },
    { label: "Net Profit (INR)", value: totals.profit, currency: true, debit: totals.profit < 0, credit: totals.profit > 0 },
  ] : [
    { label: "Total POs", value: count },
    { label: "Worked Days", value: totals.worked },
    { label: "Billed Days", value: totals.billed },
    { label: "Revenue (INR)", value: totals.revenue, currency: true },
    { label: "Total Expenses (INR)", value: -expenses, currency: true, debit: expenses > 0, description: expenseDescription },
    { label: "Unbilled Loss (INR)", value: -totals.unbilled, currency: true, debit: totals.unbilled > 0 },
    { label: "Total Profit (INR)", value: totals.profit, currency: true, debit: totals.profit < 0, credit: totals.profit > 0 },
  ];
}

export default function InrRegisterSummary({ cards, reporting }: { cards: SummaryMetric[]; reporting: boolean }) {
  return (
    <dl className="inr-register-summary" aria-label={reporting ? "Company report summary" : "Purchase order summary"} tabIndex={0}>
      {cards.map(({ label, value, currency, debit, credit, description }) => (
        <div className="inr-summary-card" key={label}>
          <dt title={description}>{label}</dt>
          <dd className={debit ? "inr-summary-debit" : credit ? "inr-summary-credit" : undefined}>{currency ? registerMoney(value) : days.format(value)}</dd>
        </div>
      ))}
    </dl>
  );
}
