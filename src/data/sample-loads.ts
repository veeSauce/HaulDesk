import type { LoadRecord } from "@/lib/types";

/** Illustrative lanes used only when a public board is unreachable and no cache exists. */
export const SAMPLE_LOADS: Omit<
  LoadRecord,
  | "deadheadMiles"
  | "loadedRpm"
  | "allInRpm"
  | "qualityScore"
  | "scoreBasis"
  | "scoreBreakdown"
  | "counterOffer"
  | "meetsTargetRpm"
  | "withinMaxDeadhead"
  | "equipmentMatch"
  | "equipmentGroup"
>[] = [
  {
    id: "sample-trulos-1",
    source: "Trulos",
    sourceId: "sample-1",
    sourceUrl: "https://www.trulos.com/load-board/",
    sourceKind: "sample",
    originCity: "Joliet",
    originState: "IL",
    destCity: "Dallas",
    destState: "TX",
    equipment: "Van",
    loadSize: "Full",
    weightLbs: 42000,
    pickupDate: "2026-12-26",
    loadedMiles: 925,
    loadedMilesBasis: "sample estimate",
    postedRate: 2450,
    rateNote: "Sample posted rate",
    broker: "Sample Broker — not a live posting",
  },
  {
    id: "sample-trulos-2",
    source: "Trulos",
    sourceId: "sample-2",
    sourceUrl: "https://www.trulos.com/load-board/",
    sourceKind: "sample",
    originCity: "Chicago",
    originState: "IL",
    destCity: "Atlanta",
    destState: "GA",
    equipment: "Reefer",
    loadSize: "Full",
    weightLbs: 38000,
    pickupDate: "2026-12-27",
    loadedMiles: 715,
    loadedMilesBasis: "sample estimate",
    postedRate: 2100,
    rateNote: "Sample posted rate",
    broker: "Sample Broker — not a live posting",
  },
  {
    id: "sample-tql-1",
    source: "TQL Carrier Dashboard",
    sourceId: "sample-3",
    sourceUrl: "https://carrierdashboard.tql.com/LoadSearch",
    sourceKind: "sample",
    originCity: "Chicago",
    originState: "IL",
    destCity: "Kansas City",
    destState: "MO",
    equipment: "Van / 53 ft",
    loadSize: "FTL",
    weightLbs: 28000,
    pickupDate: "2026-12-26",
    loadedMiles: 510,
    loadedMilesBasis: "sample estimate",
    postedRate: 1450,
    rateNote: "Sample posted rate",
    broker: "TQL (sample)",
  },
  {
    id: "sample-123-1",
    source: "123Loadboard",
    sourceId: "sample-4",
    sourceUrl: "https://www.123loadboard.com/find-loads/",
    sourceKind: "sample",
    originCity: "Aurora",
    originState: "IL",
    destCity: "Indianapolis",
    destState: "IN",
    equipment: "Van",
    loadSize: "TL",
    weightLbs: 22000,
    pickupDate: "12/26",
    loadedMiles: 180,
    loadedMilesBasis: "sample estimate",
    postedRate: null,
    rateNote: "Sample row — rate hidden",
    broker: "Hidden (sample)",
  },
];
