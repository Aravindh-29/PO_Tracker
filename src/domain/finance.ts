import type { Entry } from "../server/types";

export const MAX_BILLING_DAYS = 9_999_999.99;

export function estimateUnbilledDays(worked: string, billed: string): number | undefined {
  if (worked === "" || billed === "") return undefined;
  return Math.max(0, Math.round((Number(worked) - Number(billed)) * 100) / 100);
}

type FinancialInputs = Pick<
  Entry,
  | "rate"
  | "workedDays"
  | "billedDays"
  | "costPerDay"
  | "taxRate"
  | "expenses"
  | "bonus"
  | "bgv"
> & Partial<Pick<Entry, "unbilledDays">>;

// Calculate in paise so rounding and high-value tax amounts use the same rule.
const hundredths = (value: number) => BigInt(Math.round(value * 100));
const roundedRatio = (value: bigint, divisor: bigint) =>
  (value + divisor / 2n) / divisor;
const decimal = (value: bigint) => Number(value) / 100;

export function metrics(entry: FinancialInputs) {
  const rate = hundredths(entry.rate);
  const worked = hundredths(entry.workedDays);
  const billed = hundredths(entry.billedDays);
  const revenue = roundedRatio(rate * billed, 100n);
  const cost = roundedRatio(hundredths(entry.costPerDay) * worked, 100n);
  const tax = roundedRatio(revenue * hundredths(entry.taxRate), 10000n);
  const extras =
    hundredths(entry.expenses) +
    hundredths(entry.bonus) +
    hundredths(entry.bgv);
  const gap = entry.unbilledDays === undefined ? worked - billed : hundredths(entry.unbilledDays);
  return {
    revenue: decimal(revenue),
    cost: decimal(cost),
    tax: decimal(tax),
    extras: decimal(extras),
    gap: decimal(gap),
    unbilled: decimal(roundedRatio(gap * rate, 100n)),
    profit: decimal(revenue - tax - cost - extras),
  };
}

const formatter = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
export function money(value: number) {
  return (value < 0 ? "−₹" : "₹") + formatter.format(Math.abs(value));
}

export function billingRemarkSuggestion(authorised: number | undefined, worked: number, billed: number, unbilled: number) {
  if (unbilled > 0) {
    const gap = formatter.format(unbilled) + (unbilled === 1 ? " unbilled day" : " unbilled days");
    return authorised !== undefined && worked > authorised
      ? gap + ". Add the status of the additional PO."
      : gap + ". Add the reason for the billing gap.";
  }
  if (authorised !== undefined && billed > authorised)
    return "Billed days exceed the recorded PO allowance.";
  if (worked > billed) return "Worked and billed days differ. Add a remark about the gap.";
  if (worked > 0 && worked === billed) {
    if (authorised !== undefined && authorised > worked) {
      const remaining = Math.round((authorised - worked) * 100) / 100;
      return formatter.format(remaining) + (remaining === 1 ? " authorised day unused." : " authorised days unused.");
    }
    return "All worked days are billable.";
  }
  return "Add a remark about this billing entry.";
}
