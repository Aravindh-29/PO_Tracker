import type { Entry, PurchaseOrder } from "../server/types";
import { dashboardEntriesInScope } from "./dashboard.ts";
import { coversFullBillingPeriod, dashboardMonthSlices, entryMeasures, measureKeys, type Measures } from "./dashboard-periods.ts";
import { dateRange, type DateFilterValue, type DateRange } from "./date-filter.ts";

export type PeriodEntry<T extends Entry = Entry> = T & {
  periodEstimate?: DateRange & { months: string[]; measures: Measures };
};

/** Preserve the recorded billing month and ID so details and edits still open the source entry. */
export function projectPeriodEntry<T extends Entry>(
  entry: T, coverage: DateRange, filter: DateFilterValue, range = dateRange(filter),
): PeriodEntry<T> | undefined {
  if (coversFullBillingPeriod(coverage, filter, range)) return entry;
  const slices = dashboardMonthSlices(entry, coverage, filter, range);
  if (!slices.length) return undefined;
  const measures = { ...slices[0].measures };
  for (let i = 1; i < slices.length; i++) {
    for (const key of measureKeys) measures[key] += slices[i].measures[key];
  }
  return {
    ...entry, workedDays: measures.worked / 100, billedDays: measures.billed / 100,
    unbilledDays: measures.gap / 100, expenses: measures.expenses / 100,
    bonus: measures.bonus / 100, bgv: measures.bgv / 100,
    periodEstimate: {
      start: slices[0].start, end: slices[slices.length - 1].end,
      months: slices.map((slice) => slice.month), measures,
    },
  };
}

export function projectPeriodEntries<T extends Entry>(entries: T[], orders: PurchaseOrder[], filter: DateFilterValue): PeriodEntry<T>[] {
  const range = dateRange(filter);
  if (range === undefined) return entries;
  const result: PeriodEntry<T>[] = [];
  for (const { entry, coverage } of dashboardEntriesInScope({ entries, orders }, { scope: "Global", company: "", users: [] })) {
    const projected = projectPeriodEntry(entry, coverage, filter, range);
    if (projected) result.push(projected);
  }
  return result;
}

function decimalAmounts(units: Measures): Measures {
  const amounts = { ...units };
  for (const key of measureKeys) amounts[key] /= 100;
  return amounts;
}

export function periodEntryAmounts(entry: PeriodEntry): Measures {
  return decimalAmounts(entry.periodEstimate?.measures ?? entryMeasures(entry));
}

export function periodEstimateLabel(entries: readonly PeriodEntry[]): string {
  if (!entries.some((entry) => entry.periodEstimate)) return "";
  return entries.every((entry) => entry.periodEstimate) ? "Estimated" : "Includes estimates";
}

export function collectPeriodEntries(entries: PeriodEntry[]): Measures {
  const units: Measures = { worked: 0, billed: 0, gap: 0, revenue: 0, cost: 0, tax: 0, expenses: 0, bonus: 0, bgv: 0, unbilled: 0, profit: 0 };
  for (const entry of entries) {
    const amounts = entry.periodEstimate?.measures ?? entryMeasures(entry);
    for (const key of measureKeys) units[key] += amounts[key];
  }
  return decimalAmounts(units);
}
