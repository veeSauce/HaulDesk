import { datConnectorStatus } from "@/lib/dat";
import { datSessionPublic } from "@/lib/dat-session";
import { eldConnectorStatus } from "@/lib/eld";
import { withViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withViewer(request, async () => {
    const [datApi, eld] = await Promise.all([datConnectorStatus(false), eldConnectorStatus(false)]);
    const session = datSessionPublic();
    const dat = session.phase === "idle"
      ? datApi
      : {
          ...datApi,
          configured: datApi.configured || session.connected,
          connected: datApi.connected || session.connected,
          badge: session.connected || datApi.connected ? "LIVE" : session.phase === "failed" || session.phase === "blocked" ? "AUTH FAILED" : datApi.badge,
          note: session.note,
          checkedAt: session.updatedAt,
        };
    return Response.json(
      {
        connectors: [dat, eld],
        dat,
        eld,
      },
      { headers: { "cache-control": "no-store" } },
    );
  });
}
