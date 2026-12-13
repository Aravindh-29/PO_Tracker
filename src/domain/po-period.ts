export function poPeriodDays(startDate: string, endDate: string): number | undefined {
  const start = Date.parse(startDate + "T00:00:00Z");
  const end = Date.parse(endDate + "T00:00:00Z");
  return end >= start ? (end - start) / 86_400_000 + 1 : undefined;
}
