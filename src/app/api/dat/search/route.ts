import { refreshDatSession, type DatSearchParams } from "@/lib/dat-session";
import { withViewer } from "@/lib/viewer";
import { EQUIPMENT_CLASSES, parseEquipmentSelection } from "@/lib/equipment";
import { parseIsoDate, parseLoadType, parsePositiveNumber, parseSearchBackHours } from "@/lib/search-filters";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function text(value: unknown, max: number) {
  return String(value ?? "").trim().slice(0, max);
}

const DAT_EQUIPMENT_LABELS: Record<string, string> = {
  V: "Vans (Standard)",
  F: "Flatbeds",
  R: "Reefers",
  S: "Vans (Specialized)",
  SB: "Box Truck",
  N: "Conestoga",
  C: "Containers",
  D: "Decks (Standard)",
  K: "Decks (Specialized)",
  B: "Dry Bulk",
  Z: "Hazardous Materials",
  O: "Other Equipment",
  T: "Tankers",
};

export async function POST(request: Request) {
  return withViewer(request, async () => {
  const body = (await request.json().catch(() => ({}))) as Partial<DatSearchParams> & Record<string, unknown>;
  const maxWeight = Number(body.maxWeightLbs);
  const deadhead = Number(body.maxDeadhead);
  const destDeadhead = Number(body.destDeadhead);
  const rpm = Number(body.minRatePerMile);
  const codes = parseEquipmentSelection(text(body.equipment, 60) || "V");
  const dateStart = parseIsoDate(text(body.dateStart, 10) || text(body.pickupDate, 10));
  const dateEnd = parseIsoDate(text(body.dateEnd, 10)) || dateStart;
  const params: DatSearchParams = {
    origin: text(body.origin, 60) || "Chicago, IL",
    destination: text(body.destination, 60),
    equipment: text(body.equipment, 60) || "V",
    equipmentMode: text(body.equipmentMode, 8) || "all",
    equipmentLabels: codes.map((code) => DAT_EQUIPMENT_LABELS[code] || EQUIPMENT_CLASSES.find((item) => item.code === code)?.label || code),
    maxWeightLbs: Number.isFinite(maxWeight) && maxWeight > 0 ? Math.min(Math.round(maxWeight), 80000) : null,
    pickupDate: dateStart,
    dateStart,
    dateEnd,
    maxDeadhead: Number.isFinite(deadhead) ? Math.min(999, Math.max(1, Math.round(deadhead))) : 150,
    destDeadhead: Number.isFinite(destDeadhead) ? Math.min(999, Math.max(1, Math.round(destDeadhead))) : 150,
    loadType: parseLoadType(text(body.loadType, 16)),
    lengthFt: parsePositiveNumber(body.lengthFt as string | number | null, 99),
    includeDeadhead: body.includeDeadhead !== false && String(body.includeDeadhead ?? "1") !== "0",
    searchBackHours: parseSearchBackHours(body.searchBackHours as string | number | undefined),
    minRatePerMile: Number.isFinite(rpm) ? Math.min(8, Math.max(0.5, rpm)) : 2.25,
  };
  const status = await refreshDatSession(params);
  return Response.json({ status }, { status: 202, headers: { "cache-control": "private, no-store" } });
  });
}
