import type { Company, Workspace } from "../server/types";
import { allocateProfit } from "./allocation.ts";
import { dashboardEntriesInScope } from "./dashboard.ts";
import { dashboardCoveredMonths, entryMeasures } from "./dashboard-periods.ts";
import { compareDates, dateRange, type DateFilterValue, type DateSort } from "./date-filter.ts";
import { projectPeriodEntry } from "./period-entries.ts";

export type SharingCompany = {
  company: Company;
  profit: number;
  allocated: number;
  unallocated: number;
  gap: number;
  entryCount: number;
  amounts: number[];
  date: string;
  estimated: boolean;
};

export function buildProfitSharing(data: Workspace, selectedCompany: string, date: DateFilterValue, sort: DateSort | "") {
  const range = dateRange(date);
  const companies = data.companies.filter(company => !selectedCompany || company.id === selectedCompany);
  const balances = new Map(companies.map(company => [company.id, { profitPaise: 0, gapHundredths: 0, count: 0, date: "", estimated: false }]));
  const dateOrder = sort || "newest";
  const availableMonths = new Set<string>();
  const source = { entries: [...data.entries, ...data.inrEntries], orders: [...data.orders, ...data.inrOrders] };

  for (const { entry, coverage } of dashboardEntriesInScope(source, { company: selectedCompany, scope: "Global", users: [] })) {
    const balance = balances.get(entry.companyId);
    if (!balance) continue;
    for (const month of dashboardCoveredMonths(coverage)) availableMonths.add(month);
    const selected = projectPeriodEntry(entry, coverage, date, range);
    if (!selected) continue;
    const dates = selected.periodEstimate ?? coverage;
    const boundary = dateOrder === "oldest" ? dates.start : dates.end;
    const measures = selected.periodEstimate?.measures ?? entryMeasures(entry);
    balance.count++;
    balance.estimated ||= !!selected.periodEstimate;
    balance.profitPaise += measures.profit;
    balance.gapHundredths += measures.gap;
    if (compareDates(boundary, balance.date, dateOrder) < 0) balance.date = boundary;
  }

  let netPaise = 0;
  let allocatedPaise = 0;
  let stakeholderCount = 0;
  let entryCount = 0;
  const rows: SharingCompany[] = companies.map(company => {
    const balance = balances.get(company.id)!;
    const profit = balance.profitPaise / 100;
    const amounts = allocateProfit(profit, company.shares.map(share => share.percentage));
    const assigned = amounts.reduce((sum, amount) => sum + Math.round(amount * 100), 0);
    netPaise += balance.profitPaise;
    allocatedPaise += assigned;
    stakeholderCount += company.shares.length;
    entryCount += balance.count;
    return {
      company, profit, allocated: assigned / 100, unallocated: (balance.profitPaise - assigned) / 100,
      gap: balance.gapHundredths / 100, entryCount: balance.count, amounts, date: balance.date, estimated: balance.estimated,
    };
  });
  if (sort) rows.sort((a, b) => compareDates(a.date, b.date, sort));
  return {
    companies: rows, netProfit: netPaise / 100, allocated: allocatedPaise / 100,
    unallocated: (netPaise - allocatedPaise) / 100, stakeholderCount, entryCount,
    availableMonths: [...availableMonths].sort(), estimated: rows.some(row => row.estimated),
  };
}
