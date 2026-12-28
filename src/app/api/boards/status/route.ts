import { allBoardSessions, freightFinderStatus } from "@/lib/board-session";
import { LOAD_BOARDS } from "@/lib/load-boards";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const sessions = Object.fromEntries(allBoardSessions().map((item) => [item.id, item]));
  const freightFinder = await freightFinderStatus();
  return Response.json(
    {
      boards: LOAD_BOARDS.map((board) => ({
        id: board.id,
        session: sessions[board.id] ?? null,
        note: board.id === "freightfinder" ? freightFinder.note : sessions[board.id]?.note ?? "",
        live: board.id === "freightfinder" ? freightFinder.live : undefined,
      })),
    },
    { headers: { "cache-control": "private, no-store" } },
  );
}
