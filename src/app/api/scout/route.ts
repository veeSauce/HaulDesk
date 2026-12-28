import { refreshAgentWatch } from "@/lib/agent";
import { logEvent } from "@/lib/ops";
import { latestScout, scoutLoads } from "@/lib/scout";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function clamp(n: number, min: number, max: number, fallback: number) {
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const refresh = url.searchParams.get("refresh") === "1";
  const origin = (url.searchParams.get("origin") ?? "Chicago, IL").slice(0, 60);
  const equipment = (url.searchParams.get("equipment") ?? "V").slice(0, 60);
  const equipmentMode = (url.searchParams.get("equipmentMode") ?? "all").slice(0, 8);
  const maxWeightLbs = url.searchParams.get("maxWeightLbs");
  const classCaps = (url.searchParams.get("classCaps") ?? "").slice(0, 80);
  const targetRpm = clamp(Number(url.searchParams.get("targetRpm") ?? "2.25"), 0.5, 8, 2.25);
  const maxDeadhead = clamp(Number(url.searchParams.get("maxDeadhead") ?? "100"), 10, 400, 100);
  const pickupRaw = (url.searchParams.get("pickupDate") ?? "").slice(0, 10);
  const pickupDate = /^\d{4}-\d{2}-\d{2}$/.test(pickupRaw) ? pickupRaw : "";
  try {
    if (!refresh) {
      const cached = await latestScout();
      if (
        cached &&
        cached.origin.toLowerCase() === origin.toLowerCase() &&
        (cached.pickupDate || "") === pickupDate &&
        cached.equipment === equipment &&
        (cached.equipmentMode || "all") === equipmentMode &&
        (cached.maxWeightLbs ?? null) === (maxWeightLbs ? Number(maxWeightLbs) : null) &&
        (cached.classCaps || "") === classCaps &&
        cached.cargoSchema === 1 &&
        cached.pickupSchema === 1 &&
        cached.equipmentSchema === 4
      ) {
        return Response.json(cached, { headers: { "cache-control": "no-store" } });
      }
    }
    const result = await scoutLoads({ origin, equipment, equipmentMode, maxWeightLbs, classCaps, targetRpm, maxDeadhead, pickupDate, refresh: true });
    const live = result.sources.filter((s) => s.kind === "live" && s.ok).map((s) => s.board);
    await logEvent(
      "scout",
      `Scouted ${result.summary.total} loads from ${origin}. Live boards: ${live.join(", ") || "none"}. Merged ${result.summary.duplicatesMerged} cross-platform duplicates. Sample/cached fallbacks labeled in the table.`,
      result.summary.liveLoads ? "info" : "warning",
    );
    await refreshAgentWatch().catch(() => undefined);
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Scout failed" },
      { status: 500 },
    );
  }
}
