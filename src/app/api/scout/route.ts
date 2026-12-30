import { requireIdentity } from "../../../../cursor/identity";
import { refreshAgentWatch } from "@/lib/agent";
import { logEvent } from "@/lib/ops";
import { sameDayScoutQuery, scoutLoads } from "@/lib/scout";
import { parseCacheDate, scoutQueryKey } from "@/lib/scout-query";
import { runAsViewer } from "@/lib/viewer";
import { parseIsoDate, parseLoadType, parsePositiveNumber, parseSearchBackHours } from "@/lib/search-filters";
import { parseEquipmentMode, parseEquipmentSelection, serializeEquipmentSelection } from "@/lib/equipment";
import { playwrightAvailable } from "@/lib/playwright-engine/detect";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function clamp(n: number, min: number, max: number, fallback: number) {
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const refresh = url.searchParams.get("refresh") === "1";
  const origin = (url.searchParams.get("origin") ?? "Chicago, IL").slice(0, 60);
  const destination = (url.searchParams.get("destination") ?? "").trim().slice(0, 60);
  const equipment = (url.searchParams.get("equipment") ?? "V").slice(0, 60);
  const equipmentMode = (url.searchParams.get("equipmentMode") ?? "all").slice(0, 8);
  const maxWeightLbs = url.searchParams.get("maxWeightLbs");
  const classCaps = (url.searchParams.get("classCaps") ?? "").slice(0, 80);
  const targetRpm = clamp(Number(url.searchParams.get("targetRpm") ?? "2.25"), 0.5, 8, 2.25);
  const maxDeadhead = clamp(Number(url.searchParams.get("maxDeadhead") ?? "150"), 1, 999, 150);
  const destDeadhead = clamp(Number(url.searchParams.get("destDeadhead") ?? String(maxDeadhead)), 1, 999, maxDeadhead);
  const dateStart = parseIsoDate(url.searchParams.get("dateStart") ?? url.searchParams.get("pickupDate"));
  const dateEnd = parseIsoDate(url.searchParams.get("dateEnd")) || dateStart;
  const loadType = parseLoadType(url.searchParams.get("loadType"));
  const lengthFt = parsePositiveNumber(url.searchParams.get("lengthFt"), 99);
  const includeDeadhead = url.searchParams.get("includeDeadhead") !== "0";
  const searchBackHours = parseSearchBackHours(url.searchParams.get("searchBackHours"));
  const queryDat = url.searchParams.get("queryDat") === "1";
  const extensionRequested = url.searchParams.get("extension") === "1";
  const preferExtension = extensionRequested && !(await playwrightAvailable());
  const cacheOnly = url.searchParams.get("cacheOnly") === "1";
  const cacheDate = parseCacheDate(url.searchParams.get("cacheDate"));
  const equipmentKey = serializeEquipmentSelection(parseEquipmentSelection(equipment));
  const queryKey = scoutQueryKey({
    origin,
    maxDeadhead,
    destination,
    destDeadhead,
    equipment: equipmentKey,
    equipmentMode: parseEquipmentMode(equipmentMode),
    loadType,
    lengthFt,
    weightLbs: maxWeightLbs,
    dateStart,
    dateEnd,
  }, cacheDate);
  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;
  try {
    return await runAsViewer(identity.sub, async () => {
    if (cacheOnly || (!refresh && !preferExtension)) {
      const cached = await sameDayScoutQuery(identity.sub, queryKey, cacheDate);
      if (cached) return Response.json(cached, { headers: { "cache-control": "no-store" } });
      if (cacheOnly) return Response.json({ miss: true }, { headers: { "cache-control": "no-store" } });
    }
    const result = await scoutLoads({
      origin,
      destination,
      equipment,
      equipmentMode,
      maxWeightLbs,
      classCaps,
      targetRpm,
      maxDeadhead,
      destDeadhead,
      pickupDate: dateStart,
      dateStart,
      dateEnd,
      loadType,
      lengthFt,
      includeDeadhead,
      searchBackHours,
      refresh: true,
      queryDat,
      preferExtension,
      owner: identity.sub,
      cacheDate,
    });
    const live = result.sources.filter((s) => s.kind === "live" && s.ok).map((s) => s.board);
    await logEvent(
      "scout",
      `Scouted ${result.summary.total} loads from ${origin}. Live boards: ${live.join(", ") || "none"}. Merged ${result.summary.duplicatesMerged} cross-platform duplicates. Sample/cached fallbacks labeled in the table.`,
      result.summary.liveLoads ? "info" : "warning",
    );
    await refreshAgentWatch().catch(() => undefined);
    return Response.json(result, { headers: { "cache-control": "no-store" } });
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Scout failed" },
      { status: 500 },
    );
  }
}
