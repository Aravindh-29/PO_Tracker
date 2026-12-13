import { unlink } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { transaction } from "./db";

export function documentRoot() {
  const configured = process.env.PO_DOCUMENT_DIR || ".private/po-documents";
  const root = resolve(/* turbopackIgnore: true */ configured);
  for (const directory of ["public", ".next"]) {
    const fromDirectory = relative(resolve(/* turbopackIgnore: true */ directory), root);
    if (fromDirectory !== ".." && !fromDirectory.startsWith(".." + sep) && !isAbsolute(fromDirectory))
      throw new Error("Private documents cannot be stored in a web or build directory.");
  }
  return root;
}

// Metadata has already been removed. Failed disk removals remain durably queued.
export async function clearRemovedDocumentFiles() {
  const dir = documentRoot();
  for (;;) {
    const count = await transaction(async (client) => {
      const queued = await client.query<{ id: string }>(
        "SELECT id FROM document_file_removals ORDER BY queued_at,id LIMIT 64 FOR UPDATE SKIP LOCKED",
      );
      for (const { id } of queued.rows) {
        const path = resolve(/* turbopackIgnore: true */ dir, id);
        try {
          await unlink(/* turbopackIgnore: true */ path);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
        await client.query("DELETE FROM document_file_removals WHERE id=$1", [
          id,
        ]);
      }
      return queued.rows.length;
    });
    if (count < 64) return;
  }
}

let nextRetry = 0;
export async function retryFileRemovals() {
  if (Date.now() < nextRetry) return;
  nextRetry = Date.now() + 60000;
  await clearRemovedDocumentFiles().catch(() =>
    console.error("Private document removals will be retried."),
  );
}
