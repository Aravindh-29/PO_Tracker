export type DateMode = "all" | "year" | "month" | "custom" | "this-year" | "last-month";
export type DateSort = "oldest" | "newest";
export type DateFilterValue = {
  mode: DateMode;
  year: string;
  months: string[];
  start: string;
  end: string;
};
export type DateRange = { start: string; end: string };

const calendarDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Singapore", year: "numeric", month: "2-digit", day: "2-digit" });
const shortMonth = new Intl.DateTimeFormat("en-SG", { month: "short", year: "numeric", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const dateLabel = (date: string) => shortDate.format(new Date(date));
export const monthLabel = (month: string) =>
  month ? shortMonth.format(new Date(month.slice(0, 7) + "-01T12:00:00Z")) : "—";
export const todayDate = (now = new Date()) => calendarDate.format(now);

export function poCreationDate(timestamp: string | null): string | undefined {
  return timestamp ? calendarDate.format(new Date(timestamp)) : undefined;
}

export function monthRange(month: string): DateRange {
  const monthEnd = new Date(`${month}-01T00:00:00Z`);
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
  return { start: `${month}-01`, end: monthEnd.toISOString().slice(0, 10) };
}

export function initialDateFilter(year = todayDate().slice(0, 4)): DateFilterValue {
  const today = todayDate();
  const { start, end } = monthRange(today.slice(0, 7));
  return { mode: "all", year, months: [today.slice(5, 7)], start, end };
}

export function dateRange(filter: DateFilterValue, today = todayDate()): DateRange | null | undefined {
  const { mode, year, months, start, end } = filter;
  if (mode === "all") return undefined;
  if (mode === "custom") return start && end && start <= end ? { start, end } : null;
  if (mode === "last-month") {
    const previous = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    previous.setUTCDate(0);
    return { start: `${previous.toISOString().slice(0, 7)}-01`, end: previous.toISOString().slice(0, 10) };
  }
  if (mode === "month" && months.length === 1) return monthRange(`${year}-${months[0]}`);
  const selectedYear = mode === "this-year" ? today.slice(0, 4) : year;
  return { start: `${selectedYear}-01-01`, end: `${selectedYear}-12-31` };
}

export function matchesDate(range: DateRange | null | undefined, start?: string | null, end = start) {
  return range === undefined || (!!range && !!start && !!end && start <= range.end && end >= range.start);
}

export function matchesMonth(filter: DateFilterValue, range: DateRange | null | undefined, month: string) {
  return (range === undefined || (!!range && month >= range.start.slice(0, 7) && month <= range.end.slice(0, 7))) &&
    (filter.mode !== "month" || !filter.months.length || filter.months.includes(month.slice(5, 7)));
}

export function compareDates(a: string, b: string, sort: DateSort) {
  if (!a || !b) return Number(!a) - Number(!b);
  return sort === "newest" ? b.localeCompare(a) : a.localeCompare(b);
}

export function dateBoundary(dates: readonly string[], sort: DateSort) {
  return dates.reduce((boundary, date) => compareDates(date, boundary, sort) < 0 ? date : boundary, "");
}
