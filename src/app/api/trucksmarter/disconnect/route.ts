import { disconnectTruckSmarterSession } from "@/lib/trucksmarter-session";
import { withViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return withViewer(request, async () => {
    const status = await disconnectTruckSmarterSession();
    return Response.json({ status }, { headers: { "cache-control": "private, no-store" } });
  });
}
