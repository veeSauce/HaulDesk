import { disconnectTruckerToolsSession } from "@/lib/trucker-tools-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST() {
  const status = await disconnectTruckerToolsSession();
  return Response.json({ status }, { headers: { "cache-control": "private, no-store" } });
}
