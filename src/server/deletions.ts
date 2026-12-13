import type { PoolClient } from "pg";
import { z } from "zod";
import { countPasswordAttempt, passwordMatches, requireActor } from "./auth";
import { transaction } from "./db";
import { clearRemovedDocumentFiles } from "./doc-storage";
import { HttpError } from "./http";
import { removeProfitShare } from "./profit-shares";
import type { Actor } from "./types";

const base = z.object({
  id: z.string().uuid(),
  password: z.string().min(1, "Enter your admin password.").max(200),
});
const exactName = z.string().min(1).max(160);
export const deleteCompany = base.extend({
  action: z.literal("deleteCompany"),
  companyName: exactName,
});
export const deleteResource = base.extend({
  action: z.literal("deleteResource"),
  resourceName: exactName,
});
export const deleteOrder = base.extend({
  action: z.literal("deleteOrder"),
  poNumber: exactName,
});
export const deleteEntry = base.extend({
  action: z.literal("deleteEntry"),
  poNumber: exactName,
});
export const deleteDocument = base.extend({
  action: z.literal("deleteDocument"),
});
export const deleteProfitShare = base.extend({
  action: z.literal("deleteProfitShare"),
  companyId: z.string().uuid(),
});
type Deletion = z.infer<
  | typeof deleteCompany
  | typeof deleteResource
  | typeof deleteOrder
  | typeof deleteEntry
  | typeof deleteDocument
  | typeof deleteProfitShare
>;

function checkName(actual: string | undefined, typed: string, label: string) {
  if (actual === undefined)
    throw new HttpError(404, "This record is no longer available.");
  if (actual !== typed)
    throw new HttpError(400, "The " + label + " must match exactly.");
}

async function removeOrders(client: PoolClient, ids: string[]) {
  if (!ids.length) return;
  // An order can acquire entries through its existing assignments. Lock those
  // rows as well as the parent orders before enumerating dependent records.
  await client.query(
    "SELECT order_id FROM assignments WHERE order_id=ANY($1::uuid[]) ORDER BY order_id,resource_id FOR UPDATE",
    [ids],
  );
  await client.query(
    `WITH removed AS (DELETE FROM documents WHERE order_id=ANY($1::uuid[]) RETURNING id)
    INSERT INTO document_file_removals(id) SELECT id FROM removed`,
    [ids],
  );
  await client.query("DELETE FROM entries WHERE order_id=ANY($1::uuid[])", [
    ids,
  ]);
  await client.query("DELETE FROM assignments WHERE order_id=ANY($1::uuid[])", [
    ids,
  ]);
  await client.query("DELETE FROM orders WHERE id=ANY($1::uuid[])", [ids]);
}

export async function removeWorkspaceRecord(actor: Actor, input: Deletion) {
  if (actor.role !== "admin")
    throw new HttpError(
      403,
      "Only a workspace administrator may delete records.",
    );
  const bucket = "delete:" + actor.id;
  // This counter must commit even when authentication or the deletion fails.
  await countPasswordAttempt(bucket);
  await transaction(async (client) => {
    await requireActor(client);
    const operator = await client.query<{ password_hash: string }>(
      "SELECT password_hash FROM operators WHERE id=$1 FOR SHARE",
      [actor.id],
    );
    if (
      !operator.rowCount ||
      !(await passwordMatches(input.password, operator.rows[0].password_hash))
    ) {
      throw new HttpError(403, "The admin password is incorrect.");
    }
    switch (input.action) {
      case "deleteResource": {
        const resource = await client.query<{ name: string }>(
          "SELECT name FROM resources WHERE id=$1 AND archived_at IS NULL FOR UPDATE", [input.id],
        );
        checkName(resource.rows[0]?.name, input.resourceName, "resource name");
        await client.query("UPDATE resources SET archived_at=now() WHERE id=$1", [input.id]);
        break;
      }
      case "deleteCompany": {
        const company = await client.query<{ name: string }>(
          "SELECT name FROM companies WHERE id=$1 FOR UPDATE",
          [input.id],
        );
        checkName(company.rows[0]?.name, input.companyName, "company name");
        const orders = await client.query<{ id: string }>(
          "SELECT id FROM orders WHERE company_id=$1 ORDER BY id FOR UPDATE",
          [input.id],
        );
        await removeOrders(
          client,
          orders.rows.map((row) => row.id),
        );
        await client.query(
          `WITH retained AS (
            SELECT DISTINCT ON (resource_id) resource_id,company_id FROM (
              SELECT rp.resource_id,p.company_id FROM resource_projects rp JOIN projects p ON p.id=rp.project_id
              UNION
              SELECT resource_id,company_id FROM assignments
            ) memberships WHERE company_id<>$1 ORDER BY resource_id,company_id
          )
          UPDATE resources r SET company_id=retained.company_id FROM retained
          WHERE r.id=retained.resource_id AND r.company_id=$1`,
          [input.id],
        );
        await client.query("DELETE FROM resources WHERE company_id=$1", [
          input.id,
        ]);
        await client.query("DELETE FROM companies WHERE id=$1", [input.id]);
        break;
      }
      case "deleteOrder": {
        const order = await client.query<{ number: string }>(
          "SELECT number FROM orders WHERE id=$1 FOR UPDATE",
          [input.id],
        );
        checkName(order.rows[0]?.number, input.poNumber, "PO number");
        await removeOrders(client, [input.id]);
        break;
      }
      case "deleteEntry": {
        const entry = await client.query<{
          number: string;
          id: string;
          workflow: string;
          has_order_period: boolean;
        }>(
          `SELECT o.number,o.id,o.workflow,(o.po_start_date IS NOT NULL) AS has_order_period FROM orders o
           WHERE o.id=(SELECT order_id FROM entries WHERE id=$1) FOR UPDATE`,
          [input.id],
        );
        const order = entry.rows[0];
        checkName(order?.number, input.poNumber, "PO number");
        const removed = await client.query<{ resource_id: string }>(
          "DELETE FROM entries WHERE id=$1 AND order_id=$2 RETURNING resource_id",
          [input.id, order.id],
        );
        if (!removed.rowCount)
          throw new HttpError(404, "This record is no longer available.");
        if (order.workflow === "date-range" && !order.has_order_period) {
          await client.query(
            `DELETE FROM assignments WHERE order_id=$1 AND resource_id=$2
              AND NOT EXISTS (SELECT 1 FROM entries WHERE order_id=$1 AND resource_id=$2)`,
            [order.id, removed.rows[0].resource_id],
          );
        }
        break;
      }
      case "deleteDocument": {
        // Older tracker instances may have uploaded between migration and restart.
        // Lock the same parent as an upload and retain this file's revision number.
        await client.query(
          `UPDATE orders o SET document_revision=greatest(o.document_revision,d.version)
          FROM documents d WHERE d.id=$1 AND o.id=d.order_id`,
          [input.id],
        );
        const queued = await client.query(
          `WITH removed AS (DELETE FROM documents WHERE id=$1 RETURNING id)
          INSERT INTO document_file_removals(id) SELECT id FROM removed RETURNING id`,
          [input.id],
        );
        if (!queued.rowCount)
          throw new HttpError(404, "This document is no longer available.");
        break;
      }
      case "deleteProfitShare":
        await removeProfitShare(client, input.companyId, input.id);
        break;
    }
    await client.query(
      "INSERT INTO audit_events(operator_id,action,entity_id) VALUES($1,$2,$3)",
      [actor.id, input.action, input.id],
    );
    await client.query("DELETE FROM login_limits WHERE bucket=$1", [bucket]);
  });
  // Once committed, every link stops resolving. Disk cleanup is idempotent
  // and a queued item survives process termination, transient locks or restarts.
  await clearRemovedDocumentFiles().catch(() =>
    console.error("Private document removals are pending."),
  );
  return { ok: true, id: input.id };
}
