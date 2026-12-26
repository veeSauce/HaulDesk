import { assignLoad } from "@/lib/ops";
import { readPickedLoad } from "@/lib/picks";
import type { LoadRecord } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { driverId?: string; load?: LoadRecord };
    if (!body.driverId || !body.load) {
      return Response.json({ error: "driverId and load are required" }, { status: 400 });
    }
    const picked = await readPickedLoad(String(body.load.id ?? ""));
    if (!picked || picked.lifecycle !== "confirmed") {
      return Response.json({ error: "Assign to Driver is available after the broker confirms the load." }, { status: 400 });
    }
    const assignment = await assignLoad(String(body.driverId).slice(0, 40), body.load);
    return Response.json({ assignment });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Assign failed" }, { status: 400 });
  }
}
