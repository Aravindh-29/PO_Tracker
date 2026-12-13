import { requireActor } from "@/server/auth";
import { uploadDocument } from "@/server/documents";
import { endpoint } from "@/server/http";

export const runtime = "nodejs";
export async function POST(request: Request) {
  return endpoint(async () => {
    await requireActor();
    return uploadDocument(request);
  });
}
