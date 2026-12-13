import { updateAdminProfile } from "@/server/admin-users";
import { requireActor } from "@/server/auth";
import { endpoint, jsonBody } from "@/server/http";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return endpoint(async () => {
    await requireActor();
    const { id } = await context.params;
    return updateAdminProfile(id, await jsonBody(request));
  });
}
