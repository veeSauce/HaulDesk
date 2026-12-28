import { refreshDatSession } from "@/lib/dat-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST() {
  const status = await refreshDatSession();
  return Response.json({ status }, { status: 202, headers: { "cache-control": "private, no-store" } });
}
