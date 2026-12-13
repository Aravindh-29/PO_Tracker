import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies, headers } from "next/headers";
import type { PoolClient } from "pg";
import { z } from "zod";
import { pool, transaction } from "./db";
import { HttpError, sessionTransport } from "./http";
import type { Actor } from "./types";

const derivePasswordKey = promisify(scrypt);
const cookieName = "infocus_po_session";
const tokenHash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const loginId = z.string().trim().min(1).max(254).toLowerCase();
const loginPassword = z.string().min(1).max(200);
const loginFields = z.union([
  z.object({ username: loginId, password: loginPassword }),
  z.object({ email: loginId, password: loginPassword }).transform(
    ({ email, password }) => ({ username: email, password }),
  ),
]);

export async function currentActor(client?: PoolClient): Promise<Actor | null> {
  const token = (await cookies()).get(cookieName)?.value;
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  if (!sessionTransport((await headers()).get("host"), process.env.APP_URL)) return null;
  // Credential changes hold the acting session until their transaction commits.
  const result = await (client ?? pool).query<Actor>(
    "SELECT o.id,o.name,o.username,'admin' AS role FROM sessions s JOIN operators o ON o.id=s.operator_id WHERE token_hash=$1 AND expires_at>now()" +
      (client ? " FOR SHARE OF s" : ""),
    [tokenHash(token)],
  );
  return result.rows[0] || null;
}

export async function requireActor(client?: PoolClient) {
  const actor = await currentActor(client);
  if (!actor) throw new HttpError(401, "Please sign in to continue.");
  return actor;
}

export async function countPasswordAttempt(bucket: string) {
  const attempts = await pool.query(
    `INSERT INTO login_limits(bucket) VALUES ($1)
     ON CONFLICT (bucket) DO UPDATE SET
       attempts=CASE WHEN login_limits.since < now()-interval '10 minutes' THEN 1 ELSE login_limits.attempts+1 END,
       since=CASE WHEN login_limits.since < now()-interval '10 minutes' THEN now() ELSE login_limits.since END
     RETURNING attempts, greatest(1,ceil(extract(epoch FROM since+interval '10 minutes'-now())))::integer AS retry_after`,
    [bucket],
  );
  if (attempts.rows[0].attempts > 15)
    throw new HttpError(
      429,
      "Too many password attempts. Try again in " + Math.ceil(attempts.rows[0].retry_after / 60) + " min.",
      attempts.rows[0].retry_after,
    );
}

export async function passwordMatches(password: string, encoded: string) {
  const [salt, hash] = encoded.split(":");
  const calculated = (await derivePasswordKey(password, salt, 64)) as Buffer;
  return timingSafeEqual(calculated, Buffer.from(hash, "hex"));
}

export async function encodePassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const key = (await derivePasswordKey(password, salt, 64)) as Buffer;
  return salt + ":" + key.toString("hex");
}

export async function signIn(input: unknown, url: string) {
  const { username, password } = loginFields.parse(input);
  const transport = sessionTransport((await headers()).get("host"), process.env.APP_URL);
  if (!transport) throw new HttpError(403, "Configure the tracker with an HTTPS application URL for remote sign-in.");
  const secure = transport === "secure" || new URL(url).protocol === "https:";
  const user = (
    await pool.query(
      "SELECT id,password_hash FROM operators WHERE username=$1",
      [username],
    )
  ).rows[0];
  const bucket = user?.id || "unrecognized";
  await countPasswordAttempt(bucket);
  if (
    !(await passwordMatches(
      password,
      user?.password_hash || "unrecognized:" + "0".repeat(128),
    )) ||
    !user
  )
    throw new HttpError(401, "The login details are incorrect.");
  const token = randomBytes(32).toString("hex");
  await transaction(async (client) => {
    // Both credentials must still match after the password verification finishes.
    const verified = await client.query(
      "SELECT id FROM operators WHERE id=$1 AND password_hash=$2 AND username=$3 FOR SHARE",
      [user.id, user.password_hash, username],
    );
    if (!verified.rowCount)
      throw new HttpError(401, "The login details are incorrect.");
    await client.query("DELETE FROM login_limits WHERE bucket=$1", [bucket]);
    await client.query("DELETE FROM sessions WHERE expires_at<=now()");
    await client.query(
      "INSERT INTO sessions(token_hash,operator_id,expires_at) VALUES($1,$2,now()+interval '8 hours')",
      [tokenHash(token), user.id],
    );
  });
  (await cookies()).set(cookieName, token, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 8 * 3600,
  });
  return { ok: true };
}

export async function signOut() {
  const jar = await cookies();
  const token = jar.get(cookieName)?.value;
  if (token)
    await pool.query("DELETE FROM sessions WHERE token_hash=$1", [
      tokenHash(token),
    ]);
  jar.delete(cookieName);
  return { ok: true };
}

export async function clearSessionCookie() {
  (await cookies()).delete(cookieName);
}
