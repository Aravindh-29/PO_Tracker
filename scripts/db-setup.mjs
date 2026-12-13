import { createHash, randomBytes, scryptSync } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import pg from "pg";

const portalIndex = process.argv.indexOf("--portal-env");
const portal =
  portalIndex >= 0
    ? parseEnv(await readFile(process.argv[portalIndex + 1], "utf8"))
    : {};
const schema = process.env.DATABASE_SCHEMA || "infocus_po_tracker";
if (!["infocus_po_tracker", "infocus_po_tracker_test"].includes(schema))
  throw Error("Invalid tracker schema.");
const connectionString = process.env.DATABASE_URL || portal.DATABASE_URL;
if (!connectionString)
  throw Error(
    "Set DATABASE_URL in .env.local, or pass --portal-env with a local portal environment path.",
  );
if (portalIndex >= 0 && !process.env.DATABASE_URL) {
  const url = new URL(connectionString);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    throw Error("Portal import is supported only for local PostgreSQL.");
  url.hostname = "127.0.0.1";
  await writeFile(
    ".env.local",
    "DATABASE_URL=" +
      JSON.stringify(url.toString()) +
      "\nDATABASE_SCHEMA=" +
      schema +
      "\n",
    { flag: "wx", mode: 0o600 },
  );
}
const client = new pg.Client({
  connectionString,
  connectionTimeoutMillis: 8000,
});
try {
  await client.connect();
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [schema]);
  await client.query("CREATE SCHEMA IF NOT EXISTS " + schema);
  await client.query("SET LOCAL search_path = " + schema + ", pg_catalog");
  await client.query(
    "CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, checksum text NOT NULL)",
  );
  for (const name of [
    "001-tracker",
    "002-document-lifecycle",
    "003-inr-purchase-orders",
    "004-po-date-ranges",
    "005-company-cost-defaults",
    "006-inr-profit-shares",
    "007-company-location",
    "008-purchase-order-location",
    "009-company-projects",
    "010-projects-on-existing-orders",
    "011-manual-unbilled-days",
    "012-independent-billing-days",
    "013-po-authorised-days",
    "014-po-creation-time",
    "015-resource-archive",
    "016-project-order-overrides",
    "017-billing-coverage",
  ]) {
    const migration = await readFile(
      new URL("../database/" + name + ".sql", import.meta.url),
      "utf8",
    );
    const checksum = createHash("sha256")
      .update(migration.replaceAll("\r\n", "\n"))
      .digest("hex");
    const applied = await client.query(
      "SELECT checksum FROM migrations WHERE name=$1",
      [name],
    );
    if (!applied.rowCount) {
      await client.query(migration);
      await client.query("INSERT INTO migrations VALUES($1,$2)", [
        name,
        checksum,
      ]);
    } else if (applied.rows[0].checksum !== checksum) {
      throw Error("Existing migration checksum does not match: " + name);
    }
  }
  if (!(await client.query("SELECT id FROM operators LIMIT 1")).rowCount) {
    let username = (
      process.env.BOOTSTRAP_ADMIN_USERNAME ||
      portal.BOOTSTRAP_ADMIN_USERNAME ||
      "admin"
    )
      .trim()
      .toLowerCase();
    let password =
      process.env.BOOTSTRAP_ADMIN_PASSWORD || portal.BOOTSTRAP_ADMIN_PASSWORD;
    if (process.argv.includes("--local-admin")) {
      if (
        !["localhost", "127.0.0.1", "[::1]"].includes(
          new URL(connectionString).hostname,
        )
      )
        throw Error("Local credential generation requires local PostgreSQL.");
      const credentialsPath = ".local-credentials.json";
      const provisional = {
        username: "admin",
        password: randomBytes(24).toString("base64url"),
      };
      try {
        await writeFile(
          credentialsPath,
          JSON.stringify(provisional, null, 2) + "\n",
          { flag: "wx", mode: 0o600 },
        );
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
      ({ username, password } = JSON.parse(
        await readFile(credentialsPath, "utf8"),
      ));
    }
    if (
      !username ||
      !password ||
      password.length < 8 ||
      password.length > 200 ||
      password.startsWith("REPLACE_")
    )
      throw Error(
        "Set a valid bootstrap username and password (8–200 characters).",
      );
    const salt = randomBytes(16).toString("hex");
    const hash = salt + ":" + scryptSync(password, salt, 64).toString("hex");
    await client.query(
      "INSERT INTO operators(username,name,password_hash) VALUES($1,$2,$3)",
      [username, "Finance Admin", hash],
    );
  }
  if (
    process.argv.includes("--seed") &&
    !(await client.query("SELECT id FROM companies LIMIT 1")).rowCount
  ) {
    await client.query(
      await readFile(
        new URL("../database/sample.sql", import.meta.url),
        "utf8",
      ),
    );
  }
  await client.query("COMMIT");
  console.log("Tracker database ready. Schema: " + schema);
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("Tracker setup failed:", error.code || error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
