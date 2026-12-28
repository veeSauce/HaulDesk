import { disconnectDatSession } from "@/lib/dat-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST() {
  const status = await disconnectDatSession();
  return Response.json({ status }, { headers: { "cache-control": "private, no-store" } });
}
