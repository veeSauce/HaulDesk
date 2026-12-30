const CITY_RE = /^[A-Za-z][A-Za-z .'-]{0,40}$/;
const UI_WORDS = /\b(load board|my loads|search|filter|sign in|log in|log out|sign out|origin|destination|pickup|delivery|anywhere|address)\b/i;

export function titleCase(value: string) {
  return value.toLowerCase().replace(/\b[a-z]/g, (ch) => ch.toUpperCase()).trim();
}

export function parseCityState(value: string): { city: string; state: string } {
  const match = String(value || "").replace(/\s+/g, " ").trim().match(/^(.+?),\s*([A-Za-z]{2})\b/);
  if (!match) return { city: "", state: "" };
  return { city: titleCase(match[1]), state: match[2].toUpperCase() };
}

export function isRealCityState(city: string, state: string) {
  const cleanCity = city.trim();
  const words = cleanCity.split(/\s+/).filter(Boolean);
  if (!CITY_RE.test(cleanCity) || words.length < 1 || words.length > 4) return false;
  if (!/^[A-Z]{2}$/.test(state)) return false;
  if (UI_WORDS.test(cleanCity)) return false;
  return true;
}

export function parseMoney(value: unknown): number | null {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.round(value * 100) / 100;
  const raw = String(value).trim();
  if (!raw || /call|tbd|n\/?a/i.test(raw)) return null;
  const n = Number(raw.replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

export function parseNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(String(value).replace(/,/g, "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : null;
}

export function ratePerMile(postedRate: number | null, miles: number | null) {
  if (!postedRate || !miles) return null;
  return Math.round((postedRate / miles) * 100) / 100;
}

export function failClosedLoads<T>(applied: boolean, loads: T[]): T[] {
  return applied ? loads : [];
}

export function failClosedNote(board: string, reason: string) {
  return `${board} error: ${reason} HaulDesk returned 0 loads from ${board} and did not fall back to unfiltered freight.`;
}

export function validBoardLoad(load: { originCity?: string; originState?: string; destCity?: string; destState?: string; postedRate?: number | null; loadedMiles?: number | null; weightLbs?: number | null; broker?: string; pickupDate?: string }) {
  if (!isRealCityState(load.originCity || "", load.originState || "")) return false;
  if (!isRealCityState(load.destCity || "", load.destState || "")) return false;
  if (load.postedRate || load.loadedMiles || load.weightLbs) return true;
  if (load.pickupDate && /\d/.test(load.pickupDate)) return true;
  if (load.broker && !/posting$/i.test(load.broker)) return true;
  return Boolean(load.originCity && load.destCity);
}
