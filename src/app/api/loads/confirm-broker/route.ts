import { confirmBroker } from "@/lib/picks";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { loadId?: string; load_id?: string; note?: string };
    const picked = await confirmBroker(String(body.loadId ?? body.load_id ?? ""), String(body.note ?? ""));
    return Response.json({ picked }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not confirm broker reply" }, { status: 400 });
  }
}
