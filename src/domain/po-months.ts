type Period = { poStartDate?: string | null; poEndDate?: string | null };
type OrderPeriod = Period & { id?: string; number?: string };
type BillingPeriod = Period & { month: string };
type MonthSpan = { start: string; end: string };

export type PoCoveragePeriod = {
  orderId?: string;
  poNumber?: string;
  start: string | null;
  end: string | null;
};

export type PoMonthCoverage = {
  spans: MonthSpan[];
  periods: PoCoveragePeriod[];
  first: string;
  last: string;
  count: number;
  label: string;
  exportLabel: string;
};

export const shortMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

function monthIndex(month: string) {
  return Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1;
}

function exactDate(value?: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

function recordedPeriod(order: OrderPeriod, source: Period): PoCoveragePeriod {
  const start = exactDate(source.poStartDate);
  const end = exactDate(source.poEndDate);
  const reversed = !!(start && end && start > end);
  return { orderId: order.id, poNumber: order.number, start: reversed ? null : start, end: reversed ? null : end };
}

function monthSpan({ start, end }: PoCoveragePeriod): MonthSpan | undefined {
  if (start && end) return { start: start.slice(0, 7), end: end.slice(0, 7) };
}

function spanLabel({ start, end }: MonthSpan) {
  const firstMonth = shortMonths[Number(start.slice(5)) - 1];
  const lastMonth = shortMonths[Number(end.slice(5)) - 1];
  const firstYear = start.slice(0, 4);
  const lastYear = end.slice(0, 4);
  if (start === end) return firstMonth + " " + firstYear;
  return firstMonth + (firstYear === lastYear ? "" : " " + firstYear) + "–" + lastMonth + " " + lastYear;
}

export function coveredMonthsByYear({ spans }: Pick<PoMonthCoverage, "spans">) {
  const years = new Map<string, string[]>();
  for (const span of spans) {
    const end = monthIndex(span.end);
    for (let index = monthIndex(span.start); index <= end; index++) {
      const year = String(Math.floor(index / 12));
      if (!years.has(year)) years.set(year, []);
      years.get(year)!.push(shortMonths[index % 12]);
    }
  }
  return Array.from(years, ([year, months]) => ({ year, months }));
}

function describeCoverage(monthSpans: MonthSpan[], recorded: PoCoveragePeriod[]): PoMonthCoverage {
  const spans: MonthSpan[] = [];
  for (const period of monthSpans.sort((a, b) => a.start.localeCompare(b.start))) {
    const previous = spans.at(-1);
    if (previous && monthIndex(period.start) <= monthIndex(previous.end) + 1) {
      if (period.end > previous.end) previous.end = period.end;
    } else {
      spans.push({ ...period });
    }
  }
  const count = spans.reduce((sum, span) => sum + monthIndex(span.end) - monthIndex(span.start) + 1, 0);
  const exportLabel = count <= 3
    ? coveredMonthsByYear({ spans }).map(({ year, months }) => months.join(", ") + " " + year).join(", ")
    : spans.map(spanLabel).join(", ");
  const first = spans[0]?.start ?? "";
  const last = spans.at(-1)?.end ?? "";
  const label = count > 3 ? spanLabel({ start: first, end: last }) : exportLabel;
  const unique = new Map<string, PoCoveragePeriod>();
  for (const period of recorded) {
    const key = JSON.stringify([period.orderId ?? period.poNumber, period.start, period.end]);
    unique.set(key, period);
  }
  const periods = [...unique.values()].sort((a, b) =>
    (a.start ?? a.end ?? "unknown").localeCompare(b.start ?? b.end ?? "unknown") ||
    (a.poNumber ?? "").localeCompare(b.poNumber ?? "") || (a.end ?? "").localeCompare(b.end ?? ""));
  return { spans, periods, first, last, count, label, exportLabel };
}

export function poMonthCoverage(order: OrderPeriod, entries: readonly BillingPeriod[]): PoMonthCoverage {
  const contract = recordedPeriod(order, order);
  const term = monthSpan(contract);
  if (term) return describeCoverage([term], [contract]);
  const spans: MonthSpan[] = [];
  const periods: PoCoveragePeriod[] = [];
  if (contract.start || contract.end) periods.push(contract);
  for (const entry of entries) {
    const period = recordedPeriod(order, entry);
    const span = monthSpan(period);
    if (span) spans.push(span);
    else if (monthPattern.test(entry.month)) spans.push({ start: entry.month, end: entry.month });
    if (period.start || period.end) periods.push(period);
  }
  return describeCoverage(spans, periods.length ? periods : [contract]);
}

export function combinedPoCoverage(coverages: readonly PoMonthCoverage[]): PoMonthCoverage {
  return describeCoverage(coverages.flatMap(({ spans }) => spans), coverages.flatMap(({ periods }) => periods));
}

/** Show the posted billing months alongside the original PO dates, including gaps between entries. */
export function billingMonthCoverage(entries: readonly BillingPeriod[], periods: PoCoveragePeriod[]): PoMonthCoverage {
  const months = new Set(entries.map(entry => entry.month).filter(month => monthPattern.test(month)));
  return describeCoverage(Array.from(months, month => ({ start: month, end: month })), periods);
}

export function poCoverageByOrder(
  orders: readonly (OrderPeriod & { id: string })[],
  entries: readonly (BillingPeriod & { orderId: string })[],
) {
  const entriesByOrder = new Map<string, BillingPeriod[]>();
  for (const entry of entries) {
    const group = entriesByOrder.get(entry.orderId);
    if (group) group.push(entry);
    else entriesByOrder.set(entry.orderId, [entry]);
  }
  return new Map(orders.map((order) => [order.id, poMonthCoverage(order, entriesByOrder.get(order.id) ?? [])]));
}
