import { updateMilestone } from "@/lib/ops";
import type { DriverMilestone } from "@/lib/types";

export const dynamic = "force-dynamic";

const ALLOWED: DriverMilestone[] = ["assigned", "arrived_pickup", "loaded", "in_transit", "delivered"];

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { driverId?: string; milestone?: DriverMilestone };
    if (!body.driverId || !body.milestone || !ALLOWED.includes(body.milestone)) {
      return Response.json({ error: "driverId and a valid milestone are required" }, { status: 400 });
    }
    const assignment = await updateMilestone(String(body.driverId).slice(0, 40), body.milestone);
    return Response.json({ assignment });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Milestone failed" }, { status: 400 });
  }
}
