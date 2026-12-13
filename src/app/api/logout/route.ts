import { signOut } from "@/server/auth";
import { checkOrigin, endpoint } from "@/server/http";

export async function POST(request: Request) {
  return endpoint(async () => {
    checkOrigin(request);
    return signOut();
  });
}
