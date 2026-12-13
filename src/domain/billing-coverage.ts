import type { Entry, InrEntry } from "../server/types";
import { monthRange, type DateRange } from "./date-filter.ts";
import { poPeriodDays } from "./po-period.ts";

export type BillingCoverage = NonNullable<Entry["billingCoverage"]>;
type PeriodDates = Partial<Pick<InrEntry, "poStartDate" | "poEndDate">>;
export type CoverageEntry = Pick<Entry, "month" | "workedDays" | "billedDays" | "unbilledDays" | "billingCoverage"> & PeriodDates;

function savedRange(dates?: PeriodDates): DateRange | undefined {
  const start = dates?.poStartDate, end = dates?.poEndDate;
  if (start && end && start <= end) return { start, end };
}

export function intersectDates(a: DateRange, b: DateRange): DateRange | undefined {
  const start = a.start > b.start ? a.start : b.start;
  const end = a.end < b.end ? a.end : b.end;
  if (start <= end) return { start, end };
}

export function resolveBillingCoverage(entry: CoverageEntry, order?: PeriodDates, assignmentEntryCount = 1) {
  const month = monthRange(entry.month);
  const contract = savedRange(order);
  const recorded = savedRange(entry);
  const contractMonth = contract && intersectDates(month, contract);
  const monthlyCoverage = (recorded && intersectDates(recorded, month)) ?? contractMonth ?? month;
  if (entry.billingCoverage === "month") return { basis: "month", dates: monthlyCoverage } as const;
  if (entry.billingCoverage === "po" && contract) return { basis: "po", dates: contract } as const;
  if (recorded && recorded.start.slice(0, 7) !== recorded.end.slice(0, 7))
    return { basis: "po", dates: recorded } as const;

  // Old PO forms could store an entire assignment against its first month.
  // Infer that only for an unmarked, single bill that exceeds its month's capacity.
  if (!entry.billingCoverage && assignmentEntryCount === 1 && contractMonth && contract &&
      contract.start.slice(0, 7) !== contract.end.slice(0, 7) &&
      Math.max(entry.workedDays, entry.billedDays, entry.unbilledDays ?? 0) >
        poPeriodDays(monthlyCoverage.start, monthlyCoverage.end)!) {
    return { basis: "po", dates: contract } as const;
  }
  return { basis: "month", dates: monthlyCoverage } as const;
}
