import { allBoardSessions, freightFinderStatus } from "@/lib/board-session";
import { LOAD_BOARDS } from "@/lib/load-boards";
import { truckerToolsSessionPublic } from "@/lib/trucker-tools-session";
import { truckSmarterSessionPublic } from "@/lib/trucksmarter-session";
import { playwrightAvailable } from "@/lib/playwright-engine/detect";
import { withViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return withViewer(request, async () => {
    const sessions = Object.fromEntries(allBoardSessions().map((item) => [item.id, item]));
    const freightFinder = await freightFinderStatus();
    const truckerTools = truckerToolsSessionPublic();
    const truckSmarter = truckSmarterSessionPublic();
    const playwright = await playwrightAvailable();
    return Response.json(
      {
        playwright,
        boards: LOAD_BOARDS.map((board) => ({
          id: board.id,
          session: sessions[board.id] ?? null,
          note: board.id === "freightfinder" ? freightFinder.note : board.id === "truckertools" ? truckerTools.note : board.id === "trucksmarter" ? truckSmarter.note : sessions[board.id]?.note ?? "",
          live: board.id === "freightfinder" ? freightFinder.live : board.id === "truckertools" ? truckerTools.connected : board.id === "trucksmarter" ? truckSmarter.connected : undefined,
        })),
      },
      { headers: { "cache-control": "private, no-store" } },
    );
  });
}
