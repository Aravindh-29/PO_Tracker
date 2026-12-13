// Run against a fresh production build. All writes go to the isolated tracker test schema.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFile, unlink } from "node:fs/promises";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { buildDashboardModel } from "../src/domain/dashboard.ts";
import { dashboardEntryCoverage } from "../src/domain/dashboard-periods.ts";

const schema = "infocus_po_tracker_test";
const connection = process.env.DATABASE_URL;
if (
  !connection ||
  !["localhost", "127.0.0.1", "[::1]"].includes(new URL(connection).hostname)
)
  throw new Error("Integration checks require a local test database.");
const portProbe = createServer();
portProbe.listen(0, "127.0.0.1");
await once(portProbe, "listening");
const port = portProbe.address().port;
await new Promise((resolveClose) => portProbe.close(resolveClose));
const base = "http://127.0.0.1:" + port;
const fileDir = resolve(".private/integration-documents");
const env = {
  ...process.env,
  DATABASE_SCHEMA: schema,
  PO_DOCUMENT_DIR: fileDir,
  APP_URL: base,
  NEXT_TELEMETRY_DISABLED: "1",
};
const setup = spawnSync(
  process.execPath,
  ["scripts/db-setup.mjs", "--local-admin", "--seed"],
  { env, stdio: "inherit" },
);
if (setup.status !== 0) throw Error("Test database setup failed.");
const credentials = JSON.parse(
  await readFile(".local-credentials.json", "utf8"),
);
const instance = spawn(
  process.execPath,
  [
    "node_modules/next/dist/bin/next",
    "start",
    "-H",
    "127.0.0.1",
    "-p",
    String(port),
  ],
  { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
);
instance.stdout.resume();
instance.stderr.on("data", (chunk) => process.stderr.write(chunk));
const client = new pg.Client({
  connectionString: connection,
  options: "-c search_path=" + schema + ",pg_catalog",
});
const created = { documents: [], audit: [], users: [] };
let cookie = "";
const jsonHeaders = { "Content-Type": "application/json" };
function api(path, opts = {}) {
  return fetch(base + path, {
    ...opts,
    headers: { Cookie: cookie, ...opts.headers },
  });
}
async function mutate(action, data) {
  const res = await api("/api/workspace", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ action, ...data }),
  });
  const result = await res.json();
  assert.equal(res.status, 200, JSON.stringify(result));
  created.audit.push(result.id);
  return result.id;
}
async function upload(bytes, uploadId, orderId = created.order) {
  const form = new FormData();
  form.set("orderId", orderId);
  form.set("file", new Blob([bytes], { type: "application/pdf" }), "test.pdf");
  form.set("note", "integration fixture");
  if (uploadId) form.set("uploadId", uploadId);
  return api("/api/documents", { method: "POST", body: form });
}

async function expectRejectedMutation(action, fields, status) {
  const response = await api("/api/workspace", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ action, ...fields }),
  });
  assert.equal(response.status, status, action + " should be rejected");
}

async function checkAdminAccounts() {
  const usersPath = "/api/admin/users";
  const post = (path, body, session) => api(path, {
    method: "POST", headers: { ...jsonHeaders, Cookie: session }, body: JSON.stringify(body),
  });
  const get = (path, session) => api(path, { headers: { Cookie: session } });
  async function signIn(email, password) {
    const res = await post("/api/login", { email, password }, "");
    assert.equal(res.status, 200);
    return res.headers.get("set-cookie").split(";")[0];
  }
  async function createAccount(session, name) {
    const email = "tracker-" + randomUUID() + "@example.test";
    const password = randomUUID();
    const res = await post(usersPath, { name: "  " + name + "  ", email: email.toUpperCase(), password }, session);
    assert.equal(res.status, 201);
    const { user } = await res.json();
    created.users.push(user.id);
    assert.equal(user.email, email);
    assert.equal(user.name, name);
    assert.equal(user.role, "admin");
    return { id: user.id, name, email, password };
  }

  assert.equal((await get(usersPath, "")).status, 401);
  assert.equal((await post(usersPath, {}, "")).status, 401);
  const first = await createAccount(cookie, "Akhil Rao");
  // Model a nearly expired lockout in the test schema using the account's valid credentials.
  await client.query("INSERT INTO login_limits(bucket, attempts, since) VALUES ($1, 15, now() - interval '9 minutes')", [first.id]);
  const throttled = await post("/api/login", { email: first.email, password: first.password }, "");
  assert.equal(throttled.status, 429);
  const retryAfter = Number(throttled.headers.get("retry-after"));
  assert.ok(retryAfter > 0 && retryAfter <= 60);
  assert.equal(throttled.headers.get("set-cookie"), null);
  await client.query("UPDATE login_limits SET since=now() - interval '11 minutes' WHERE bucket=$1", [first.id]);
  const firstSession = await signIn(first.email, first.password);
  const otherDeviceSession = await signIn(first.email, first.password);
  const actor = (await (await get("/api/workspace", firstSession)).json()).actor;
  assert.equal(actor.name, first.name);
  assert.equal((await post(usersPath, { email: first.email, password: randomUUID() }, firstSession)).status, 400);
  assert.equal((await post(usersPath, { name: "   ", email: first.email, password: randomUUID() }, firstSession)).status, 400);
  assert.equal((await post(usersPath, { name: first.name, email: first.email, password: randomUUID() }, firstSession)).status, 409);
  assert.equal((await post(usersPath, { name: first.name, email: first.email, password: "short" }, firstSession)).status, 400);
  const second = await createAccount(firstSession, "Ashok");
  const secondSession = await signIn(second.email, second.password);
  const listed = await (await get(usersPath, secondSession)).json();
  assert.ok(listed.users.some((user) => user.id === first.id && user.name === first.name && user.role === "admin"));
  assert.ok(listed.users.every((user) => !Object.keys(user).some((key) => /password|hash/i.test(key))));

  const edit = (fields, session) => api(usersPath + "/" + first.id, {
    method: "PATCH", headers: { ...jsonHeaders, Cookie: session }, body: JSON.stringify(fields),
  });
  assert.equal((await edit({ name: "Akhil Kumar" }, "")).status, 401);
  assert.equal((await edit({ name: "   " }, secondSession)).status, 400);
  const renamed = await edit({ name: " Akhil Kumar " }, secondSession);
  assert.equal(renamed.status, 200);
  const updated = (await renamed.json()).user;
  assert.equal(updated.name, "Akhil Kumar");
  assert.equal(updated.email, first.email);
  assert.equal((await (await get("/api/workspace", firstSession)).json()).actor.name, updated.name);

  assert.equal((await edit({ email: "invalid-address" }, secondSession)).status, 400);
  assert.equal((await edit({ name: "Conflicting edit", email: second.email.toUpperCase() }, secondSession)).status, 409);
  const unchanged = (await (await get("/api/workspace", firstSession)).json()).actor;
  assert.equal(unchanged.name, updated.name);
  assert.equal(unchanged.username, first.email);
  const nextEmail = "updated-" + first.email;
  const edited = await edit({ email: " " + nextEmail.toUpperCase() + " " }, firstSession);
  assert.equal(edited.status, 200);
  const editedUser = (await edited.json()).user;
  assert.equal(editedUser.name, updated.name);
  assert.equal(editedUser.id, first.id);
  assert.equal(editedUser.email, nextEmail);
  assert.equal((await (await get("/api/workspace", firstSession)).json()).actor.username, nextEmail);
  assert.equal((await post("/api/login", { email: first.email, password: first.password }, "")).status, 401);
  await signIn(nextEmail, first.password);

  const resetPath = usersPath + "/" + first.id + "/password";
  const replacement = randomUUID();
  assert.equal((await post(resetPath, { password: replacement }, "")).status, 401);
  const reset = await post(resetPath, { password: replacement }, secondSession);
  assert.equal(reset.status, 200);
  assert.equal((await reset.json()).signedOut, false);
  assert.equal((await get(usersPath, firstSession)).status, 401);
  assert.equal((await get(usersPath, otherDeviceSession)).status, 401);
  assert.equal((await get(usersPath, secondSession)).status, 200);
  assert.equal((await post("/api/login", { email: nextEmail, password: first.password }, "")).status, 401);
  const replacementSession = await signIn(nextEmail, replacement);
  const finalPassword = randomUUID();
  const selfReset = await post(resetPath, { password: finalPassword }, replacementSession);
  assert.equal(selfReset.status, 200);
  assert.equal((await selfReset.json()).signedOut, true);
  assert.match(selfReset.headers.get("set-cookie") || "", /infocus_po_session=;/);
  assert.equal((await get(usersPath, replacementSession)).status, 401);
  await signIn(nextEmail, finalPassword);
}

function samplePurchaseOrder() {
  const content =
    "BT /F1 16 Tf 40 140 Td (Purchase order - integration fixture) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + content.length + " >>\nstream\n" + content + "\nendstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += index + 1 + " 0 obj\n" + object + "\nendobj\n";
  }
  const xref = pdf.length;
  pdf += "xref\n0 " + offsets.length + "\n0000000000 65535 f \n";
  for (const offset of offsets.slice(1))
    pdf += String(offset).padStart(10, "0") + " 00000 n \n";
  return Buffer.from(
    pdf +
      "trailer\n<< /Size " +
      offsets.length +
      " /Root 1 0 R >>\nstartxref\n" +
      xref +
      "\n%%EOF\n",
  );
}

try {
  await client.connect();
  let ready = false;
  for (let wait = 0; wait < 100; wait++) {
    if (instance.exitCode !== null)
      throw Error("Isolated Next.js service stopped.");
    try {
      if ((await api("/api/workspace")).status === 401) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.ok(ready, "Server did not become ready");
  assert.equal((await api("/api/documents/" + randomUUID())).status, 401);
  const login = await api("/api/login", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(credentials),
  });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie").split(";")[0];
  await checkAdminAccounts();
  const workspace = async () => {
    const r = await api("/api/workspace");
    assert.equal(r.status, 200);
    return r.json();
  };
  const initial = await workspace();
  assert.equal(initial.actor.username, credentials.username);
  const prefix = "Integration " + randomUUID();
  created.company = await mutate("saveCompany", {
    name: prefix,
    location: "  Bengaluru, India  ",
    costPerDay: 50,
    taxRate: 30,
  });
  const newCompany = (await workspace()).companies.find(
    (c) => c.id === created.company,
  );
  assert.equal(newCompany.location, "Bengaluru, India");
  await mutate("saveCompany", { id: created.company, location: "Mumbai, India" });
  assert.deepEqual(newCompany.shares.map((share) => share.percentage), [30, 40, 30]);
  const fourthShare = { id: randomUUID(), name: "Fourth stakeholder", percentage: 10 };
  const split = { companyId: created.company, shares: [...newCompany.shares, fourthShare] };
  await mutate("saveProfitShares", split);
  await mutate("saveProfitShares", split);
  const fourShares = (await workspace()).companies.find((c) => c.id === created.company).shares;
  assert.equal(fourShares.length, 4);
  assert.equal(fourShares[3].name, fourthShare.name);
  assert.equal(Math.round(fourShares.reduce((sum, share) => sum + share.percentage, 0) * 100), 10000);
  await expectRejectedMutation("saveProfitShares", {
    companyId: created.company,
    shares: fourShares.slice(0, 3),
  }, 409);
  const removeShare = { id: fourthShare.id, companyId: created.company };
  await expectRejectedMutation("deleteProfitShare", removeShare, 400);
  await expectRejectedMutation("deleteProfitShare", { ...removeShare, password: "incorrect" }, 403);
  await mutate("deleteProfitShare", { ...removeShare, password: credentials.password });
  const restoredShares = (await workspace()).companies.find((c) => c.id === created.company).shares;
  assert.deepEqual(restoredShares.map((share) => share.id), newCompany.shares.map((share) => share.id));
  assert.equal(Math.round(restoredShares.reduce((sum, share) => sum + share.percentage, 0) * 100), 10000);
  const changedCompany = {
    id: created.company,
    costPerDay: 1500,
    taxRate: 40,
  };
  created.resource = await mutate("saveResource", {
    name: prefix,
    companyId: created.company,
    costOverride: 55,
  });
  created.secondResource = await mutate("saveResource", {
    name: prefix + " B",
    companyId: created.company,
    costOverride: null,
  });
  created.order = await mutate("saveOrder", {
    number: prefix,
    companyId: created.company,
    resourceIds: [created.resource, created.secondResource],
  });
  const draft = {
    orderId: created.order,
    resourceId: created.resource,
    month: "2025-07",
    rate: 100,
    workedDays: 20,
    billedDays: 10,
    expenses: 350,
    bonus: 500,
    bgv: 200,
    remark: "Review",
  };
  created.entry = await mutate("saveEntry", draft);
  assert.equal(
    (
      await api("/api/workspace", {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ action: "saveEntry", ...draft }),
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await api("/api/workspace", {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({
          action: "saveEntry",
          ...draft,
          month: "2025-08",
          billedDays: -1,
        }),
      })
    ).status,
    400,
  );
  await mutate("saveCompany", changedCompany);
  await mutate("saveResourceRates", {
    id: created.resource,
    companyId: created.company,
    costOverride: 1800,
  });
  await mutate("saveResource", {
    id: created.resource,
    name: prefix,
    companyId: created.company,
  });
  await mutate("saveEntry", { ...draft, id: created.entry, remark: "Updated" });
  const updated = await workspace();
  const monthlyCreatedAt = updated.orders.find((order) => order.id === created.order).createdAt;
  assert.equal(new Date(monthlyCreatedAt).toISOString(), monthlyCreatedAt);
  assert.equal(updated.companies.find((c) => c.id === created.company).location, "Mumbai, India");
  const savedResource = updated.resources.find((r) => r.id === created.resource);
  assert.equal(savedResource.costOverride, 1800);
  const saved = updated.entries.find((e) => e.id === created.entry);
  assert.equal(saved.costPerDay, 55);
  assert.equal(saved.taxRate, 30);
  assert.equal(saved.remark, "Updated");
  const pdf = samplePurchaseOrder();
  created.inrOrder = randomUUID();
  const inr = {
    ...draft,
    orderId: created.inrOrder,
    entryId: randomUUID(),
    create: { companyId: created.company, number: prefix },
    location: "  Pune, India  ",
    poStartDate: "2025-07-15",
    poEndDate: "2025-09-20",
    rate: 4500.25,
    workedDays: 50,
    billedDays: 40,
    unbilledDays: 20,
    authorisedDays: 20,
  };
  await expectRejectedMutation("saveInrOrder", { ...inr, billedDays: -1 }, 400);
  await expectRejectedMutation(
    "saveInrOrder",
    { ...inr, poEndDate: "2025-07-14" },
    400,
  );
  await expectRejectedMutation(
    "saveInrOrder",
    { ...inr, poEndDate: "2025-09-31" },
    400,
  );
  assert.equal(await mutate("saveInrOrder", inr), created.inrOrder);
  assert.equal(await mutate("saveInrOrder", inr), created.inrOrder);
  await expectRejectedMutation(
    "saveOrder",
    {
      id: created.inrOrder,
      companyId: created.company,
      number: "Legacy edit",
      resourceIds: [],
    },
    404,
  );
  await expectRejectedMutation(
    "saveEntry",
    { ...draft, orderId: created.inrOrder },
    400,
  );
  const second = {
    ...inr,
    entryId: randomUUID(),
    create: undefined,
    costPerDay: undefined,
    poStartDate: "2025-10-01",
    poEndDate: "2025-11-30",
  };
  await expectRejectedMutation("saveInrOrder", { ...second, resourceId: created.secondResource }, 409);
  await mutate("saveResourceRates", {
    id: created.resource,
    companyId: created.company,
    costOverride: null,
  });
  await mutate("saveInrOrder", second);
  await expectRejectedMutation("saveInrOrder", {
    ...inr, create: undefined, edit: true, resourceId: created.secondResource,
  }, 409);
  const inrUploadId = randomUUID();
  created.documents.push(inrUploadId);
  created.audit.push(inrUploadId);
  assert.equal((await upload(pdf, inrUploadId, created.inrOrder)).status, 200);
  const inrSnapshot = await workspace();
  assert.equal(inrSnapshot.inrOrders.find((o) => o.id === created.inrOrder).location, "Pune, India");
  assert.equal(inrSnapshot.inrOrders.find((o) => o.id === created.inrOrder).authorisedDaysByResource[created.resource], 20);
  assert.deepEqual(inrSnapshot.orders, updated.orders);
  assert.deepEqual(inrSnapshot.entries, updated.entries);
  assert.equal(
    inrSnapshot.inrOrders.find((o) => o.id === created.inrOrder).resourceIds
      .length,
    1,
  );
  assert.equal(
    inrSnapshot.inrEntries.filter((e) => e.orderId === created.inrOrder).length,
    2,
  );
  assert.equal(
    inrSnapshot.inrEntries.find((e) => e.id === inr.entryId).rate,
    inr.rate,
  );
  const datedEntry = inrSnapshot.inrEntries.find((e) => e.id === inr.entryId);
  assert.equal(datedEntry.poStartDate, inr.poStartDate);
  assert.equal(datedEntry.poEndDate, inr.poEndDate);
  assert.equal(datedEntry.workedDays, 50);
  assert.equal(datedEntry.unbilledDays, 20);
  assert.equal(datedEntry.costPerDay, 1800);
  assert.equal(
    inrSnapshot.inrEntries.find((e) => e.id === second.entryId).costPerDay,
    1500,
  );
  await mutate("saveInrOrder", {
    ...inr,
    create: undefined,
    edit: true,
    location: "Hyderabad, India",
    poEndDate: "2025-09-25",
    costPerDay: undefined,
  });
  const editedInrEntry = (await workspace()).inrEntries.find(
    (e) => e.id === inr.entryId,
  );
  assert.equal(editedInrEntry.poEndDate, "2025-09-25");
  assert.equal(editedInrEntry.costPerDay, 1800);
  assert.equal((await workspace()).inrOrders.find((o) => o.id === created.inrOrder).location, "Hyderabad, India");
  await mutate("saveInrOrder", {
    ...inr, create: undefined, edit: true, poEndDate: "2025-09-25", location: "",
    authorisedDays: 19.5,
  });
  const clearedLocation = await workspace();
  assert.equal(clearedLocation.inrOrders.find((o) => o.id === created.inrOrder).location, null);
  assert.equal(clearedLocation.inrOrders.find((o) => o.id === created.inrOrder).authorisedDaysByResource[created.resource], 19.5);
  assert.equal(clearedLocation.companies.find((c) => c.id === created.company).location, "Mumbai, India");
  assert.equal((await workspace()).resources.find((r) => r.id === created.resource).costOverride, null);
  assert.ok(!inrSnapshot.documents.some((d) => d.id === inrUploadId));
  assert.ok(inrSnapshot.inrDocuments.some((d) => d.id === inrUploadId));
  const legacyProject = await mutate("saveProject", { companyId: created.company, name: "Legacy order project" });
  const legacyEdit = {
    ...inr, create: undefined, edit: true, poEndDate: "2025-09-25", costPerDay: undefined, authorisedDays: undefined,
  };
  await mutate("saveInrOrder", { ...legacyEdit, projectId: legacyProject });
  const linkedOrder = (await workspace()).inrOrders.find((o) => o.id === created.inrOrder);
  assert.equal(linkedOrder.projectId, legacyProject);
  assert.equal(linkedOrder.poStartDate, null);
  assert.deepEqual(linkedOrder.resourceIds, [created.resource]);
  assert.deepEqual(linkedOrder.resourceTerms, []);
  await expectRejectedMutation("saveProjectBilling", {
    id: randomUUID(), orderId: created.inrOrder, resourceId: created.resource,
    month: "2025-09", workedDays: 20, billedDays: 20,
  }, 404);
  await mutate("saveInrOrder", { ...legacyEdit, projectId: null });
  assert.equal((await workspace()).inrOrders.find((o) => o.id === created.inrOrder).projectId, null);
  await mutate("saveInrOrder", { ...legacyEdit, projectId: legacyProject });
  assert.deepEqual((await workspace()).inrEntries.find((e) => e.id === inr.entryId),
    clearedLocation.inrEntries.find((e) => e.id === inr.entryId));
  assert.deepEqual(
    Buffer.from(
      await (await api("/api/documents/" + inrUploadId)).arrayBuffer(),
    ),
    pdf,
  );
  await mutate("deleteEntry", {
    id: second.entryId,
    poNumber: prefix,
    password: credentials.password,
  });
  assert.deepEqual(
    (await workspace()).inrOrders.find((o) => o.id === created.inrOrder)
      .resourceIds,
    [created.resource],
  );
  assert.equal((await upload("not a PDF")).status, 415);
  const stableUploadId = randomUUID();
  const revisions = await Promise.all([
    upload(pdf, stableUploadId),
    upload(pdf),
  ]);
  const documentVersions = [];
  for (const response of revisions) {
    const doc = await response.json();
    assert.equal(response.status, 200, JSON.stringify(doc));
    created.documents.push(doc.id);
    created.audit.push(doc.id);
    documentVersions.push(doc.version);
  }
  assert.deepEqual(documentVersions.sort(), [1, 2]);
  const replay = await upload(pdf, stableUploadId);
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).id, stableUploadId);
  const updatedPdf = Buffer.from(pdf.toString().replace("integration fixture", "integration preview"));
  assert.equal(updatedPdf.length, pdf.length);
  assert.notDeepEqual(updatedPdf, pdf);
  assert.equal((await upload(updatedPdf, stableUploadId)).status, 409);
  const docPath = "/api/documents/" + created.documents[0];
  const preview = await api(docPath);
  assert.match(preview.headers.get("content-disposition"), /^inline/);
  assert.deepEqual(Buffer.from(await preview.arrayBuffer()), pdf);
  const ranged = await api(docPath, { headers: { Range: "bytes=0-4" } });
  assert.equal(ranged.status, 206);
  assert.equal(await ranged.text(), "%PDF-");
  const download = await api(docPath + "?download=1");
  assert.match(download.headers.get("content-disposition"), /^attachment/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), pdf);
  const latest = await workspace();
  assert.equal(
    latest.documents.filter((d) => d.orderId === created.order).length,
    2,
  );
  const admin = { password: credentials.password };
  const po = { ...admin, poNumber: prefix };
  assert.deepEqual(
    latest.orders.find((o) => o.id === created.order).resourceIds.sort(),
    [created.resource, created.secondResource].sort(),
  );
  await expectRejectedMutation(
    "deleteEntry",
    { id: created.entry, poNumber: prefix },
    400,
  );
  await expectRejectedMutation(
    "deleteEntry",
    { id: created.entry, password: "invalid-password", poNumber: prefix },
    403,
  );
  await expectRejectedMutation(
    "deleteEntry",
    { id: created.entry, ...admin, poNumber: prefix.toUpperCase() },
    400,
  );
  await expectRejectedMutation(
    "deleteDocument",
    { id: stableUploadId, password: "invalid-password" },
    403,
  );
  await expectRejectedMutation(
    "deleteOrder",
    { id: created.order, ...admin, poNumber: "another order" },
    400,
  );
  await expectRejectedMutation(
    "deleteCompany",
    { id: created.company, ...admin, companyName: "another company" },
    400,
  );
  assert.ok((await workspace()).entries.some((e) => e.id === created.entry));
  assert.equal((await api(docPath)).status, 200);
  await mutate("deleteEntry", { id: created.entry, ...po });
  assert.ok(!(await workspace()).entries.some((e) => e.id === created.entry));
  await mutate("deleteDocument", { id: stableUploadId, ...admin });
  assert.equal((await api("/api/documents/" + stableUploadId)).status, 404);
  assert.equal((await upload(pdf, stableUploadId)).status, 409);
  await assert.rejects(readFile(resolve(fileDir, stableUploadId)), {
    code: "ENOENT",
  });
  const third = await (await upload(pdf)).json();
  assert.equal(third.version, 3);
  created.documents.push(third.id);
  created.audit.push(third.id);
  created.entry = await mutate("saveEntry", draft);
  await mutate("deleteOrder", { id: created.order, ...po });
  let remaining = await workspace();
  assert.ok(!remaining.orders.some((o) => o.id === created.order));
  assert.ok(!remaining.entries.some((e) => e.orderId === created.order));
  assert.ok(!remaining.documents.some((d) => d.orderId === created.order));
  assert.ok(remaining.resources.some((r) => r.id === created.resource));
  assert.equal((await api("/api/documents/" + third.id)).status, 404);
  await assert.rejects(readFile(resolve(fileDir, third.id)), {
    code: "ENOENT",
  });

  // Delete a populated company. Other companies' records must survive intact.
  created.order = await mutate("saveOrder", {
    number: prefix + " cascade",
    companyId: created.company,
    resourceIds: [created.resource, created.secondResource],
  });
  created.entry = await mutate("saveEntry", {
    ...draft,
    orderId: created.order,
  });
  const attachment = await (await upload(pdf)).json();
  assert.equal(attachment.version, 1);
  created.documents.push(attachment.id);
  created.audit.push(attachment.id);
  const history = await workspace();
  const removeResource = { id: created.resource, resourceName: prefix, ...admin };
  await expectRejectedMutation("deleteResource", { ...removeResource, resourceName: "Wrong name" }, 400);
  await expectRejectedMutation("deleteResource", { ...removeResource, password: "incorrect-password" }, 403);
  assert.equal((await workspace()).resources.find((r) => r.id === created.resource).archivedAt, null);
  await mutate("deleteResource", removeResource);
  const archived = await workspace();
  const formerResource = archived.resources.find((r) => r.id === created.resource);
  assert.equal(formerResource.name, prefix);
  assert.equal(new Date(formerResource.archivedAt).toISOString(), formerResource.archivedAt);
  for (const key of ["orders", "entries", "documents", "inrOrders", "inrEntries", "inrDocuments"]) {
    assert.deepEqual(archived[key], history[key], key + " must survive resource deletion");
  }
  assert.equal((await api("/api/documents/" + attachment.id)).status, 200);
  await expectRejectedMutation("saveOrder", {
    number: prefix + " archived", companyId: created.company, resourceIds: [created.resource],
  }, 409);
  await expectRejectedMutation("saveEntry", { ...draft, orderId: created.order, month: "2025-12" }, 409);
  await expectRejectedMutation("saveInrOrder", {
    ...second, entryId: randomUUID(), poStartDate: "2026-01-01", poEndDate: "2026-01-31",
  }, 409);
  await mutate("saveEntry", { ...draft, orderId: created.order, id: created.entry, remark: "Historical correction" });
  await mutate("deleteCompany", {
    id: created.company,
    ...admin,
    companyName: prefix,
  });
  remaining = await workspace();
  for (const entity of [
    "companies",
    "resources",
    "orders",
    "entries",
    "documents",
    "inrOrders",
    "inrEntries",
    "inrDocuments",
  ]) {
    assert.deepEqual(
      remaining[entity].map((e) => e.id).sort(),
      initial[entity].map((e) => e.id).sort(),
      entity + " should match pre-test records",
    );
  }
  await assert.rejects(readFile(resolve(fileDir, attachment.id)), {
    code: "ENOENT",
  });
  await assert.rejects(readFile(resolve(fileDir, inrUploadId)), {
    code: "ENOENT",
  });
  const projectCompanyName = prefix + " projects";
  const otherCompanyName = prefix + " other projects";
  created.projectCompany = await mutate("saveCompany", { name: projectCompanyName, taxRate: 15 });
  created.otherCompany = await mutate("saveCompany", { name: otherCompanyName, taxRate: 25 });
  const maybank = await mutate("saveProject", { companyId: created.projectCompany, name: "Maybank" });
  const oracleOther = await mutate("saveProject", { companyId: created.projectCompany, name: "Data platform" });
  const airlines = await mutate("saveProject", { companyId: created.otherCompany, name: "Singapore Airlines" });
  const assignment = (projectId, dailyCost) => ({ projectId, dailyCost });
  created.multiResource = await mutate("saveResource", {
    name: "Ramu",
    companyId: created.projectCompany,
    projectAssignments: [assignment(maybank, 5000), assignment(oracleOther, 4700), assignment(airlines, 6000)],
  });
  const secondProjectResource = await mutate("saveResource", {
    name: "Priya",
    companyId: created.projectCompany,
    projectAssignments: [assignment(maybank, 4500)],
  });
  const projectHeader = {
    id: randomUUID(), companyId: created.projectCompany, projectId: maybank,
    number: "MAY-01", location: "Bengaluru", poStartDate: "2026-12-07", poEndDate: "2027-01-15",
    resources: [{ resourceId: created.multiResource, billingRate: 10000, authorisedDays: 20 },
      { resourceId: secondProjectResource, billingRate: 9000, authorisedDays: 12.5 }],
  };
  created.projectOrder = projectHeader.id;
  await expectRejectedMutation("saveProjectOrder", { ...projectHeader, id: randomUUID(), projectId: airlines }, 409);
  await expectRejectedMutation("saveProjectOrder", { ...projectHeader, id: randomUUID(), projectId: oracleOther }, 400);
  const firstBilling = {
    id: randomUUID(), resourceId: created.multiResource,
    month: "2026-12", workedDays: 20, billedDays: 20, unbilledDays: 10, remark: "Ten manually entered unbilled days",
  };
  await expectRejectedMutation("saveProjectOrder", {
    ...projectHeader, billingEntries: [firstBilling, { ...firstBilling, id: randomUUID() }],
  }, 409);
  assert.ok(!(await workspace()).inrOrders.some((order) => order.id === projectHeader.id));
  await mutate("saveProjectOrder", { ...projectHeader, billingEntries: [firstBilling] });
  const createdAt = (await workspace()).inrOrders.find((order) => order.id === projectHeader.id).createdAt;
  assert.equal(new Date(createdAt).toISOString(), createdAt);
  await mutate("saveProjectOrder", { ...projectHeader, billingEntries: [firstBilling] });
  const sharedFile = randomUUID();
  created.documents.push(sharedFile);
  created.audit.push(sharedFile);
  assert.equal((await upload(pdf, sharedFile, projectHeader.id)).status, 200);
  assert.equal((await upload(pdf, sharedFile, projectHeader.id)).status, 200);
  const projectBilling = { ...firstBilling, orderId: projectHeader.id };
  await expectRejectedMutation("saveProjectBilling", { ...projectBilling, unbilledDays: -1 }, 400);
  await expectRejectedMutation("saveProjectBilling", { ...projectBilling, id: randomUUID() }, 409);
  await expectRejectedMutation("saveProjectOrder", {
    ...projectHeader, edit: true, resources: [projectHeader.resources[1]],
  }, 409);
  await mutate("saveResource", {
    id: created.multiResource, name: "Ramu", companyId: created.projectCompany,
    projectAssignments: [assignment(maybank, 7000), assignment(oracleOther, 4700), assignment(airlines, 6000)],
  });
  await mutate("saveProjectBilling", { ...projectBilling, id: randomUUID(), month: "2027-01", workedDays: 35.5, billedDays: 40, unbilledDays: 10 });
  const afterExpiry = {
    ...projectBilling, id: randomUUID(), month: "2027-02", workedDays: 10, billedDays: 0,
    unbilledDays: 10, remark: "The promised PO did not arrive",
  };
  await mutate("saveProjectBilling", afterExpiry);
  const beforeDateChanges = await workspace();
  const savedEntry = beforeDateChanges.inrEntries.find((entry) => entry.id === firstBilling.id);
  const savedDoc = beforeDateChanges.inrDocuments.find((doc) => doc.id === sharedFile);
  for (const [start, end, entryStart, entryEnd] of [
    ["2026-12-12", "2026-12-19", "2026-12-12", "2026-12-19"],
    ["2024-02-01", "2024-02-29", "2026-12-01", "2026-12-31"],
    ["2029-08-15", "2029-08-25", "2026-12-01", "2026-12-31"],
  ]) {
    await mutate("saveProjectOrder", { ...projectHeader, edit: true, poStartDate: start, poEndDate: end });
    const state = await workspace();
    const changed = state.inrOrders.find((order) => order.id === projectHeader.id);
    assert.deepEqual([changed.poStartDate, changed.poEndDate, changed.createdAt], [start, end, createdAt]);
    assert.deepEqual(state.inrDocuments.find((doc) => doc.id === sharedFile), savedDoc);
    assert.deepEqual(state.inrEntries.find((entry) => entry.id === firstBilling.id), {
      ...savedEntry, poStartDate: entryStart, poEndDate: entryEnd,
    });
  }
  const augustOrder = { ...projectHeader, edit: true, poStartDate: "2029-08-15", poEndDate: "2029-08-25" };
  await mutate("saveProjectOrder", {
    ...augustOrder, billingEntries: [{ ...firstBilling, edit: true, month: "2029-08" }],
  });
  const moved = await workspace();
  assert.deepEqual(moved.inrEntries.find((entry) => entry.id === firstBilling.id), {
    ...savedEntry, month: "2029-08", poStartDate: augustOrder.poStartDate, poEndDate: augustOrder.poEndDate,
  });
  await expectRejectedMutation("saveProjectOrder", {
    ...augustOrder, poStartDate: "2028-01-01",
    billingEntries: [{ ...firstBilling, edit: true, month: afterExpiry.month }],
  }, 409);
  const rejected = await workspace();
  assert.deepEqual(rejected.inrOrders, moved.inrOrders);
  assert.deepEqual(rejected.inrEntries, moved.inrEntries);
  await mutate("saveProjectBilling", { ...projectBilling, edit: true, rate: 11000 });
  const corrected = (await workspace()).inrEntries.find((entry) => entry.id === firstBilling.id);
  assert.deepEqual(corrected, { ...savedEntry, rate: 11000, poStartDate: "2026-12-01", poEndDate: "2026-12-31" });
  await mutate("saveProjectBilling", { ...projectBilling, edit: true, rate: savedEntry.rate });
  await mutate("saveProjectOrder", {
    ...projectHeader, edit: true, resources: [
      { ...projectHeader.resources[0], authorisedDays: 25 },
      { ...projectHeader.resources[1], authorisedDays: undefined },
    ],
    billingEntries: [{ ...firstBilling, edit: true, workedDays: 30 }],
  });
  await mutate("saveProjectBilling", { ...projectBilling, id: randomUUID(), resourceId: secondProjectResource });
  const otherOrder = {
    ...projectHeader, id: randomUUID(), companyId: created.otherCompany, projectId: airlines, number: "AIR-01",
    resources: [{ resourceId: created.multiResource, billingRate: 12000 }],
  };
  created.otherProjectOrder = otherOrder.id;
  const fullBill = { ...firstBilling, id: randomUUID(), billingCoverage: "po", workedDays: 5, billedDays: 5, unbilledDays: 0 };
  await mutate("saveProjectOrder", { ...otherOrder, billingEntries: [fullBill] });
  const sparseState = await workspace();
  const sparseBill = sparseState.inrEntries.find(row => row.id === fullBill.id);
  assert.equal(sparseBill.billingCoverage, "po");
  assert.deepEqual(dashboardEntryCoverage(sparseBill, otherOrder), { start: otherOrder.poStartDate, end: otherOrder.poEndDate });
  // Simulate an old PO-form total that was saved against its opening month.
  // Adding a later individual bill must preserve the original period's scope.
  await client.query("UPDATE entries SET billing_coverage=NULL,worked_days=40,billed_days=40 WHERE id=$1", [fullBill.id]);
  const independentMonth = { ...projectBilling, id: randomUUID(), orderId: otherOrder.id, month: "2027-01",
    workedDays: 50, billedDays: 48, unbilledDays: 2 };
  await mutate("saveProjectBilling", independentMonth);
  // An older client can correct an existing full-period record without sending
  // a basis. The independent month can have more days than its calendar span.
  await mutate("saveProjectBilling", { ...firstBilling, id: fullBill.id, orderId: otherOrder.id, edit: true, workedDays: 6 });
  for (const [start, end, monthEnd] of [
    ["2026-12-07", "2026-12-10", "2027-01-31"], ["2026-12-07", "2027-01-15", "2027-01-15"],
  ]) {
    await mutate("saveProjectOrder", { ...otherOrder, edit: true, poStartDate: start, poEndDate: end });
    const state = await workspace();
    const periodOrder = state.inrOrders.find(row => row.id === otherOrder.id);
    const period = state.inrEntries.find(row => row.id === fullBill.id);
    const monthly = state.inrEntries.find(row => row.id === independentMonth.id);
    assert.equal(period.billingCoverage, "po");
    assert.equal(monthly.billingCoverage, "month");
    assert.deepEqual(dashboardEntryCoverage(period, periodOrder, 2), { start, end });
    assert.deepEqual(dashboardEntryCoverage(monthly, periodOrder, 2), { start: "2027-01-01", end: monthEnd });
  }
  // Correct a billed PO across companies and projects. Its months and document retain their IDs.
  created.correctionOrder = randomUUID();
  const original = { ...projectHeader, id: created.correctionOrder, number: "CORRECT-PO",
    resources: [{ resourceId: secondProjectResource, authorisedDays: 12, billingRate: 12000 }] };
  const firstMonth = { id: randomUUID(), resourceId: secondProjectResource, month: "2026-12",
    workedDays: 3, billedDays: 1, unbilledDays: 2, remark: "Original month" };
  const secondMonth = { ...firstMonth, id: randomUUID(), month: "2027-01",
    workedDays: 4, billedDays: 2, remark: "Retain this month" };
  await mutate("saveProjectOrder", { ...original, billingEntries: [firstMonth, secondMonth] });
  const correctionDocId = randomUUID();
  created.documents.push(correctionDocId);
  created.audit.push(correctionDocId);
  assert.equal((await upload(pdf, correctionDocId, original.id)).status, 200);
  const before = await workspace();
  const originalRecord = before.inrOrders.find((row) => row.id === original.id);
  const replacement = { resourceId: created.multiResource, previousResourceId: secondProjectResource,
    assignmentId: originalRecord.resourceTerms[0].assignmentId,
    authorisedDays: 8, billingRate: 15000 };
  const override = { ...original, edit: true, companyId: created.otherCompany, projectId: airlines,
    number: "REVISED-PO", location: "Chennai", poStartDate: "2024-02-03", poEndDate: "2024-02-20",
    resources: [replacement], billingEntries: [{ ...firstMonth, edit: true, resourceId: created.multiResource,
      month: "2024-02", rate: 14000, workedDays: 5, billedDays: 3, unbilledDays: 2,
      expenses: 600, bonus: 200, bgv: 70, remark: "Corrected month" }] };
  // Fail after reassignment and repricing would have started. No partial save can escape.
  await expectRejectedMutation("saveProjectOrder", { ...override, billingEntries: [
    { ...override.billingEntries[0], month: secondMonth.month },
  ] }, 409);
  const rolledBack = await workspace();
  for (const key of ["inrOrders", "inrEntries", "inrDocuments"]) assert.deepEqual(rolledBack[key], before[key]);
  await mutate("saveProjectOrder", override);
  const revised = await workspace();
  const revisedRecord = revised.inrOrders.find((row) => row.id === original.id);
  assert.deepEqual(revisedRecord, { ...originalRecord, companyId: override.companyId, projectId: override.projectId,
    number: override.number, location: override.location, poStartDate: override.poStartDate, poEndDate: override.poEndDate,
    resourceIds: [replacement.resourceId], authorisedDaysByResource: { [replacement.resourceId]: 8 },
    resourceTerms: [{ assignmentId: replacement.assignmentId, resourceId: replacement.resourceId, billingRate: 15000, dailyCost: 6000 }] });
  assert.deepEqual(revised.inrDocuments.find((row) => row.id === correctionDocId), before.inrDocuments.find((row) => row.id === correctionDocId));
  assert.deepEqual(Buffer.from(await (await api("/api/documents/" + correctionDocId)).arrayBuffer()), pdf);
  const revisedMonths = revised.inrEntries.filter((row) => row.orderId === original.id);
  assert.equal(revisedMonths.length, 2);
  for (const prior of before.inrEntries.filter((row) => row.orderId === original.id)) {
    const oldMonth = prior.id === secondMonth.id;
    assert.deepEqual(revisedMonths.find((row) => row.id === prior.id), {
      ...prior, companyId: override.companyId, resourceId: replacement.resourceId, rate: oldMonth ? 15000 : 14000,
      costPerDay: 6000, taxRate: 25, ...(oldMonth ? { poStartDate: "2027-01-01", poEndDate: "2027-01-31" } : {
        month: "2024-02", poStartDate: override.poStartDate, poEndDate: override.poEndDate,
        workedDays: 5, billedDays: 3, unbilledDays: 2, expenses: 600, bonus: 200, bgv: 70, remark: "Corrected month",
      }),
    });
  }
  function dashboardForOrder(snapshot, company, project) {
    return buildDashboardModel({ ...snapshot, entries: snapshot.inrEntries, orders: snapshot.inrOrders }, {
      scope: "Company", company, project, users: [], date: { mode: "all" }, dateSort: "",
    }).orders.find((row) => row.id === original.id);
  }
  assert.equal(dashboardForOrder(revised, original.companyId, original.projectId), undefined);
  const revisedTotals = dashboardForOrder(revised, override.companyId, override.projectId);
  assert.deepEqual([revisedTotals.worked, revisedTotals.billed, revisedTotals.revenue, revisedTotals.cost,
    revisedTotals.extras, revisedTotals.tax, revisedTotals.profit], [9, 5, 72000, 54000, 870, 18000, -870]);
  const rateEdit = { ...override, resources: [{ resourceId: replacement.resourceId, authorisedDays: 8, billingRate: 16000 }],
    billingEntries: [] };
  await mutate("saveProjectOrder", rateEdit);
  await mutate("saveProjectOrder", rateEdit);
  const repriced = await workspace();
  const rateTotals = dashboardForOrder(repriced, override.companyId, override.projectId);
  assert.deepEqual([rateTotals.count, rateTotals.revenue, rateTotals.tax, rateTotals.profit], [2, 80000, 20000, 5130]);
  const projectData = await workspace();
  const sharedOrder = projectData.inrOrders.find((order) => order.id === projectHeader.id);
  assert.equal(sharedOrder.createdAt, createdAt, "Retrying and editing a PO must preserve its creation timestamp");
  assert.deepEqual(sharedOrder.resourceIds.sort(), [created.multiResource, secondProjectResource].sort());
  assert.equal(sharedOrder.poStartDate, "2026-12-07");
  assert.equal(sharedOrder.poEndDate, "2027-01-15");
  assert.deepEqual(sharedOrder.authorisedDaysByResource, { [created.multiResource]: 25, [secondProjectResource]: 12.5 });
  assert.equal(projectData.inrDocuments.filter((doc) => doc.orderId === sharedOrder.id).length, 1);
  assert.deepEqual(projectData.inrEntries.filter((entry) => entry.orderId === sharedOrder.id && entry.resourceId === created.multiResource)
    .map((entry) => [entry.month, entry.costPerDay, entry.rate, entry.taxRate, entry.workedDays, entry.billedDays, entry.unbilledDays]),
    [["2027-02", 5000, 10000, 15, 10, 0, 10], ["2027-01", 5000, 10000, 15, 35.5, 40, 10], ["2026-12", 5000, 10000, 15, 30, 20, 10]]);
  assert.equal(projectData.inrOrders.find((order) => order.id === otherOrder.id).resourceTerms[0].dailyCost, 6000);
  const reversePeople = new Map([[created.multiResource, secondProjectResource], [secondProjectResource, created.multiResource]]);
  const swap = { ...projectHeader, edit: true, resources: sharedOrder.resourceTerms.map((line) => ({
    assignmentId: line.assignmentId, previousResourceId: line.resourceId, resourceId: reversePeople.get(line.resourceId),
    billingRate: line.billingRate,
  })) };
  await mutate("saveProjectOrder", swap);
  const swapped = await workspace();
  for (const entry of projectData.inrEntries.filter((row) => row.orderId === sharedOrder.id)) {
    const changed = swapped.inrEntries.find((row) => row.id === entry.id);
    assert.equal(changed.resourceId, reversePeople.get(entry.resourceId));
    assert.deepEqual([changed.month, changed.rate, changed.workedDays], [entry.month, entry.rate, entry.workedDays]);
  }
  await mutate("saveProjectOrder", swap);
  const replayed = await workspace();
  assert.deepEqual(replayed.inrOrders, swapped.inrOrders);
  assert.deepEqual(replayed.inrEntries, swapped.inrEntries);
  await mutate("saveProjectOrder", { ...swap, resources: sharedOrder.resourceTerms });
  const beforeArchive = await workspace();
  await mutate("deleteResource", { id: created.multiResource, resourceName: "Ramu", ...admin });
  const afterArchive = await workspace();
  assert.deepEqual(afterArchive.inrOrders, beforeArchive.inrOrders);
  assert.deepEqual(afterArchive.inrEntries, beforeArchive.inrEntries);
  await expectRejectedMutation("saveProjectOrder", {
    ...otherOrder, id: randomUUID(), number: "AIR-02",
  }, 409);
  await expectRejectedMutation("saveProjectBilling", { ...projectBilling, id: randomUUID(), month: "2027-03" }, 409);
  await mutate("saveProjectBilling", { ...projectBilling, edit: true, remark: "Historical correction" });
  await mutate("deleteEntry", { id: projectBilling.id, poNumber: projectHeader.number, ...admin });
  assert.equal((await workspace()).inrOrders.find((order) => order.id === projectHeader.id).resourceIds.length, 2);
  await mutate("deleteCompany", { id: created.projectCompany, companyName: projectCompanyName, ...admin });
  assert.equal((await workspace()).resources.find((resource) => resource.id === created.multiResource).companyId, created.otherCompany);
  assert.ok((await workspace()).inrOrders.some((order) => order.id === otherOrder.id));
  await mutate("deleteCompany", { id: created.otherCompany, companyName: otherCompanyName, ...admin });
  await assert.rejects(readFile(resolve(fileDir, sharedFile)), { code: "ENOENT" });
  assert.equal((await api("/api/logout", { method: "POST" })).status, 200);
  assert.equal((await api(docPath)).status, 401);
  console.log(
    "Passed: admin access, case-insensitive email sign-in, password resets and session revocation, authenticated billing, project and cross-company assignments, cost snapshots, shared PO files, upload replay, preview/download, password and exact-name checks, resource deletion with preserved history, scoped cascading deletes and private file cleanup.",
  );
} finally {
  instance.kill();
  await client.query("BEGIN");
  try {
    await client.query(
      "DELETE FROM audit_events WHERE entity_id=ANY($1::uuid[])",
      [[...created.audit, ...created.users]],
    );
    await client.query("DELETE FROM login_limits WHERE bucket=ANY($1::text[])", [created.users]);
    await client.query("DELETE FROM operators WHERE id=ANY($1::uuid[])", [created.users]);
    for (const orderId of [created.order, created.inrOrder, created.projectOrder, created.otherProjectOrder, created.correctionOrder].filter(Boolean)) {
      await client.query("DELETE FROM documents WHERE order_id=$1", [orderId]);
      await client.query("DELETE FROM entries WHERE order_id=$1", [orderId]);
      await client.query("DELETE FROM assignments WHERE order_id=$1", [
        orderId,
      ]);
      await client.query("DELETE FROM orders WHERE id=$1", [orderId]);
    }
    if (created.resource)
      await client.query("DELETE FROM resources WHERE id=$1", [
        created.resource,
      ]);
    if (created.secondResource)
      await client.query("DELETE FROM resources WHERE id=$1", [
        created.secondResource,
      ]);
    if (created.company)
      await client.query("DELETE FROM companies WHERE id=$1", [
        created.company,
      ]);
    const projectCompanies = [created.projectCompany, created.otherCompany].filter(Boolean);
    await client.query("DELETE FROM resources WHERE company_id=ANY($1::uuid[])", [projectCompanies]);
    await client.query("DELETE FROM companies WHERE id=ANY($1::uuid[])", [projectCompanies]);
    await client.query("COMMIT");
    for (const id of created.documents)
      await unlink(resolve(fileDir, id)).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}
