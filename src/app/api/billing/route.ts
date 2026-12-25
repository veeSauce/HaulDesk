import { billingSnapshot, setPlanId, type PlanId } from "@/lib/billing";
import { logEvent } from "@/lib/ops";

export const dynamic = "force-dynamic";

export async function GET() {
  const snapshot = await billingSnapshot();
  return Response.json(snapshot, { headers: { "cache-control": "no-store" } });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { planId?: PlanId };
    if (body.planId !== "base" && body.planId !== "base_voice") {
      return Response.json({ error: "planId must be base or base_voice" }, { status: 400 });
    }
    await setPlanId(body.planId);
    await logEvent(
      "billing",
      body.planId === "base_voice"
        ? "Demo tier switcher enabled Base + Voice AI Add-On."
        : "Demo tier switcher returned the workspace to the Base Operations Plan.",
      "info",
      { planId: body.planId },
    );
    return Response.json(await billingSnapshot(), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Billing update failed" }, { status: 400 });
  }
}
