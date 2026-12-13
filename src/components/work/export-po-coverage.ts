import { coveredMonthsByYear, type PoMonthCoverage } from "../../domain/po-months.ts";
import type { RegisterExportData } from "./InrOrderTable";

export type PoCoverageContext = {
  number: string;
  company: string;
  resource: string;
  resourceId?: string;
  resources?: readonly { id: string }[];
  coverage: PoMonthCoverage;
};

export function poCoverageExportData(contexts: Iterable<PoCoverageContext>): RegisterExportData {
  const columns: RegisterExportData["columns"] = [
    { key: "number", label: "PO Number" }, { key: "company", label: "Company" }, { key: "resource", label: "Resource" },
    { key: "startDate", label: "PO start" }, { key: "endDate", label: "PO end" }, { key: "coverage", label: "Months Covered" },
  ];
  const records: RegisterExportData["records"] = [];
  const seen = new Set<string>();
  for (const { number, company, resource, resourceId, resources, coverage } of contexts) {
    const members = resourceId ? [resourceId] : resources?.map(person => person.id).sort();
    const identity = JSON.stringify([company, coverage.periods[0]?.orderId ?? number, members ?? resource]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const resourceCell = resource.length > 32_767 ? `See Resource breakdown for ${number}` : resource;

    function append(start: string | null, end: string | null, months: string[] = [], year = "") {
      const label = months.length ? months.join(", ") + " " + year : null;
      records.push({ hasUnbilled: false, cells: [number, company, resourceCell, start, end, label] });
    }
    const years = coveredMonthsByYear(coverage);
    if (coverage.periods.length <= 1) {
      const start = coverage.periods[0]?.start ?? null;
      const end = coverage.periods[0]?.end ?? null;
      if (!years.length) append(start, end);
      for (const { year, months } of years) append(start, end, months, year);
      continue;
    }

    // Legacy POs can have multiple dated entries plus billing months with no known PO dates.
    const undated = new Map(years.map(({ year, months }) => [year, new Set(months)]));
    for (const { start, end } of coverage.periods) {
      if (!start || !end) {
        if (start || end) append(start, end);
        continue;
      }
      const spans = [{ start: start.slice(0, 7), end: end.slice(0, 7) }];
      for (const { year, months } of coveredMonthsByYear({ spans })) {
        append(start, end, months, year);
        for (const month of months) undated.get(year)?.delete(month);
      }
    }
    for (const [year, months] of undated) {
      if (months.size) append(null, null, [...months], year);
    }
  }
  return { columns, records };
}
