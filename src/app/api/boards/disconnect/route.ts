import { disconnectBoard } from "@/lib/board-session";
import { loadBoardById } from "@/lib/load-boards";
import { disconnectTruckerToolsSession } from "@/lib/trucker-tools-session";
import { withViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return withViewer(request, async () => {
  const body = (await request.json().catch(() => ({}))) as { id?: string };
  const id = String(body.id ?? "").trim();
  if (!loadBoardById(id)) {
    return Response.json({ error: "Unknown load board." }, { status: 400, headers: { "cache-control": "private, no-store" } });
  }
  if (id === "truckertools") {
    const status = await disconnectTruckerToolsSession();
    return Response.json({ status: { id, connected: false, note: status.note, updatedAt: status.updatedAt } }, { headers: { "cache-control": "private, no-store" } });
  }
  return Response.json({ status: disconnectBoard(id) }, { headers: { "cache-control": "private, no-store" } });
  });
}
