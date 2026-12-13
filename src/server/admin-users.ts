import { z } from "zod";
import { adminDisplayName } from "@/domain/admin-display-name";
import { clearSessionCookie, encodePassword, requireActor } from "./auth";
import { pool, transaction } from "./db";
import { HttpError } from "./http";
import type { Actor } from "./types";

const emailAddress = z.email().max(254);
const profileFields = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(120),
  email: z.string().trim().toLowerCase().pipe(emailAddress),
});
const passwordFields = z.object({ password: z.string().min(8).max(200) });
const createFields = profileFields.extend(passwordFields.shape);
const editFields = profileFields.partial().refine(
  (fields) => fields.name !== undefined || fields.email !== undefined,
  "Enter a name or email to update.",
);

type AdminRow = Pick<Actor, "id" | "name" | "username">;

function publicUser(row: AdminRow) {
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    email: emailAddress.safeParse(row.username).success ? row.username : null,
    role: "admin" as const,
  };
}

export async function listUsers() {
  const { rows } = await pool.query<AdminRow>(
    "SELECT id, name, username FROM operators ORDER BY username, id",
  );
  return { users: rows.map(publicUser) };
}

export async function createAdmin(input: unknown) {
  const { name, email, password } = createFields.parse(input);
  const hash = await encodePassword(password);
  return transaction(async (client) => {
    const actor = await requireActor(client);
    const result = await client.query<AdminRow>(
      "INSERT INTO operators (username, name, password_hash) VALUES ($1, $2, $3) RETURNING id, name, username",
      [email, name, hash],
    );
    const user = publicUser(result.rows[0]);
    await client.query(
      "INSERT INTO audit_events(operator_id, action, entity_id) VALUES ($1, 'createAdmin', $2)",
      [actor.id, user.id],
    );
    return { user };
  });
}

export async function updateAdminProfile(id: string, input: unknown) {
  const targetId = z.uuid().parse(id);
  const changes = editFields.parse(input);
  return transaction(async (client) => {
    const actor = await requireActor(client);
    const current = (await client.query<AdminRow>(
      "SELECT id, name, username FROM operators WHERE id=$1 FOR UPDATE",
      [targetId],
    )).rows[0];
    if (!current) throw new HttpError(404, "Administrator not found.");
    const result = await client.query<AdminRow>(
      "UPDATE operators SET name=$2, username=$3 WHERE id=$1 RETURNING id, name, username",
      [targetId, changes.name ?? adminDisplayName(current), changes.email ?? current.username],
    );
    await client.query(
      "INSERT INTO audit_events(operator_id, action, entity_id) VALUES ($1, 'updateAdminProfile', $2)",
      [actor.id, targetId],
    );
    return { user: publicUser(result.rows[0]) };
  });
}

export async function resetAdminPassword(id: string, input: unknown) {
  const targetId = z.uuid().parse(id).toLowerCase();
  const { password } = passwordFields.parse(input);
  const hash = await encodePassword(password);
  const signedOut = await transaction(async (client) => {
    const actor = await requireActor(client);
    const result = await client.query(
      "UPDATE operators SET password_hash=$2 WHERE id=$1",
      [targetId, hash],
    );
    if (!result.rowCount) throw new HttpError(404, "Administrator not found.");
    await client.query("DELETE FROM sessions WHERE operator_id=$1", [targetId]);
    await client.query("DELETE FROM login_limits WHERE bucket IN ($1, $2)", [
      targetId, "delete:" + targetId,
    ]);
    await client.query(
      "INSERT INTO audit_events(operator_id, action, entity_id) VALUES ($1, 'resetAdminPassword', $2)",
      [actor.id, targetId],
    );
    return actor.id === targetId;
  });
  if (signedOut) await clearSessionCookie();
  return { ok: true, signedOut };
}
