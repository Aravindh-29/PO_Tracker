import { resetAdminPassword } from "@/server/admin-users";
import { requireActor } from "@/server/auth";
import { endpoint, jsonBody } from "@/server/http";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return endpoint(async () => {
    await requireActor();
    const { id } = await context.params;
    return resetAdminPassword(id, await jsonBody(request));
  });
}
