import type { Measures } from "./dashboard-periods.ts";
import { collectPeriodEntries, type PeriodEntry } from "./period-entries.ts";
import type { PurchaseOrder } from "../server/types";

const resourceNames = new Intl.Collator("en-IN", { sensitivity: "base", numeric: true });

export type PoResourceDetail = Measures & {
  id: string;
  name: string;
  rate?: number;
  rateVaries: boolean;
  authorisedDays?: number;
  remarks: string[];
  estimated: boolean;
};

/** Aggregate the selected billing entries once per person. Assigned resources may have no billing yet. */
export function poResourceDetails(
  order: PurchaseOrder, entries: readonly PeriodEntry[], names: ReadonlyMap<string, string>,
  assignedIds: readonly string[] = order.resourceIds,
): PoResourceDetail[] {
  const groups = new Map<string, PeriodEntry[]>(assignedIds.map(id => [id, []]));
  const terms = new Map(order.resourceTerms.map(term => [term.resourceId, term]));
  for (const entry of entries) {
    const group = groups.get(entry.resourceId);
    if (group) group.push(entry);
    else groups.set(entry.resourceId, [entry]);
  }
  return Array.from(groups, ([id, records]) => {
    const rate = records.length ? records[0].rate : terms.get(id)?.billingRate;
    const rateVaries = records.some(entry => entry.rate !== rate);
    return {
      ...collectPeriodEntries(records), id, name: names.get(id) || "Unknown resource",
      rate: rateVaries ? undefined : rate, rateVaries, authorisedDays: order.authorisedDaysByResource[id],
      remarks: [...new Set(records.map(entry => entry.remark.trim()).filter(Boolean))],
      estimated: records.some(entry => !!entry.periodEstimate),
    };
  }).sort((a, b) => resourceNames.compare(a.name, b.name) || a.id.localeCompare(b.id));
}
