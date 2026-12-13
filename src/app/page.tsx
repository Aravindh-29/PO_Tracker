import { redirect } from "next/navigation";
import { currentActor } from "@/server/auth";
import { getWorkspace } from "@/server/workspace";
import Tracker from "@/components/Tracker";

export const dynamic = "force-dynamic";
type Params = { view?: string; id?: string; q?: string };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  const actor = await currentActor();
  if (!actor) redirect("/login");
  const [data, params] = await Promise.all([getWorkspace(actor), searchParams]);
  if (params.view === "orders-new" || params.view === "billing" || params.view === "documents") {
    const destination = new URLSearchParams({ view: "orders" });
    const entry = params.view === "billing"
      ? data.entries.find((entry) => entry.id === params.id)
      : undefined;
    let id = params.id;
    if (params.view === "billing" && id !== "new") id = entry ? entry.orderId + "/edit/" + entry.id : undefined;
    if (params.view === "documents" && id === "new") id = undefined;
    if (id) destination.set("id", id);
    if (params.q) destination.set("q", params.q);
    redirect("/?" + destination);
  }
  return <Tracker initial={data} start={params} />;
}
