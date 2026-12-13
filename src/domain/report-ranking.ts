type ReportGroup = { id: string; name: string; revenue: number; unbilled: number };

export function rankReportGroups(groups: readonly ReportGroup[], metric: "unbilled" | "total") {
  const value = (row: ReportGroup) => Math.round(row.unbilled * 100) + (metric === "unbilled" ? 0 : Math.round(row.revenue * 100));
  const ranked = groups.filter(row => metric === "total" || row.unbilled > 0)
    .sort((a, b) => value(b) - value(a) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const top = ranked.slice(0, 5);
  let billedPaise = 0;
  let unbilledPaise = 0;
  for (let i = top.length; i < ranked.length; i++) {
    billedPaise += Math.round(ranked[i].revenue * 100);
    unbilledPaise += Math.round(ranked[i].unbilled * 100);
  }
  return {
    top,
    count: ranked.length,
    other: { count: ranked.length - top.length, revenue: billedPaise / 100, unbilled: unbilledPaise / 100 },
  };
}
