import type { PoolClient } from "pg";
import { normalizePercentages } from "../domain/allocation";
import { HttpError } from "./http";
import type { ProfitShare } from "./types";

async function lockCompany(client: PoolClient, companyId: string) {
  const company = await client.query("SELECT id FROM companies WHERE id=$1 FOR UPDATE", [companyId]);
  if (!company.rowCount) throw new HttpError(404, "Company not found.");
}

async function saveShares(client: PoolClient, companyId: string, shares: ProfitShare[]) {
  const result = await client.query(
    `INSERT INTO company_profit_shares(id,company_id,name,percentage,position)
     SELECT s.id,$1,s.name,s.percentage,s.position
       FROM unnest($2::uuid[],$3::text[],$4::numeric[]) WITH ORDINALITY AS s(id,name,percentage,position)
     ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name,percentage=EXCLUDED.percentage,position=EXCLUDED.position
     WHERE company_profit_shares.company_id=EXCLUDED.company_id`,
    [companyId, shares.map((s) => s.id), shares.map((s) => s.name),
      normalizePercentages(shares.map((s) => s.percentage))],
  );
  if (result.rowCount !== shares.length) throw new HttpError(409, "A share belongs to another company.");
}

export async function updateProfitShares(client: PoolClient, companyId: string, shares: ProfitShare[]) {
  if (shares.length && !shares.some((share) => share.percentage > 0))
    throw new HttpError(400, "At least one share must be positive.");
  const ids = new Set(shares.map((share) => share.id));
  if (ids.size !== shares.length) throw new HttpError(400, "Each share must have a distinct ID.");

  await lockCompany(client, companyId);
  const existing = await client.query<{ id: string }>(
    "SELECT id FROM company_profit_shares WHERE company_id=$1", [companyId],
  );
  if (existing.rows.some((share) => !ids.has(share.id)))
    throw new HttpError(409, "Refresh the shares. To remove a saved share, use Delete and confirm your password.");
  await saveShares(client, companyId, shares);
}

export async function removeProfitShare(client: PoolClient, companyId: string, id: string) {
  await lockCompany(client, companyId);
  const removed = await client.query(
    "DELETE FROM company_profit_shares WHERE id=$1 AND company_id=$2 RETURNING id", [id, companyId],
  );
  if (!removed.rowCount) throw new HttpError(404, "This share is no longer available.");
  const remaining = await client.query<ProfitShare>(
    `SELECT id,name,percentage::float8 FROM company_profit_shares
     WHERE company_id=$1 ORDER BY position,id`, [companyId],
  );
  const shares = remaining.rows;
  if (shares.some((share) => share.percentage > 0)) await saveShares(client, companyId, shares);
  else if (shares.length) await saveShares(client, companyId, shares.map((share) => ({ ...share, percentage: 1 })));
}
