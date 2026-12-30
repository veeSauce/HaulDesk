import { playwrightStatus } from "@/lib/playwright-engine/detect";
import { withViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return withViewer(request, async () => {
    const status = await playwrightStatus();
    return Response.json({ status }, { headers: { "cache-control": "private, no-store" } });
  });
}
