import { readFailureScreenshot } from "@/lib/playwright-engine/diagnostics";
import type { PlaywrightBoardId } from "@/lib/playwright-engine/paths";
import { withViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BOARDS = new Set<PlaywrightBoardId>(["dat", "truckertools", "trucksmarter"]);

export async function GET(request: Request) {
  return withViewer(request, async () => {
    const board = new URL(request.url).searchParams.get("board") as PlaywrightBoardId | null;
    if (!board || !BOARDS.has(board)) {
      return Response.json({ error: "Choose DAT One, Trucker Tools, or TruckSmarter." }, { status: 400, headers: { "cache-control": "private, no-store" } });
    }
    try {
      const shot = await readFailureScreenshot(board);
      return new Response(shot.bytes, {
        headers: {
          "content-type": "image/png",
          "cache-control": "private, no-store",
        },
      });
    } catch {
      return Response.json({ error: "No failure screenshot is available for that board." }, { status: 404, headers: { "cache-control": "private, no-store" } });
    }
  });
}
