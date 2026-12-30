import { parseEquipmentSelection } from "@/lib/equipment";
import { parseIsoDate, parsePositiveNumber } from "@/lib/search-filters";
import { refreshTruckSmarterSession, type TruckSmarterSearchParams } from "@/lib/trucksmarter-session";
import { withViewer } from "@/lib/viewer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function text(value: unknown, max: number) {
  return String(value ?? "").trim().slice(0, max);
}

export async function POST(request: Request) {
  return withViewer(request, async () => {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const maxWeight = Number(body.maxWeightLbs);
    const deadhead = Number(body.maxDeadhead);
    const destDeadhead = Number(body.destDeadhead);
    const codes = parseEquipmentSelection(text(body.equipment, 60) || "V");
    const dateStart = parseIsoDate(text(body.dateStart, 10) || text(body.pickupDate, 10));
    const dateEnd = parseIsoDate(text(body.dateEnd, 10)) || dateStart;
    const params: TruckSmarterSearchParams = {
      origin: text(body.origin, 60) || "Chicago, IL",
      destination: text(body.destination, 60),
      equipmentLabels: codes,
      equipmentCodes: codes,
      maxWeightLbs: Number.isFinite(maxWeight) && maxWeight > 0 ? Math.min(Math.round(maxWeight), 80000) : null,
      dateStart,
      dateEnd,
      maxDeadhead: Number.isFinite(deadhead) ? Math.min(999, Math.max(1, Math.round(deadhead))) : 150,
      destDeadhead: Number.isFinite(destDeadhead) ? Math.min(999, Math.max(1, Math.round(destDeadhead))) : 150,
      lengthFt: parsePositiveNumber(body.lengthFt as string | number | null, 99),
    };
    const status = await refreshTruckSmarterSession(params);
    return Response.json({ status }, { status: 202, headers: { "cache-control": "private, no-store" } });
  });
}
