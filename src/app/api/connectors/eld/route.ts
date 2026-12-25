import { eldConnectorStatus, saveEldSettings } from "@/lib/eld";

export const dynamic = "force-dynamic";

export async function GET() {
  const eld = await eldConnectorStatus(false);
  return Response.json({ eld }, { headers: { "cache-control": "no-store" } });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { provider?: string; fleetId?: string };
    const eld = await saveEldSettings(String(body.provider ?? ""), String(body.fleetId ?? ""));
    return Response.json({ eld }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not save ELD settings" }, { status: 400 });
  }
}
