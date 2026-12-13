import test from "node:test";
import assert from "node:assert/strict";
import { boundedBody, checkOrigin, endpoint, HttpError, sessionTransport } from "../src/server/http.ts";
import { safeDocumentName } from "../src/server/document-name.ts";

test("a session requires the HTTPS deployment origin or a loopback-only HTTP configuration", () => {
  assert.equal(sessionTransport("localhost:3210", "http://127.0.0.1:3210"), "loopback");
  assert.equal(sessionTransport("[::1]:3210", undefined), "loopback");
  assert.equal(sessionTransport("finance.example", undefined), null);
  assert.equal(sessionTransport("finance.example", "http://localhost:3210"), null);
  assert.equal(sessionTransport("localhost:3210", "http://finance.example"), null);
  assert.equal(sessionTransport("localhost:3210", "https://finance.example"), "secure");
  assert.equal(sessionTransport("localhost:3210", "invalid"), null);
});

test("browser writes check the deployment origin, including its scheme", () => {
  const url = "http://127.0.0.1:3210";
  const previous = process.env.APP_URL;
  process.env.APP_URL = url;
  try {
    const request = (site, origin) => new Request(url, { headers: { "sec-fetch-site": site, ...(origin && { origin }) } });
    assert.doesNotThrow(() => checkOrigin(request("same-origin", url)));
    assert.doesNotThrow(() => checkOrigin(request("same-site", "http://localhost:3210")));
    assert.throws(() => checkOrigin(request("same-site", undefined)), { status: 403 });
    assert.throws(() => checkOrigin(request("same-site", "https://localhost:3210")), { status: 403 });
    assert.throws(() => checkOrigin(request("cross-site", "https://other.example")), { status: 403 });
  } finally {
    if (previous === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = previous;
  }
});

test("bounded body accepts the exact limit and applies it to requests with no declared length", async () => {
  const body = () => new Request("https://finance.example", { method: "POST", body: "abcd" });
  assert.equal((await boundedBody(body(), 4)).toString(), "abcd");
  await assert.rejects(boundedBody(body(), 3), { status: 413 });
});

test("throttled responses carry the remaining wait without caching the response", async () => {
  const response = await endpoint(async () => { throw new HttpError(429, "Try later.", 73); });
  assert.equal(response.headers.get("Retry-After"), "73");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("download names use the detected type and retain supported filenames", () => {
  assert.equal(safeDocumentName("PO 23.PDF", "application/pdf"), "PO 23.PDF");
  assert.equal(safeDocumentName("receipt.jpeg", "image/jpeg"), "receipt.jpeg");
  assert.equal(safeDocumentName("directory/invoice.tmp", "application/pdf"), "invoice.pdf");
  assert.equal(safeDocumentName("..", "image/png"), "PO document.png");
  assert.equal(safeDocumentName("NUL.pdf", "application/pdf"), "_NUL.pdf");
  assert.equal(safeDocumentName("very".repeat(150) + ".PDF", "application/pdf").length, 200);
});
