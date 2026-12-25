import { assignLoad } from "@/lib/ops";
import type { LoadRecord } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { driverId?: string; load?: LoadRecord };
    if (!body.driverId || !body.load) {
      return Response.json({ error: "driverId and load are required" }, { status: 400 });
    }
    const assignment = await assignLoad(String(body.driverId).slice(0, 40), body.load);
    return Response.json({ assignment });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Assign failed" }, { status: 400 });
  }
}
