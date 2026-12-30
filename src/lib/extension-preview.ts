import { sanitizeExtensionLoad } from "@/lib/extension-normalize";
import type { LoadRecord } from "@/lib/types";

export function previewExtensionLoads(rawLoads: unknown[]): LoadRecord[] {
  const loads: LoadRecord[] = [];
  const seen = new Set<string>();
  for (const raw of rawLoads) {
    const load = sanitizeExtensionLoad(raw);
    if (!load || seen.has(load.id)) continue;
    seen.add(load.id);
    loads.push({
      ...load,
      equipmentGroup: load.equipment,
      loadSize: load.loadSize,
      deadheadMiles: null,
      qualityScore: 0,
      scoreBasis: "Synced from the signed-in board tab.",
      scoreBreakdown: {},
      counterOffer: null,
      meetsTargetRpm: false,
      withinMaxDeadhead: true,
      equipmentMatch: 1,
      loadedRpm: load.postedRate && load.loadedMiles ? Math.round((load.postedRate / load.loadedMiles) * 100) / 100 : null,
      allInRpm: load.postedRate && load.loadedMiles ? Math.round((load.postedRate / load.loadedMiles) * 100) / 100 : null,
    });
  }
  return loads;
}

export function mergeExtensionLoads<T extends { loads: LoadRecord[]; topPicks: LoadRecord[]; summary: { total: number; liveLoads: number } }>(
  scout: T,
  held: LoadRecord[],
): T {
  if (!held.length) return scout;
  const ids = new Set(scout.loads.map((load) => load.id));
  const missing = held.filter((load) => !ids.has(load.id));
  if (!missing.length) return scout;
  const loads = [...missing, ...scout.loads];
  const topPicks = [...missing, ...scout.topPicks.filter((load) => !missing.some((item) => item.id === load.id))].slice(0, 5);
  return {
    ...scout,
    loads,
    topPicks,
    summary: {
      ...scout.summary,
      total: loads.length,
      liveLoads: loads.filter((load) => load.sourceKind === "live").length,
    },
  };
}
