import type { LoadRecord } from "@/lib/types";

type CoverageLoad = Omit<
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
>;

function lane(
  id: string,
  equipment: string,
  originCity: string,
  destCity: string,
  destState: string,
  weightLbs: number,
  postedRate: number,
  miles: number,
): CoverageLoad {
  return {
    id: `sample-equip-${id}`,
    source: "Sample equipment coverage",
    sourceId: id,
    sourceUrl: "",
    sourceKind: "sample",
    originCity,
    originState: "IL",
    destCity,
    destState,
    equipment,
    loadSize: "Full",
    weightLbs: weightLbs > 0 ? weightLbs : null,
    lengthLabel: equipment.match(/\d+'/)?.[0]?.replace("'", " ft") ?? "",
    commodity: "Sample coverage lane — not a live posting",
    pickupDate: "2026-12-28",
    loadedMiles: miles,
    loadedMilesBasis: "sample estimate",
    postedRate,
    rateNote: "Sample posted rate",
    broker: "Sample Broker — not a live posting",
  };
}

/** Labeled sample lanes so every DAT class and the weight caps can be checked when live boards omit them. */
export const EQUIPMENT_COVERAGE_LOADS: CoverageLoad[] = [
  lane("v", "53' Dry Van", "Joliet", "Dallas", "TX", 42000, 2450, 925),
  lane("f", "48' Flatbed", "Chicago", "Kansas City", "MO", 47000, 2100, 510),
  lane("r", "53' Reefer", "Chicago", "Atlanta", "GA", 43000, 2300, 715),
  lane("s", "Moving Van", "Aurora", "Indianapolis", "IN", 41000, 980, 180),
  lane("n", "Conestoga", "Rockford", "Minneapolis", "MN", 44000, 1650, 400),
  lane("c", "40' Container", "Chicago", "Memphis", "TN", 42000, 1750, 530),
  lane("d", "Step Deck", "Elgin", "Louisville", "KY", 46500, 1900, 390),
  lane("k", "RGN Lowboy", "Joliet", "Houston", "TX", 53000, 4200, 1080),
  lane("b", "Pneumatic Dry Bulk", "Peoria", "St. Louis", "MO", 48000, 1400, 170),
  lane("z", "Hazmat Van", "Chicago", "Detroit", "MI", 40000, 1600, 280),
  lane("o", "Power Only", "Gary", "Columbus", "OH", 0, 900, 250),
  lane("t", "Stainless Tanker", "Chicago", "Cleveland", "OH", 46000, 1850, 345),
  lane("v-heavy", "53' Dry Van", "Chicago", "Nashville", "TN", 46500, 2200, 470),
  lane("r-heavy", "53' Reefer", "Chicago", "Charlotte", "NC", 45000, 2400, 760),
  lane("f-heavy", "48' Flatbed", "Chicago", "Omaha", "NE", 49000, 2050, 470),
  lane("k-heavy", "RGN Lowboy", "Joliet", "Dallas", "TX", 66000, 5100, 925),
];
