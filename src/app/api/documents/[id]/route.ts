import { requireActor } from "@/server/auth";
import { readDocument } from "@/server/documents";
import { endpoint } from "@/server/http";

export const runtime = "nodejs";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return endpoint(async () => {
    await requireActor();
    return readDocument(request, (await context.params).id);
  });
}
