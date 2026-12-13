import pg from "pg";
import type { PoolClient } from "pg";

const schema = process.env.DATABASE_SCHEMA || "infocus_po_tracker";
if (!["infocus_po_tracker", "infocus_po_tracker_test"].includes(schema)) {
  throw new Error("Invalid tracker schema.");
}
const globals = globalThis as typeof globalThis & { poTrackerPool?: pg.Pool };
export const pool =
  globals.poTrackerPool ??
  new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    options: "-c search_path=" + schema + ",pg_catalog",
    max: 10,
    connectionTimeoutMillis: 8000,
    idleTimeoutMillis: 30000,
  });
if (process.env.NODE_ENV !== "production") globals.poTrackerPool = pool;

export async function transaction<T>(
  operation: (client: PoolClient) => Promise<T>,
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '5s'");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
