import assert from "node:assert/strict";
import test from "node:test";
import { poCoverageExportData } from "../src/components/work/export-po-coverage.ts";
import { poMonthCoverage } from "../src/domain/po-months.ts";

const context = { company: "Client", resource: "Alex", resourceId: "resource1", number: "PO-100" };

test("coverage worksheet lists exact dates and every month across years, once per PO and resource", () => {
  const coverage = poMonthCoverage({ id: "one", poStartDate: "2026-11-22", poEndDate: "2027-02-03" }, []);
  const sameOrder = { ...context, coverage };
  const anotherOrder = { ...context, coverage: poMonthCoverage({ id: "two", poStartDate: "2026-04-01", poEndDate: "2026-04-01" }, []) };
  const cells = poCoverageExportData([sameOrder, sameOrder, anotherOrder]).records.map(row => row.cells.slice(3));
  assert.deepEqual(cells, [
    ["2026-11-22", "2027-02-03", "Nov, Dec 2026"],
    ["2026-11-22", "2027-02-03", "Jan, Feb 2027"],
    ["2026-04-01", "2026-04-01", "Apr 2026"],
  ]);
});

test("a legacy PO keeps separate start/end pairs, missing months and month-only entries", () => {
  const coverage = poMonthCoverage({ id: "legacy" }, [
    { month: "2026-01", poStartDate: "2026-01-05", poEndDate: "2026-01-18" },
    { month: "2026-03", poStartDate: "2026-03-29", poEndDate: "2026-04-07" },
    { month: "2026-07" },
  ]);
  assert.deepEqual(poCoverageExportData([{ ...context, coverage }]).records.map(row => row.cells.slice(3)), [
    ["2026-01-05", "2026-01-18", "Jan 2026"],
    ["2026-03-29", "2026-04-07", "Mar, Apr 2026"],
    [null, null, "Jul 2026"],
  ]);
});

test("oversized resource lists refer to the PO breakdown and are deduplicated by member IDs", () => {
  const coverage = poMonthCoverage({ id: "one", poStartDate: "2026-03-01", poEndDate: "2026-03-31" }, []);
  const resources = Array.from({ length: 250 }, (_, i) => ({ id: String(i), name: String(i).padEnd(160, "x") }));
  const group = { ...context, resourceId: undefined, coverage, resources, resource: resources.map(r => r.name).join(", ") };
  const otherMembers = resources.map(r => ({ ...r, id: r.id + "a" }));
  const data = poCoverageExportData([group, { ...group, resources: [...resources].reverse() }, { ...group, resources: otherMembers }]);
  assert.deepEqual(data.records.map(row => row.cells[2]), ["See Resource breakdown for PO-100", "See Resource breakdown for PO-100"]);
});
