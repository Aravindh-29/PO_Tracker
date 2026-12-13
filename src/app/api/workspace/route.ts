import { requireActor } from "@/server/auth";
import { endpoint, jsonBody } from "@/server/http";
import { mutateWorkspace } from "@/server/mutations";
import { getWorkspace } from "@/server/workspace";

export const dynamic = "force-dynamic";
export async function GET() {
  return endpoint(async () => getWorkspace(await requireActor()));
}
export async function POST(request: Request) {
  return endpoint(async () =>
    // One purchase order can submit billing and remarks for up to 250 resources.
    mutateWorkspace(await requireActor(), await jsonBody(request, 4 * 1024 * 1024)),
  );
}
