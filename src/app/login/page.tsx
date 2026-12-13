import { redirect } from "next/navigation";
import { currentActor } from "@/server/auth";
import Login from "@/components/Login";
export const dynamic = "force-dynamic";
export default async function LoginPage() {
  if (await currentActor()) redirect("/");
  return <Login />;
}
