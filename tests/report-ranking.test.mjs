import assert from 'node:assert/strict';
import test from 'node:test';
import { rankReportGroups } from '../src/domain/report-ranking.ts';

const group = (name, revenue, unbilled) => ({ id: name, name, revenue, unbilled });

test('PO exposure includes only positive gaps and reconciles the top five with Other POs', () => {
  const groups = [group('fully billed', 450, 0), group('small A', 0, 0.1), group('small B', 0, 0.2),
    ...Array.from({ length: 5 }, (_, i) => group(`PO ${i}`, 10, i + 1))];
  const ranked = rankReportGroups(groups, 'unbilled');
  assert.deepEqual(ranked.top.map(row => row.name), ['PO 4', 'PO 3', 'PO 2', 'PO 1', 'PO 0']);
  assert.equal(ranked.count, 7);
  assert.deepEqual(ranked.other, { count: 2, revenue: 0, unbilled: 0.3 });
  assert.equal(groups[0].id, 'fully billed');
  assert.equal(rankReportGroups([groups[0]], 'unbilled').count, 0);
  assert.equal(rankReportGroups([], 'total').top.length, 0);
});

test('large company and resource rankings preserve all billed and unbilled value', () => {
  const groups = Array.from({ length: 1500 }, (_, i) => group(`Group ${i}`, 12.31, 3.05));
  groups.push(group('higher combined value', 14, 3));
  const ranked = rankReportGroups(groups, 'total');
  assert.equal(ranked.top.length, 5);
  assert.equal(ranked.top[0].name, 'higher combined value');
  assert.equal(ranked.other.count, 1496);
  assert.equal(ranked.other.revenue, 18415.76);
  assert.equal(ranked.other.unbilled, 4562.8);
});
