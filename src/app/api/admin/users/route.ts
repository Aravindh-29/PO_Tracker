import { createAdmin, listUsers } from "@/server/admin-users";
import { requireActor } from "@/server/auth";
import { endpoint, jsonBody } from "@/server/http";

export async function GET() {
  return endpoint(async () => {
    await requireActor();
    return listUsers();
  });
}

export async function POST(request: Request) {
  return endpoint(async () => {
    await requireActor();
    const result = await createAdmin(await jsonBody(request));
    return Response.json(result, {
      status: 201,
      headers: { "Cache-Control": "private, no-store" },
    });
  });
}
