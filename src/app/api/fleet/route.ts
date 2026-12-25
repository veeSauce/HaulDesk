import { eldConnectorStatus } from "@/lib/eld";
import { liveFleet } from "@/lib/ops";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [drivers, eld] = await Promise.all([liveFleet(), eldConnectorStatus(false)]);
    const liveCount = drivers.filter((driver) => driver.telemetryKind === "live").length;
    return Response.json(
      {
        generatedAt: new Date().toISOString(),
        telemetryKind: eld.live && liveCount ? "live" : "simulated",
        telemetryLabel: eld.live && liveCount
          ? `${eld.badge}. ${liveCount} live vehicle location${liveCount === 1 ? "" : "s"}. Drivers without a matching live vehicle stay labeled simulated.`
          : "ELD: Simulated. Markers follow interstate coordinates and are not a connected truck GPS account.",
        eld,
        drivers,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Fleet failed" }, { status: 500 });
  }
}
