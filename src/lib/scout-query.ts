import type { ScoutResult } from "@/lib/types";

export type ScoutQueryInput = {
  origin: string;
  maxDeadhead: string | number;
  destination: string;
  destDeadhead: string | number;
  equipment: string;
  equipmentMode?: string;
  loadType: string;
  lengthFt?: string | number | null;
  weightLbs?: string | number | null;
  dateStart: string;
  dateEnd: string;
};

const CLIENT_CACHE_KEY = "hauldesk.scoutQueryCache.v1";

function normText(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function normNumber(value: string | number | null | undefined): string {
  const raw = String(value ?? "").replace(/,/g, "").trim();
  if (!raw) return "";
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? String(parsed) : raw.toLowerCase();
}

function normEquipment(value: string): string {
  return value
    .split(",")
    .map((part) => part.trim().toUpperCase())
    .filter(Boolean)
    .sort()
    .join(",");
}

export function localCacheDate(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function parseCacheDate(value: string | null | undefined): string {
  const raw = String(value ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : localCacheDate();
}

export function scoutQueryKey(input: ScoutQueryInput, cacheDate: string): string {
  return [
    cacheDate,
    normText(input.origin),
    normNumber(input.maxDeadhead),
    normText(input.destination),
    normNumber(input.destDeadhead),
    normEquipment(input.equipment),
    String(input.equipmentMode || "all").trim().toLowerCase() || "all",
    String(input.loadType || "both").trim().toLowerCase() || "both",
    normNumber(input.lengthFt),
    normNumber(input.weightLbs),
    String(input.dateStart || "").trim(),
    String(input.dateEnd || "").trim(),
  ].join("|");
}

type ClientCacheStore = {
  date: string;
  entries: Record<string, ScoutResult>;
};

function readClientStore(): ClientCacheStore | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CLIENT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ClientCacheStore;
    if (!parsed || typeof parsed !== "object" || typeof parsed.date !== "string" || !parsed.entries) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function readClientScoutCache(queryKey: string, cacheDate: string): ScoutResult | null {
  const store = readClientStore();
  if (!store || store.date !== cacheDate) return null;
  const hit = store.entries[queryKey];
  return hit && Array.isArray(hit.loads) ? hit : null;
}

export function writeClientScoutCache(queryKey: string, cacheDate: string, result: ScoutResult) {
  if (typeof window === "undefined") return;
  const store = readClientStore();
  const entries = store && store.date === cacheDate ? { ...store.entries } : {};
  entries[queryKey] = result;
  const keys = Object.keys(entries);
  if (keys.length > 24) {
    for (const extra of keys.slice(0, keys.length - 24)) delete entries[extra];
  }
  try {
    window.localStorage.setItem(CLIENT_CACHE_KEY, JSON.stringify({ date: cacheDate, entries }));
  } catch {
    // Ignore quota errors; the server cache still holds the same-day result.
  }
}
