import { formatLoadSize } from "@/lib/cargo";
import { normalizePickupDate, pickupInRange } from "@/lib/pickup";
import type { LoadRecord } from "@/lib/types";

export type LoadTypeFilter = "both" | "full" | "partial";

export type ScoutSearchFilters = {
  dateStart: string;
  dateEnd: string;
  maxDeadhead: number;
  loadType: LoadTypeFilter;
  lengthFt: number | null;
  searchBackHours: number;
  reference?: string | Date;
};

export function parseLoadType(raw: string | null | undefined): LoadTypeFilter {
  const value = String(raw ?? "").trim().toLowerCase();
  if (value === "full") return "full";
  if (value === "partial") return "partial";
  return "both";
}

export function parseIsoDate(raw: string | null | undefined): string {
  const value = String(raw ?? "").trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

export function parsePositiveNumber(raw: string | number | null | undefined, max: number): number | null {
  if (raw == null || raw === "") return null;
  const value = Number(String(raw).replace(/,/g, "").trim());
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.min(max, value);
}

export function parseSearchBackHours(raw: string | number | null | undefined): number {
  const value = Number(raw);
  return [1, 4, 12, 24, 48, 72].includes(value) ? value : 24;
}

export function loadSizeKind(loadSize: string | null | undefined): "full" | "partial" | "" {
  const label = formatLoadSize(loadSize);
  if (label === "Full") return "full";
  if (label === "Partial") return "partial";
  return "";
}

export function parseAgeMinutes(age: string | null | undefined): number | null {
  const text = String(age ?? "").trim().toLowerCase();
  if (!text) return null;
  const days = text.match(/(\d+(?:\.\d+)?)\s*(?:d|day|days)\b/);
  const hours = text.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/);
  const minutes = text.match(/(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b/);
  if (days) return Math.round(Number(days[1]) * 24 * 60);
  if (hours || minutes) {
    return Math.round((hours ? Number(hours[1]) * 60 : 0) + (minutes ? Number(minutes[1]) : 0));
  }
  if (/^\d+(?:\.\d+)?$/.test(text)) return Math.round(Number(text));
  return null;
}

export function formatUsDate(iso: string): string {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso;
  return `${match[2]}/${match[3]}/${match[1]}`;
}

export function isBoardLoad(load: { source?: string; seenOn?: string[]; alsoOn?: string[] }): boolean {
  const names = [load.source, ...(load.seenOn ?? []), ...(load.alsoOn ?? [])];
  return names.some((name) => name === "Trucker Tools" || name === "DAT One" || name === "TruckSmarter");
}

export function applyScoutSearchFilters(loads: LoadRecord[], filters: ScoutSearchFilters): LoadRecord[] {
  return loads.filter((load) => {
    const boardLoad = isBoardLoad(load);
    if (boardLoad) {
      const limit = filters.maxDeadhead ? filters.maxDeadhead + 50 : 0;
      if (limit && load.deadheadMiles != null && load.deadheadMiles > limit) return false;
      return true;
    }
    if (filters.dateStart || filters.dateEnd) {
      const parsed = normalizePickupDate(load.pickupDate, filters.reference ?? new Date());
      if (!parsed) return false;
      if (!pickupInRange(load.pickupDate, filters.dateStart, filters.dateEnd, filters.reference)) return false;
    }
    if (filters.maxDeadhead && load.deadheadMiles != null && load.deadheadMiles > filters.maxDeadhead) return false;
    const kind = loadSizeKind(load.loadSize);
    if (filters.loadType === "full" && kind === "partial") return false;
    if (filters.loadType === "partial" && kind === "full") return false;
    if (filters.lengthFt && load.lengthFt != null && load.lengthFt > filters.lengthFt) return false;
    if (filters.searchBackHours && load.ageMinutes != null && load.ageMinutes > filters.searchBackHours * 60) return false;
    return true;
  });
}
