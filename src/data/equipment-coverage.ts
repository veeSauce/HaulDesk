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
  loadSize = "Full",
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
    loadSize,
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
  lane("r-p1200", "53' Reefer", "Chicago", "Milwaukee", "WI", 1200, 420, 92, "Partial"),
  lane("r-p1850", "53' Reefer", "Joliet", "Madison", "WI", 1850, 480, 145, "Partial"),
  lane("r-p2000", "53' Reefer", "Chicago", "South Bend", "IN", 2000, 510, 95, "Partial"),
  lane("r-p4200", "53' Reefer", "Aurora", "Grand Rapids", "MI", 4200, 640, 180, "Partial"),
  lane("r-p8500", "53' Reefer", "Chicago", "Des Moines", "IA", 8500, 780, 330, "Partial"),
  lane("v-p1200", "53' Dry Van", "Chicago", "Rockford", "IL", 1200, 380, 90, "Partial"),
  lane("v-p1850", "53' Dry Van", "Joliet", "Peoria", "IL", 1850, 410, 160, "Partial"),
  lane("v-p2000", "53' Dry Van", "Chicago", "Gary", "IN", 2000, 360, 35, "Partial"),
  lane("v-p4200", "53' Dry Van", "Elgin", "Fort Wayne", "IN", 4200, 590, 165, "Partial"),
  lane("v-p8500", "53' Dry Van", "Chicago", "Cincinnati", "OH", 8500, 820, 300, "Partial"),
  lane("f-p1200", "48' Flatbed", "Chicago", "Joliet", "IL", 1200, 340, 40, "Partial"),
  lane("f-p1850", "48' Flatbed", "Aurora", "Davenport", "IA", 1850, 450, 170, "Partial"),
  lane("f-p2000", "48' Flatbed", "Chicago", "Kankakee", "IL", 2000, 390, 60, "Partial"),
  lane("f-p4200", "48' Flatbed", "Joliet", "Springfield", "IL", 4200, 620, 200, "Partial"),
  lane("f-p8500", "48' Flatbed", "Chicago", "Indianapolis", "IN", 8500, 760, 185, "Partial"),
  lane("sb-1800", "26' Box Truck", "Chicago", "Aurora", "IL", 1800, 280, 40, "Partial"),
  lane("sb-4500", "Straight Truck", "Joliet", "Rockford", "IL", 4500, 360, 90, "Partial"),
  lane("sb-8200", "26' Box Truck", "Chicago", "Milwaukee", "WI", 8200, 490, 92, "Full"),
];
