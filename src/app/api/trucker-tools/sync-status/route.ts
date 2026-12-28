import { truckerToolsSessionStatus } from "@/lib/trucker-tools-session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const status = await truckerToolsSessionStatus();
  return Response.json({ status }, { headers: { "cache-control": "private, no-store" } });
}
