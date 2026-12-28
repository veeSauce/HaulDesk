import { datSessionStatus } from "@/lib/dat-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const status = await datSessionStatus();
  return Response.json({ status }, { headers: { "cache-control": "private, no-store" } });
}
