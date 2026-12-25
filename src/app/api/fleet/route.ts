import { liveFleet } from "@/lib/ops";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const drivers = await liveFleet();
    return Response.json(
      {
        generatedAt: new Date().toISOString(),
        telemetryLabel: "Live Simulated ELD Telemetry — ready for Motive/Samsara feed",
        drivers,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Fleet failed" }, { status: 500 });
  }
}
