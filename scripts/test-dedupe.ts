import { mergeCrossPlatformLoads } from "../src/lib/dedupe";
import type { LoadRecord } from "../src/lib/types";

function load(partial: Partial<LoadRecord> & Pick<LoadRecord, "id" | "source" | "originCity" | "destCity">): LoadRecord {
  return {
    sourceId: "",
    sourceUrl: "",
    sourceKind: "live",
    originState: "IL",
    destState: "TX",
    equipment: "Van",
    equipmentGroup: "van",
    loadSize: "Full",
    weightLbs: 40000,
    pickupDate: "2026-12-26",
    loadedMiles: 920,
    loadedMilesBasis: "posted",
    deadheadMiles: 20,
    postedRate: null,
    rateNote: "No rate posted",
    loadedRpm: null,
    allInRpm: null,
    broker: "Hidden (sign-up required)",
    qualityScore: 20,
    scoreBasis: "",
    scoreBreakdown: {},
    counterOffer: null,
    meetsTargetRpm: false,
    withinMaxDeadhead: true,
    equipmentMatch: 1,
    ...partial,
  };
}

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

const merged = mergeCrossPlatformLoads([
  load({
    id: "trulos-1",
    source: "Trulos",
    sourceId: "T-100",
    originCity: "Chicago",
    destCity: "Dallas",
    postedRate: 2400,
    rateNote: "Posted",
    broker: "Acme Logistics",
    qualityScore: 70,
  }),
  load({
    id: "l123-1",
    source: "123Loadboard",
    originCity: "Chicago",
    destCity: "Dallas",
    postedRate: null,
    broker: "Hidden (sign-up required)",
    qualityScore: 18,
  }),
  load({
    id: "dat-1",
    source: "DAT One",
    sourceId: "D-9",
    originCity: "Chicago",
    destCity: "Dallas",
    postedRate: 2380,
    broker: "Acme Logistics LLC",
    qualityScore: 68,
  }),
  load({
    id: "tql-other",
    source: "TQL Carrier Dashboard",
    originCity: "Chicago",
    destCity: "Houston",
    destState: "TX",
    postedRate: 1800,
    broker: "TQL",
  }),
  load({
    id: "trulos-diff-broker",
    source: "Trulos",
    originCity: "Joliet",
    destCity: "Atlanta",
    destState: "GA",
    postedRate: 2100,
    broker: "North Star Freight",
  }),
  load({
    id: "dat-diff-broker",
    source: "DAT One",
    originCity: "Joliet",
    destCity: "Atlanta",
    destState: "GA",
    postedRate: 2080,
    broker: "Blue Line Transport",
  }),
]);

assert(merged.duplicatesMerged === 2, `expected 2 merged duplicates, got ${merged.duplicatesMerged}`);
assert(merged.loads.length === 4, `expected 4 unique loads, got ${merged.loads.length}`);

const chicago = merged.loads.find((row) => row.originCity === "Chicago" && row.destCity === "Dallas");
assert(chicago, "merged Chicago-Dallas load missing");
assert(chicago?.source === "Trulos", `richest record should stay Trulos, got ${chicago?.source}`);
assert(chicago?.postedRate === 2400, "richest record should keep the posted rate");
assert(chicago?.broker === "Acme Logistics", "richest record should keep broker details");
assert(chicago?.seenOn?.join("|") === "Trulos|123Loadboard|DAT One", `seenOn mismatch: ${chicago?.seenOn?.join("|")}`);
assert(chicago?.alsoOn?.join("|") === "123Loadboard|DAT One", `alsoOn mismatch: ${chicago?.alsoOn?.join("|")}`);

const houston = merged.loads.find((row) => row.destCity === "Houston");
assert(houston?.alsoOn?.length === 0, "unique TQL load should not list other boards");

const atlanta = merged.loads.filter((row) => row.destCity === "Atlanta");
assert(atlanta.length === 2, "different brokers on the same lane should stay separate");

const idMatch = mergeCrossPlatformLoads([
  load({
    id: "trulos-ref",
    source: "Trulos",
    sourceId: "REF-7788",
    originCity: "Chicago",
    destCity: "Dallas",
    broker: "North Star Freight",
    postedRate: 2000,
  }),
  load({
    id: "dat-ref",
    source: "DAT One",
    sourceId: "REF-7788",
    originCity: "Chicago",
    destCity: "Dallas",
    broker: "Blue Line Transport",
    postedRate: 2600,
  }),
]);
assert(idMatch.duplicatesMerged === 1, "matching reference IDs should merge even if brokers differ");
assert(idMatch.loads.length === 1, "matching reference IDs should collapse to one record");
assert(idMatch.loads[0].seenOn?.includes("Trulos") && idMatch.loads[0].seenOn?.includes("DAT One"), "merged ID match should list both boards");
assert(Boolean(idMatch.loads[0].postedRate), "merged ID match should keep a posted rate");

console.log("dedupe tests passed");
