import type { Entry, PurchaseOrder } from "../server/types";
import { intersectDates, resolveBillingCoverage, type CoverageEntry } from "./billing-coverage.ts";
import { dateRange, matchesMonth, monthRange, type DateFilterValue, type DateRange } from "./date-filter.ts";
import { metrics } from "./finance.ts";
import { poPeriodDays } from "./po-period.ts";

export function dashboardEntryCoverage(
  entry: CoverageEntry, order?: Pick<PurchaseOrder, "poStartDate" | "poEndDate">, assignmentEntryCount = 1,
): DateRange {
  return resolveBillingCoverage(entry, order, assignmentEntryCount).dates;
}

export function* dashboardCoveredMonths(coverage: DateRange) {
  const start = coverage.start.slice(0, 7), end = coverage.end.slice(0, 7);
  let year = Number(start.slice(0, 4)), month = Number(start.slice(5));
  let key = start;
  while (key <= end) {
    yield key;
    if (month === 12) { year++; month = 1; } else month++;
    if (year > 9999) break;
    key = String(year).padStart(4, "0") + "-" + String(month).padStart(2, "0");
  }
}

/** A total is recorded when the selection includes every covered day of its source entry. */
export function coversFullBillingPeriod(coverage: DateRange, filter: DateFilterValue, range = dateRange(filter)) {
  if (range === undefined) return true;
  if (!range || range.start > coverage.start || range.end < coverage.end) return false;
  if (filter.mode === "month" && filter.months.length > 1) {
    for (const month of dashboardCoveredMonths(coverage)) {
      if (!matchesMonth(filter, range, month)) return false;
    }
  }
  return true;
}

export const measureKeys = [
  "worked", "billed", "gap", "revenue", "cost", "tax", "expenses", "bonus", "bgv", "unbilled", "profit",
] as const;
export type Measures = Record<(typeof measureKeys)[number], number>;
export type DashboardSlice = DateRange & { month: string; measures: Measures; estimated: boolean };
const units = (amount: number) => Math.round(amount * 100);

/** Money in paise, days in hundredths. */
export function entryMeasures(entry: Entry): Measures {
  const amounts = metrics(entry);
  return {
    worked: units(entry.workedDays), billed: units(entry.billedDays), gap: units(amounts.gap),
    revenue: units(amounts.revenue), cost: units(amounts.cost), tax: units(amounts.tax),
    expenses: units(entry.expenses), bonus: units(entry.bonus), bgv: units(entry.bgv),
    unbilled: units(amounts.unbilled), profit: units(amounts.profit),
  };
}

function cumulativeMeasures(full: Measures, elapsedDays: number, periodDays: number): Measures {
  if (elapsedDays === periodDays) return full;
  const elapsed = BigInt(elapsedDays), denominator = BigInt(periodDays);
  const portion = (value: number) =>
    Math.sign(value) * Number((BigInt(Math.abs(value)) * elapsed + denominator / 2n) / denominator);
  const billed = portion(full.billed), gap = portion(full.gap);
  // Respect independently overridden unbilled days while preserving the usual
  // worked = billed + unbilled identity wherever it holds on the source bill.
  const worked = full.worked === full.billed + full.gap ? billed + gap : portion(full.worked);
  // Allocate recorded money directly. Rounding days to hundredths first would
  // change the estimated profit on sparse assignments with a high daily rate.
  const revenue = portion(full.revenue), cost = portion(full.cost), tax = portion(full.tax);
  const expenses = portion(full.expenses), bonus = portion(full.bonus), bgv = portion(full.bgv);
  return {
    worked, billed, gap, revenue, cost, tax, expenses, bonus, bgv,
    unbilled: portion(full.unbilled), profit: revenue - cost - tax - expenses - bonus - bgv,
  };
}

export function dashboardMonthSlices(
  entry: Entry, coverage: DateRange, filter: DateFilterValue,
  range: DateRange | null | undefined = dateRange(filter),
): DashboardSlice[] {
  const selection = range === undefined ? coverage : range && intersectDates(coverage, range);
  if (!selection) return [];
  const periodDays = poPeriodDays(coverage.start, coverage.end)!;
  const full = entryMeasures(entry);
  const result: DashboardSlice[] = [];
  for (const month of dashboardCoveredMonths(selection)) {
    if (!matchesMonth(filter, range, month)) continue;
    const covered = intersectDates(monthRange(month), selection)!;
    const estimated = covered.start !== coverage.start || covered.end !== coverage.end;
    let measures = full;
    if (estimated) {
      // Differences between rounded cumulative values make adjacent slices add
      // back to the source bill, even when the user filters a single day.
      const before = poPeriodDays(coverage.start, covered.start)! - 1;
      const through = poPeriodDays(coverage.start, covered.end)!;
      const previous = cumulativeMeasures(full, before, periodDays);
      const current = cumulativeMeasures(full, through, periodDays);
      measures = { ...current };
      for (const key of measureKeys) measures[key] -= previous[key];
    }
    result.push({ month, ...covered, measures, estimated });
  }
  return result;
}
