import type { PoolClient, QueryResult } from "pg";
import { z } from "zod";
import { MAX_BILLING_DAYS } from "../domain/finance";
import { HttpError } from "./http";
import { requireActor } from "./auth";
import { transaction } from "./db";
import type { Actor } from "./types";
import { updateProfitShares } from "./profit-shares";
import {
  project, projectBilling, projectMembership, projectOrder, saveProjectBilling, saveProjectOrder,
} from "./project-orders";
import {
  deleteCompany,
  deleteDocument,
  deleteEntry,
  deleteOrder,
  deleteProfitShare,
  deleteResource,
  removeWorkspaceRecord,
} from "./deletions";

const id = z.string().uuid();
const name = z.string().trim().min(1).max(160);
const money = z.number().min(0).max(9999999999.99).multipleOf(0.01);
const percent = z.number().min(0).max(100).multipleOf(0.01);
const days = z.number().min(0).max(MAX_BILLING_DAYS).multipleOf(0.01);
const entry = z.object({
  action: z.literal("saveEntry"),
  id: id.optional(),
  orderId: id,
  resourceId: id,
  month: z.string().regex(/^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/),
  rate: money,
  workedDays: days,
  billedDays: days,
  unbilledDays: days.optional(),
  costPerDay: money.optional(),
  expenses: money.default(0),
  bonus: money.default(0),
  bgv: money.default(0),
  remark: z.string().trim().max(2000).default(""),
});
const company = z.object({
  action: z.literal("saveCompany"),
  id: id.optional(),
  name: name.optional(),
  location: z.string().trim().max(160).optional(),
  costPerDay: money.optional(),
  taxRate: percent.optional(),
}).refine((input) => input.id || input.name, "Enter a company name.");
const profitShares = z.object({
  action: z.literal("saveProfitShares"),
  companyId: id,
  shares: z.array(z.object({ id, name, percentage: percent })),
});
const resource = z.object({
  action: z.literal("saveResource"),
  id: id.optional(),
  name,
  companyId: id,
  costOverride: money.nullable().optional(),
  projectAssignments: z.array(projectMembership).max(250).optional(),
});
const resourceRates = z.object({
  action: z.literal("saveResourceRates"),
  id,
  companyId: id,
  costOverride: money.nullable(),
});
const order = z.object({
  action: z.literal("saveOrder"),
  id: id.optional(),
  number: name,
  companyId: id,
  resourceIds: z.array(id).max(1000),
});
const date = z.iso.date().regex(/^[1-9]/);
const inrOrder = entry.omit({ action: true, id: true, month: true }).extend({
  action: z.literal("saveInrOrder"),
  entryId: id,
  location: z.string().trim().max(160).optional(),
  projectId: id.nullable().optional(),
  authorisedDays: days.nullable().optional(),
  poStartDate: date,
  poEndDate: date,
  edit: z.boolean().default(false),
  create: z.object({ companyId: id, number: name }).optional(),
});
const mutation = z.discriminatedUnion("action", [
  entry,
  company,
  profitShares,
  resource,
  resourceRates,
  project,
  projectOrder,
  projectBilling,
  order,
  inrOrder,
  deleteCompany,
  deleteResource,
  deleteOrder,
  deleteEntry,
  deleteDocument,
  deleteProfitShare,
]);

function changed(result: QueryResult) {
  if (!result.rowCount)
    throw new HttpError(404, "This record is no longer available.");
  return result.rows[0].id as string;
}

async function saveCompany(client: PoolClient, input: z.infer<typeof company>) {
  const values = [input.name, input.costPerDay, input.taxRate, input.location];
  if (input.id)
    return changed(
      await client.query(
        `UPDATE companies SET name=coalesce($1,name),inr_cost_per_day=coalesce($2,inr_cost_per_day),
          tax_rate=coalesce($3,tax_rate),location=coalesce($4,location) WHERE id=$5 RETURNING id`,
        [...values, input.id],
      ),
    );
  const companyId = changed(
    await client.query(
      `INSERT INTO companies(name,inr_cost_per_day,tax_rate,location)
       VALUES ($1,coalesce($2::numeric,0),coalesce($3::numeric,30),coalesce($4,'')) RETURNING id`,
      values,
    ),
  );
  await client.query(
    `INSERT INTO company_profit_shares(company_id,name,percentage,position)
     VALUES ($1,'Share 1',30,1),($1,'Share 2',40,2),($1,'Share 3',30,3)`,
    [companyId],
  );
  return companyId;
}

async function saveResource(
  client: PoolClient,
  input: z.infer<typeof resource>,
) {
  const values = [input.name, input.companyId, input.costOverride];
  if (input.id && !input.projectAssignments) {
    const conflicts = await client.query(
      `SELECT 1 FROM assignments a JOIN orders o ON o.id=a.order_id
       WHERE a.resource_id=$1 AND a.company_id<>$2 AND o.po_start_date IS NULL LIMIT 1`,
      [input.id, input.companyId],
    );
    if (conflicts.rowCount)
      throw new HttpError(409, "This resource has existing orders at its original company.");
  }
  const resourceId = input.id
    ? changed(
      await client.query(
        `UPDATE resources SET name=$1,company_id=CASE WHEN $6::boolean THEN company_id ELSE $2 END,
          inr_cost_override=CASE WHEN $5::boolean THEN $3::numeric ELSE inr_cost_override END
         WHERE id=$4 AND archived_at IS NULL RETURNING id`,
        [...values, input.id, input.costOverride !== undefined, input.projectAssignments !== undefined],
      ),
    )
    : changed(
    await client.query(
      "INSERT INTO resources(name,company_id,inr_cost_override) VALUES ($1,$2,$3) RETURNING id",
      values,
    ),
    );
  if (input.projectAssignments) {
    const projectIds = input.projectAssignments.map((assignment) => assignment.projectId);
    if (new Set(projectIds).size !== projectIds.length)
      throw new HttpError(400, "Choose each project only once.");
    if (!input.id) {
      const home = await client.query("SELECT 1 FROM projects WHERE id=ANY($1::uuid[]) AND company_id=$2", [projectIds, input.companyId]);
      if (!home.rowCount) throw new HttpError(400, "Choose at least one project for the resource.");
    }
    await client.query("DELETE FROM resource_projects WHERE resource_id=$1 AND NOT(project_id=ANY($2::uuid[]))", [resourceId, projectIds]);
    await client.query(
      `INSERT INTO resource_projects(resource_id,project_id,daily_cost)
       SELECT $1,* FROM unnest($2::uuid[],$3::numeric[])
       ON CONFLICT(resource_id,project_id) DO UPDATE SET daily_cost=EXCLUDED.daily_cost`,
      [resourceId, projectIds, input.projectAssignments.map((assignment) => assignment.dailyCost)],
    );
  }
  return resourceId;
}

async function saveOrder(client: PoolClient, input: z.infer<typeof order>) {
  const values = [input.number, input.companyId];
  const orderId = input.id
    ? changed(
        await client.query(
          "UPDATE orders SET number=$1,company_id=$2 WHERE id=$3 AND workflow='monthly' RETURNING id",
          [...values, input.id],
        ),
      )
    : changed(
        await client.query(
          "INSERT INTO orders(number,company_id) VALUES($1,$2) RETURNING id",
          values,
        ),
      );
  const resourceIds = [...new Set(input.resourceIds)];
  const eligible = await client.query<{ newly_archived_assignment: boolean }>(
    `SELECT r.archived_at IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM assignments a WHERE a.order_id=$3 AND a.resource_id=r.id
     ) AS newly_archived_assignment
     FROM resources r WHERE r.company_id=$1 AND r.id=ANY($2::uuid[]) ORDER BY r.id FOR SHARE OF r`,
    [input.companyId, resourceIds, orderId],
  );
  if (eligible.rows.some((row) => row.newly_archived_assignment))
    throw new HttpError(409, "A deleted resource cannot be newly assigned to a purchase order.");
  if (eligible.rows.length !== resourceIds.length)
    throw new HttpError(400, "Choose resources from the purchase order company.");
  await client.query(
    "DELETE FROM assignments WHERE order_id=$1 AND NOT(resource_id=ANY($2::uuid[]))",
    [orderId, resourceIds],
  );
  await client.query(
    "INSERT INTO assignments(order_id,company_id,resource_id) SELECT $1,$2,unnest($3::uuid[]) ON CONFLICT DO NOTHING",
    [orderId, input.companyId, resourceIds],
  );
  return orderId;
}

async function saveEntry(client: PoolClient, input: z.infer<typeof entry>) {
  const assignment = await client.query(
    `
    SELECT coalesce(r.inr_cost_override,c.inr_cost_per_day) AS cost,c.tax_rate AS tax,
      r.archived_at IS NOT NULL AS archived
    FROM assignments a JOIN resources r ON r.id=a.resource_id JOIN companies c ON c.id=a.company_id
    JOIN orders o ON o.id=a.order_id
    WHERE a.order_id=$1 AND a.resource_id=$2 AND o.workflow='monthly' FOR SHARE OF a,r,c`,
    [input.orderId, input.resourceId],
  );
  if (!assignment.rowCount)
    throw new HttpError(
      400,
      "Select a resource assigned to this purchase order.",
    );
  let cost = assignment.rows[0].cost;
  let tax = assignment.rows[0].tax;
  let sameAssignment = false;
  if (input.id) {
    const previous = await client.query(
      `SELECT e.order_id,e.resource_id,e.cost_per_day,e.tax_rate FROM entries e
        JOIN orders o ON o.id=e.order_id WHERE e.id=$1 AND o.workflow='monthly' FOR UPDATE OF e`,
      [input.id],
    );
    if (!previous.rowCount)
      throw new HttpError(404, "This billing entry is no longer available.");
    const old = previous.rows[0];
    sameAssignment = old.order_id === input.orderId && old.resource_id === input.resourceId;
    if (sameAssignment) {
      cost = old.cost_per_day;
      tax = old.tax_rate;
    }
  }
  if (assignment.rows[0].archived && !sameAssignment)
    throw new HttpError(409, "A deleted resource cannot receive a new billing entry.");
  const args = [
    input.orderId,
    input.resourceId,
    input.month + "-01",
    input.rate,
    input.workedDays,
    input.billedDays,
    input.costPerDay ?? cost,
    tax,
    input.expenses,
    input.bonus,
    input.bgv,
    input.remark,
    input.unbilledDays,
  ];
  if (input.id)
    return changed(
      await client.query(
        `
    UPDATE entries SET order_id=$1,resource_id=$2,month=$3,rate=$4,worked_days=$5,billed_days=$6,cost_per_day=$7,tax_rate=$8,
      expenses=$9,bonus=$10,bgv=$11,remark=$12,unbilled_days=coalesce($13,unbilled_days) WHERE id=$14 RETURNING id`,
        [...args, input.id],
      ),
    );
  return changed(
    await client.query(
      `
    INSERT INTO entries(order_id,resource_id,month,rate,worked_days,billed_days,cost_per_day,tax_rate,expenses,bonus,bgv,remark,unbilled_days)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      args,
    ),
  );
}

async function saveInrOrder(
  client: PoolClient,
  input: z.infer<typeof inrOrder>,
) {
  const start = Date.parse(input.poStartDate);
  const end = Date.parse(input.poEndDate);
  if (end < start)
    throw new HttpError(400, "PO end date must be on or after the start date.");

  if (input.create) {
    await client.query(
      `INSERT INTO orders(id,company_id,number,workflow,location) VALUES($1,$2,$3,'date-range',$4)
       ON CONFLICT (id) DO NOTHING`,
      [input.orderId, input.create.companyId, input.create.number, input.location || null],
    );
  }
  const order = await client.query<{ company_id: string; number: string }>(
    "SELECT company_id,number FROM orders WHERE id=$1 AND workflow='date-range' AND po_start_date IS NULL FOR UPDATE",
    [input.orderId],
  );
  const current = order.rows[0];
  if (!current)
    throw new HttpError(404, "This INR purchase order is no longer available.");
  if (
    input.create &&
    (input.create.companyId !== current.company_id ||
      input.create.number !== current.number)
  )
    throw new HttpError(
      409,
      "This purchase order was already saved with different details.",
    );
  const existing = await client.query<{ id: string; resource_id: string }>(
    "SELECT id,resource_id FROM entries WHERE order_id=$1 FOR UPDATE",
    [input.orderId],
  );
  const previous = existing.rows.find((entry) => entry.id === input.entryId);
  if (input.edit && !previous)
    throw new HttpError(404, "This resource entry is no longer available.");
  if (
    previous?.resource_id !== input.resourceId &&
    existing.rows.some((entry) => entry.id !== input.entryId && entry.resource_id !== input.resourceId)
  ) {
    throw new HttpError(409, "This purchase order is already assigned to another resource.");
  }
  const rates = await client.query<{ cost: string; archived: boolean }>(
    `SELECT coalesce(r.inr_cost_override,c.inr_cost_per_day) AS cost,r.archived_at IS NOT NULL AS archived
     FROM resources r JOIN companies c ON c.id=r.company_id
     WHERE r.id=$1 AND c.id=$2 FOR SHARE OF r,c`,
    [input.resourceId, current.company_id],
  );
  if (!rates.rowCount)
    throw new HttpError(
      400,
      "Select a resource from the purchase order company.",
    );
  if (rates.rows[0].archived && previous?.resource_id !== input.resourceId)
    throw new HttpError(409, "A deleted resource cannot receive a new billing entry.");
  await client.query(
    `INSERT INTO assignments(order_id,company_id,resource_id,authorised_days) VALUES ($1,$2,$3,$4)
     ON CONFLICT (order_id,resource_id) DO UPDATE SET authorised_days=EXCLUDED.authorised_days WHERE $5`,
    [input.orderId, current.company_id, input.resourceId, input.authorisedDays, input.authorisedDays !== undefined],
  );
  const line = await client.query(
    `INSERT INTO entries(id,order_id,resource_id,month,rate,worked_days,billed_days,cost_per_day,tax_rate,expenses,bonus,bgv,remark,po_start_date,po_end_date,unbilled_days)
     VALUES($1,$2,$3,$4,$5,$6,$7,coalesce($8::numeric,$15::numeric),0,$9,$10,$11,$12,$13,$14,$16)
     ON CONFLICT (id) DO UPDATE SET resource_id=EXCLUDED.resource_id,month=EXCLUDED.month,
       rate=EXCLUDED.rate,worked_days=EXCLUDED.worked_days,billed_days=EXCLUDED.billed_days,
       cost_per_day=CASE WHEN entries.resource_id=EXCLUDED.resource_id THEN coalesce($8::numeric,entries.cost_per_day)
                         ELSE EXCLUDED.cost_per_day END,
       expenses=EXCLUDED.expenses,bonus=EXCLUDED.bonus,bgv=EXCLUDED.bgv,remark=EXCLUDED.remark,
       unbilled_days=coalesce(EXCLUDED.unbilled_days,entries.unbilled_days),
       po_start_date=EXCLUDED.po_start_date,po_end_date=EXCLUDED.po_end_date
     WHERE entries.order_id=EXCLUDED.order_id RETURNING id`,
    [
      input.entryId,
      input.orderId,
      input.resourceId,
      input.poStartDate.slice(0, 7) + "-01",
      input.rate,
      input.workedDays,
      input.billedDays,
      input.costPerDay,
      input.expenses,
      input.bonus,
      input.bgv,
      input.remark,
      input.poStartDate,
      input.poEndDate,
      rates.rows[0].cost,
      input.unbilledDays,
    ],
  );
  if (!line.rowCount)
    throw new HttpError(
      409,
      "This entry belongs to a different purchase order.",
    );
  if (input.edit && (input.location !== undefined || input.projectId !== undefined)) {
    await client.query(
      `UPDATE orders SET location=CASE WHEN $2 THEN $3 ELSE location END,
       project_id=CASE WHEN $4 THEN $5::uuid ELSE project_id END WHERE id=$1`,
      [input.orderId, input.location !== undefined, input.location || null,
        input.projectId !== undefined, input.projectId],
    );
  }
  await client.query(
    `DELETE FROM assignments a WHERE a.order_id=$1
      AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.order_id=a.order_id AND e.resource_id=a.resource_id)`,
    [input.orderId],
  );
  return input.orderId;
}

export async function mutateWorkspace(actor: Actor, body: unknown) {
  const input = mutation.parse(body);
  if (
    input.action === "deleteCompany" ||
    input.action === "deleteResource" ||
    input.action === "deleteOrder" ||
    input.action === "deleteEntry" ||
    input.action === "deleteDocument" ||
    input.action === "deleteProfitShare"
  )
    return removeWorkspaceRecord(actor, input);
  return transaction(async (client) => {
    await requireActor(client);
    let entityId: string;
    switch (input.action) {
      case "saveCompany":
        entityId = await saveCompany(client, input);
        break;
      case "saveProfitShares":
        await updateProfitShares(client, input.companyId, input.shares);
        entityId = input.companyId;
        break;
      case "saveResource":
        entityId = await saveResource(client, input);
        break;
      case "saveResourceRates":
        entityId = changed(await client.query(
          "UPDATE resources SET inr_cost_override=$1 WHERE id=$2 AND company_id=$3 AND archived_at IS NULL RETURNING id",
          [input.costOverride, input.id, input.companyId],
        ));
        break;
      case "saveProject":
        entityId = changed(await client.query(
          "INSERT INTO projects(company_id,name) VALUES($1,$2) RETURNING id",
          [input.companyId, input.name],
        ));
        break;
      case "saveProjectOrder":
        entityId = await saveProjectOrder(client, input);
        break;
      case "saveProjectBilling":
        entityId = await saveProjectBilling(client, input);
        break;
      case "saveOrder":
        entityId = await saveOrder(client, input);
        break;
      case "saveInrOrder":
        entityId = await saveInrOrder(client, input);
        break;
      case "saveEntry":
        entityId = await saveEntry(client, input);
        break;
    }
    await client.query(
      "INSERT INTO audit_events(operator_id,action,entity_id) VALUES($1,$2,$3)",
      [actor.id, input.action, entityId],
    );
    return { ok: true, id: entityId };
  });
}
