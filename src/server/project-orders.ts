import type { PoolClient } from "pg";
import { z } from "zod";
import { MAX_BILLING_DAYS } from "../domain/finance";
import { resolveBillingCoverage, type CoverageEntry } from "../domain/billing-coverage";
import { HttpError } from "./http";

const id = z.string().uuid();
const name = z.string().trim().min(1).max(160);
const money = z.number().min(0).max(9999999999.99).multipleOf(0.01);
const days = z.number().min(0).max(MAX_BILLING_DAYS).multipleOf(0.01);
const date = z.iso.date().regex(/^[1-9]/);

// Both an individual billing save and a PO period correction use the recorded
// month. Outside the PO period the entry still represents its whole billing month.
const billingCoverage = `
  month_bounds AS (
    SELECT month, (month + interval '1 month - 1 day')::date AS month_end, po_start_date, po_end_date
    FROM order_months
  ), coverage AS (
    SELECT month,
      CASE WHEN month_end >= po_start_date AND month <= po_end_date
        THEN greatest(month,po_start_date) ELSE month END AS start_date,
      CASE WHEN month_end >= po_start_date AND month <= po_end_date
        THEN least(month_end,po_end_date) ELSE month_end END AS end_date
    FROM month_bounds
  )`;

export const projectMembership = z.object({ projectId: id, dailyCost: money });
export const project = z.object({
  action: z.literal("saveProject"),
  companyId: id,
  name,
});
export const projectBilling = z.object({
  action: z.literal("saveProjectBilling"),
  id,
  orderId: id,
  resourceId: id,
  month: z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/),
  billingCoverage: z.enum(["month", "po"]).optional(),
  rate: money.optional(),
  workedDays: days,
  billedDays: days,
  unbilledDays: days.optional(),
  expenses: money.default(0),
  bonus: money.default(0),
  bgv: money.default(0),
  remark: z.string().trim().max(2000).default(""),
  edit: z.boolean().default(false),
});

// A date correction or a second bill changes the evidence available for
// interpreting an older bill. Keep its previous meaning before that change.
async function keepLegacyCoverage(client: PoolClient, orderId: string, start: string, end: string, resourceId?: string) {
  const legacy = await client.query<CoverageEntry & { id: string; count: number }>(
    `SELECT id,month,"poStartDate","poEndDate","workedDays","billedDays","unbilledDays",count FROM (
      SELECT id,billing_coverage,to_char(month,'YYYY-MM') AS month,
        po_start_date::text AS "poStartDate",po_end_date::text AS "poEndDate",
        worked_days::float8 AS "workedDays",billed_days::float8 AS "billedDays",unbilled_days::float8 AS "unbilledDays",
        (count(*) OVER (PARTITION BY resource_id))::int AS count
      FROM entries WHERE order_id=$1 AND ($2::uuid IS NULL OR resource_id=$2)
    ) history WHERE billing_coverage IS NULL`, [orderId, resourceId ?? null],
  );
  if (!legacy.rows.length) return;
  const order = { poStartDate: start, poEndDate: end };
  await client.query(
    `UPDATE entries e SET billing_coverage=prior.basis
     FROM unnest($1::uuid[],$2::text[]) AS prior(id,basis) WHERE e.id=prior.id`,
    [legacy.rows.map(row => row.id), legacy.rows.map(row => resolveBillingCoverage(row, order, row.count).basis)],
  );
}
export const projectOrder = z.object({
  action: z.literal("saveProjectOrder"),
  id,
  companyId: id,
  projectId: id,
  number: name,
  location: z.string().trim().max(160),
  poStartDate: date,
  poEndDate: date,
  edit: z.boolean().default(false),
  resources: z.array(z.object({
    assignmentId: id.optional(), previousResourceId: id.optional(), resourceId: id,
    billingRate: money, authorisedDays: days.nullable().optional(),
  })).min(1).max(250),
  billingEntries: z.array(projectBilling.omit({ action: true, orderId: true })).max(250).default([]),
});

export async function saveProjectOrder(client: PoolClient, input: z.infer<typeof projectOrder>) {
  const { id, companyId, projectId, number, location, poStartDate, poEndDate, resources } = input;
  const resourceIds = resources.map(({ resourceId }) => resourceId);
  if (new Set(resourceIds).size !== resourceIds.length)
    throw new HttpError(400, "Choose each resource only once.");
  if (poEndDate < poStartDate)
    throw new HttpError(400, "PO end date must be on or after the start date.");

  if (!input.edit) {
    await client.query(
      `INSERT INTO orders(id,company_id,project_id,number,location,workflow,po_start_date,po_end_date)
      VALUES($1,$2,$3,$4,$5,'date-range',$6,$7) ON CONFLICT(id) DO NOTHING`,
      [id, companyId, projectId, number, location, poStartDate, poEndDate],
    );
  }
  const order = (await client.query<{
    company_id: string; project_id: string; number: string; location: string;
    start: string; finish: string;
  }>(
    `SELECT company_id,project_id,number,location,po_start_date::text AS start,po_end_date::text AS finish
     FROM orders WHERE id=$1 AND po_start_date IS NOT NULL FOR UPDATE`, [id],
  )).rows[0];
  if (!order) throw new HttpError(404, "This project purchase order is no longer available.");
  const companyChanged = order.company_id !== companyId;
  const projectChanged = order.project_id !== projectId;
  if (!input.edit && (companyChanged || projectChanged))
    throw new HttpError(409, "This purchase order belongs to a different company or project.");

  const existing = (await client.query<{ assignment_id: string; resource_id: string; billing_rate: string; daily_cost: string; authorised_days: number | null }>(
    "SELECT assignment_id,resource_id,billing_rate,daily_cost,authorised_days::float8 AS authorised_days FROM assignments WHERE order_id=$1", [id],
  )).rows;
  const existingByResource = new Map(existing.map((row) => [row.resource_id, row]));
  if (!input.edit && existing.length) {
    const sameResources = resources.length === existing.length && resources.every((line) => {
      const old = existingByResource.get(line.resourceId);
      return old && Number(old.billing_rate) === line.billingRate &&
        (line.authorisedDays === undefined || old.authorised_days === line.authorisedDays);
    });
    if (!sameResources || order.number !== number || order.location !== location ||
        order.start !== poStartDate || order.finish !== poEndDate)
      throw new HttpError(409, "This purchase order was already saved with different details.");
    return id;
  }
  const byAssignment = new Map(existing.map((row) => [row.assignment_id, row]));
  const claimedResources = new Set(resources.map((line) =>
    (line.assignmentId && byAssignment.get(line.assignmentId)?.resource_id) || line.previousResourceId
  ).filter(Boolean));
  const lines = resources.map((line) => {
    let source;
    if (line.assignmentId) source = byAssignment.get(line.assignmentId);
    else if (line.previousResourceId) source = existingByResource.get(line.previousResourceId);
    else if (!claimedResources.has(line.resourceId)) source = existingByResource.get(line.resourceId);
    const missingAssignment = !source && (line.assignmentId || line.previousResourceId);
    const conflictingReplacement = source && line.previousResourceId &&
      source.resource_id !== line.previousResourceId && source.resource_id !== line.resourceId;
    if (missingAssignment || conflictingReplacement)
      throw new HttpError(409, "This assignment has changed. Reopen the purchase order.");
    return { ...line, source, refreshCost: projectChanged || source?.resource_id !== line.resourceId };
  });
  const retained = lines.flatMap((line) => line.source ? [line.source.resource_id] : []);
  const retainedResources = new Set(retained);
  if (retainedResources.size !== retained.length)
    throw new HttpError(400, "Each existing PO assignment can be replaced only once.");
  const removed = existing.filter((row) => !retainedResources.has(row.resource_id)).map((row) => row.resource_id);
  if (removed.length) {
    const recorded = await client.query("SELECT 1 FROM entries WHERE order_id=$1 AND resource_id=ANY($2::uuid[]) LIMIT 1", [id, removed]);
    if (recorded.rowCount)
      throw new HttpError(409, "Choose a replacement for each resource with billing history.");
    await client.query("DELETE FROM assignments WHERE order_id=$1 AND resource_id=ANY($2::uuid[])", [id, removed]);
  }

  const newIds = lines.filter((line) => line.refreshCost).map((line) => line.resourceId);
  const memberships = await client.query<{ resource_id: string; daily_cost: string; archived: boolean }>(
    `SELECT rp.resource_id,rp.daily_cost,r.archived_at IS NOT NULL AS archived
     FROM resources r JOIN resource_projects rp ON rp.resource_id=r.id
     WHERE rp.project_id=$1 AND rp.resource_id=ANY($2::uuid[]) ORDER BY r.id FOR SHARE OF r,rp`,
    [projectId, newIds],
  );
  if (memberships.rows.some((row) => row.archived))
    throw new HttpError(409, "A deleted resource cannot be newly assigned to a purchase order.");
  if (memberships.rows.length !== newIds.length)
    throw new HttpError(400, "Each new resource must be assigned to the selected project.");
  const costs = new Map(memberships.rows.map((row) => [row.resource_id, row.daily_cost]));

  if (input.edit) {
    await client.query(
      "UPDATE orders SET number=$2,location=$3,po_start_date=$4,po_end_date=$5,company_id=$6,project_id=$7 WHERE id=$1",
      [id, number, location, poStartDate, poEndDate, companyId, projectId],
    );
    if (order.start !== poStartDate || order.finish !== poEndDate) {
      await keepLegacyCoverage(client, id, order.start, order.finish);
      await client.query(
        `WITH order_months AS (
           SELECT DISTINCT month, $2::date AS po_start_date, $3::date AS po_end_date FROM entries WHERE order_id=$1
         ), ${billingCoverage}
         UPDATE entries e SET po_start_date=c.start_date,po_end_date=c.end_date
         FROM coverage c WHERE e.order_id=$1 AND e.month=c.month
           AND (e.po_start_date,e.po_end_date) IS DISTINCT FROM (c.start_date,c.end_date)`,
        [id, poStartDate, poEndDate],
      );
    }
  }
  const moved = lines.filter((line) => line.source && line.source.resource_id !== line.resourceId);
  if (moved.length) {
    // Stage both sides of a swap before assigning their final resource IDs.
    // The cascading FK moves every billing month with its original assignment.
    await client.query("SET CONSTRAINTS assignments_resource_id_fkey DEFERRED");
    const assignmentIds = moved.map((line) => line.source!.assignment_id);
    await client.query("UPDATE assignments SET resource_id=gen_random_uuid() WHERE order_id=$1 AND assignment_id=ANY($2::uuid[])", [id, assignmentIds]);
    await client.query(
      `UPDATE assignments a SET resource_id=m.resource_id
       FROM unnest($2::uuid[],$3::uuid[]) m(assignment_id,resource_id)
       WHERE a.order_id=$1 AND a.assignment_id=m.assignment_id`,
      [id, assignmentIds, moved.map((line) => line.resourceId)],
    );
    await client.query("SET CONSTRAINTS assignments_resource_id_fkey IMMEDIATE");
  }
  const dailyCosts = lines.map((line) => line.refreshCost ? costs.get(line.resourceId) : line.source!.daily_cost);
  await client.query(
    `INSERT INTO assignments(order_id,company_id,resource_id,billing_rate,daily_cost,authorised_days)
     SELECT $1,$2,* FROM unnest($3::uuid[],$4::numeric[],$5::numeric[],$6::numeric[])
     ON CONFLICT(order_id,resource_id) DO UPDATE
     SET billing_rate=EXCLUDED.billing_rate,daily_cost=EXCLUDED.daily_cost,authorised_days=EXCLUDED.authorised_days`,
    [id, companyId, resourceIds, lines.map((line) => line.billingRate), dailyCosts,
      lines.map((line) => line.authorisedDays === undefined ? line.source?.authorised_days ?? null : line.authorisedDays)],
  );
  if (input.edit) {
    await client.query(
      `UPDATE entries e SET
         rate=CASE WHEN t.change_rate THEN a.billing_rate ELSE e.rate END,
         cost_per_day=CASE WHEN t.change_cost THEN a.daily_cost ELSE e.cost_per_day END,
         tax_rate=CASE WHEN $5 THEN c.tax_rate ELSE e.tax_rate END
       FROM unnest($2::uuid[],$3::boolean[],$4::boolean[]) t(resource_id,change_rate,change_cost)
       JOIN assignments a ON a.order_id=$1 AND a.resource_id=t.resource_id
       JOIN companies c ON c.id=a.company_id
       WHERE e.order_id=$1 AND e.resource_id=t.resource_id AND (t.change_rate OR t.change_cost OR $5)`,
      [id, resourceIds, lines.map((line) => !!line.source && Number(line.source.billing_rate) !== line.billingRate),
        lines.map((line) => line.refreshCost), companyChanged],
    );
  }
  for (const entry of input.billingEntries)
    await saveProjectBilling(client, { ...entry, action: "saveProjectBilling", orderId: id });
  return id;
}

export async function saveProjectBilling(client: PoolClient, input: z.infer<typeof projectBilling>) {
  const { id, orderId, resourceId, month, workedDays, billedDays, unbilledDays, expenses, bonus, bgv, remark } = input;
  const monthStart = month + "-01";
  const order = await client.query<{ start: string; finish: string }>(
    "SELECT po_start_date::text AS start,po_end_date::text AS finish FROM orders WHERE id=$1 AND po_start_date IS NOT NULL FOR UPDATE", [orderId],
  );
  if (!order.rowCount) throw new HttpError(404, "This project purchase order is no longer available.");
  const terms = (await client.query<{
    start: string; finish: string;
    billing_rate: string; daily_cost: string; tax_rate: string; archived: boolean;
  }>(
    `WITH order_months AS (
       SELECT $3::date AS month,po_start_date,po_end_date FROM orders WHERE id=$1
     ), ${billingCoverage}
     SELECT coverage.start_date::text AS start,coverage.end_date::text AS finish,
       a.billing_rate,a.daily_cost,c.tax_rate,r.archived_at IS NOT NULL AS archived
     FROM assignments a JOIN companies c ON c.id=a.company_id JOIN resources r ON r.id=a.resource_id
     CROSS JOIN coverage
     WHERE a.order_id=$1 AND a.resource_id=$2 FOR SHARE OF r`, [orderId, resourceId, monthStart],
  )).rows[0];
  if (!terms) throw new HttpError(400, "Select a resource assigned to this purchase order.");
  const previous = (await client.query<{ order_id: string; resource_id: string; month: string }>(
    "SELECT order_id,resource_id,to_char(month,'YYYY-MM') AS month FROM entries WHERE id=$1", [id],
  )).rows[0];
  if (previous && (previous.order_id !== orderId || previous.resource_id !== resourceId || (!input.edit && previous.month !== month)))
    throw new HttpError(409, "This billing entry already belongs to a different order, resource or month.");
  if (input.edit && !previous)
    throw new HttpError(404, "This billing entry is no longer available.");
  if (terms.archived && !previous)
    throw new HttpError(409, "A deleted resource cannot receive a new billing entry.");
  const duplicate = await client.query(
    "SELECT 1 FROM entries WHERE order_id=$1 AND resource_id=$2 AND month=$3 AND id<>$4",
    [orderId, resourceId, monthStart, id],
  );
  if (duplicate.rowCount)
    throw new HttpError(409, "This resource already has a billing entry for this month.");
  await keepLegacyCoverage(client, orderId, order.rows[0].start, order.rows[0].finish, resourceId);
  const saved = await client.query(
    `INSERT INTO entries(id,order_id,resource_id,month,rate,cost_per_day,tax_rate,worked_days,billed_days,expenses,bonus,bgv,remark,po_start_date,po_end_date,unbilled_days,billing_coverage)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,coalesce($19::text,'month'))
     ON CONFLICT(id) DO UPDATE SET month=EXCLUDED.month,rate=coalesce($17::numeric,entries.rate),
       worked_days=EXCLUDED.worked_days,billed_days=EXCLUDED.billed_days,
       expenses=EXCLUDED.expenses,bonus=EXCLUDED.bonus,bgv=EXCLUDED.bgv,remark=EXCLUDED.remark,
       unbilled_days=coalesce(EXCLUDED.unbilled_days,entries.unbilled_days),
       po_start_date=EXCLUDED.po_start_date,po_end_date=EXCLUDED.po_end_date,
       billing_coverage=coalesce($19::text,entries.billing_coverage)
     WHERE entries.order_id=EXCLUDED.order_id AND entries.resource_id=EXCLUDED.resource_id AND ($18::boolean OR entries.month=EXCLUDED.month)
     RETURNING id`,
    [id, orderId, resourceId, monthStart, input.rate ?? terms.billing_rate, terms.daily_cost, terms.tax_rate,
      workedDays, billedDays, expenses, bonus, bgv, remark,
      terms.start, terms.finish, unbilledDays, input.rate ?? null, input.edit, input.billingCoverage ?? null],
  );
  if (!saved.rowCount) throw new HttpError(409, "This billing entry was saved elsewhere.");
  return id;
}
