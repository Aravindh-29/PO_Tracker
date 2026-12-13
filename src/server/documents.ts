import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import { z } from "zod";
import { pool, transaction } from "./db";
import { boundedBody, checkOrigin, HttpError } from "./http";
import type { DocumentMeta } from "./types";
import { requireActor } from "./auth";
import { safeDocumentName } from "./document-name";
import { documentRoot } from "./doc-storage";

const maxFileSize = 20 * 1024 * 1024;
const documentId = z.string().uuid();

function contentType(bytes: Buffer) {
  if (bytes.subarray(0, 5).toString("ascii") === "%PDF-")
    return "application/pdf";
  if (
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])))
    return "image/jpeg";
  throw new HttpError(415, "Choose a PDF, PNG, or JPEG document.");
}

export async function uploadDocument(request: Request) {
  checkOrigin(request);
  const contentHeader = request.headers.get("content-type") || "";
  if (!contentHeader.toLowerCase().startsWith("multipart/form-data;"))
    throw new HttpError(415, "Send a file using multipart form data.");
  const body = await boundedBody(request, maxFileSize + 64 * 1024);
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(body), {
      headers: { "Content-Type": contentHeader },
    }).formData();
  } catch {
    throw new HttpError(
      400,
      "Could not read the upload. Select the file again.",
    );
  }
  const file = form.get("file");
  if (!(file instanceof File) || !file.size)
    throw new HttpError(400, "Select a non-empty file.");
  if (file.size > maxFileSize)
    throw new HttpError(413, "The maximum file size is 20 MB.");
  const orderId = documentId.parse(form.get("orderId"));
  const note = z
    .string()
    .trim()
    .max(2000)
    .parse(form.get("note") || "");
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = contentType(bytes);
  const name = safeDocumentName(file.name, mime);
  const uploadId = form.get("uploadId");
  const id = uploadId === null ? randomUUID() : documentId.parse(uploadId);
  const dir = documentRoot();
  const path = resolve(/* turbopackIgnore: true */ dir, id);
  let written = false;
  try {
    return await transaction(async (client) => {
      const actor = await requireActor(client);
      const order = await client.query(
        "SELECT id FROM orders WHERE id=$1 FOR UPDATE",
        [orderId],
      );
      if (!order.rowCount)
        throw new HttpError(404, "Purchase order not found.");
      if (uploadId) {
        // A retry after a dropped response must return the existing attachment.
        const result = await client.query(
          "SELECT order_id,name,size,mime_type,version,uploaded_by FROM documents WHERE id=$1",
          [id],
        );
        const existing = result.rows[0];
        if (existing) {
          if (
            existing.order_id !== orderId ||
            safeDocumentName(existing.name, mime) !== name ||
            Number(existing.size) !== file.size ||
            existing.mime_type !== mime ||
            existing.uploaded_by !== actor.id ||
            !(await readFile(/* turbopackIgnore: true */ path)).equals(bytes)
          )
            throw new HttpError(
              409,
              "This upload identifier belongs to a different file.",
            );
          return { ok: true, id, version: existing.version };
        }
        // Do not recreate a file deleted after a successful upload response was lost.
        const previous = await client.query(
          "SELECT 1 FROM audit_events WHERE action='uploadDocument' AND entity_id=$1 LIMIT 1",
          [id],
        );
        if (previous.rowCount)
          throw new HttpError(409, "This document has already been deleted.");
      }
      const revision = await client.query(
        `UPDATE orders SET document_revision=greatest(document_revision,
           (SELECT coalesce(max(version),0) FROM documents WHERE order_id=$1))+1
         WHERE id=$1 RETURNING document_revision AS next`,
        [orderId],
      );
      await mkdir(/* turbopackIgnore: true */ dir, {
        recursive: true,
        mode: 0o700,
      });
      await writeFile(/* turbopackIgnore: true */ path, bytes, {
        flag: "wx",
        mode: 0o600,
      });
      written = true;
      await client.query(
        "INSERT INTO documents(id,order_id,name,mime_type,size,version,note,uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [
          id,
          orderId,
          name,
          mime,
          file.size,
          revision.rows[0].next,
          note,
          actor.id,
        ],
      );
      await client.query(
        "INSERT INTO audit_events(operator_id,action,entity_id) VALUES($1,'uploadDocument',$2)",
        [actor.id, id],
      );
      return { ok: true, id, version: revision.rows[0].next };
    });
  } catch (error) {
    // A connection can drop while COMMIT is acknowledged. Never delete a committed document.
    if (written) {
      const present = await pool
        .query("SELECT id FROM documents WHERE id=$1", [id])
        .catch(() => null);
      if (present && !present.rowCount)
        await unlink(/* turbopackIgnore: true */ path).catch(() => {});
    }
    throw error;
  }
}

function requestedRange(header: string, size: number) {
  const range = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!range || (!range[1] && !range[2])) return null;
  const start = range[1]
    ? Number(range[1])
    : Math.max(0, size - Number(range[2]));
  const end =
    range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
  return Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start <= end &&
    start < size
    ? { start, end }
    : null;
}

export async function getDocumentPreview(id: string) {
  if (!documentId.safeParse(id).success) return null;
  const result = await pool.query<
    Pick<DocumentMeta, "name" | "type" | "size" | "version" | "orderId"> & {
      orderNumber: string;
      workflow: string;
    }
  >(
    `SELECT d.name, d.mime_type AS type, d.size, d.version,
            d.order_id AS "orderId", o.number AS "orderNumber", o.workflow
       FROM documents d JOIN orders o ON o.id = d.order_id
      WHERE d.id = $1`,
    [id],
  );
  return result.rows[0] ?? null;
}

export async function readDocument(request: Request, id: string) {
  if (!documentId.safeParse(id).success)
    throw new HttpError(404, "Document not found.");
  const doc = (
    await pool.query("SELECT name,mime_type,size FROM documents WHERE id=$1", [
      id,
    ])
  ).rows[0];
  if (!doc) throw new HttpError(404, "Document not found.");
  const download = new URL(request.url).searchParams.get("download") === "1";
  const filename = encodeURIComponent(safeDocumentName(doc.name, doc.mime_type)).replaceAll("'", "%27");
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Content-Type": doc.mime_type,
    "Accept-Ranges": "bytes",
    "Content-Disposition":
      (download ? "attachment" : "inline") + "; filename*=UTF-8''" + filename,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "frame-ancestors 'self'; default-src 'none'",
  });
  const rangeHeader = request.headers.get("range");
  const range = rangeHeader
    ? requestedRange(rangeHeader, doc.size)
    : { start: 0, end: doc.size - 1 };
  if (!range) {
    headers.set("Content-Range", "bytes */" + doc.size);
    return new Response(null, { status: 416, headers });
  }
  const dir = documentRoot();
  const path = resolve(/* turbopackIgnore: true */ dir, id);
  const handle = await open(/* turbopackIgnore: true */ path, "r").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT")
        throw new HttpError(404, "The file is unavailable in private storage.");
      throw error;
    },
  );
  headers.set("Content-Length", String(range.end - range.start + 1));
  if (rangeHeader)
    headers.set(
      "Content-Range",
      "bytes " + range.start + "-" + range.end + "/" + doc.size,
    );
  const stream = Readable.toWeb(
    handle.createReadStream(range),
  ) as ReadableStream<Uint8Array<ArrayBuffer>>;
  return new Response(stream, { status: rangeHeader ? 206 : 200, headers });
}
