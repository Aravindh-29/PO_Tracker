import { signIn } from "@/server/auth";
import { endpoint, jsonBody } from "@/server/http";

export const runtime = "nodejs";
export async function POST(request: Request) {
  return endpoint(async () => signIn(await jsonBody(request), request.url));
}
