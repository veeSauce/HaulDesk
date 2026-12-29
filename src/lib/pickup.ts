function utcDay(year: number, month: number, day: number): number | null {
  const stamp = Date.UTC(year, month - 1, day);
  const check = new Date(stamp);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return stamp;
}

function referenceDay(reference?: string | Date): Date {
  if (reference instanceof Date && !Number.isNaN(reference.getTime())) return reference;
  if (typeof reference === "string" && reference.trim()) {
    const parsed = new Date(reference.length === 10 ? `${reference}T00:00:00Z` : reference);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

function closestYear(month: number, day: number, reference: Date): string | null {
  const ref = Date.UTC(reference.getUTCFullYear(), reference.getUTCMonth(), reference.getUTCDate());
  const base = reference.getUTCFullYear();
  let bestYear: number | null = null;
  let bestDiff = Infinity;
  for (const year of [base - 1, base, base + 1]) {
    const stamp = utcDay(year, month, day);
    if (stamp == null) continue;
    const diff = Math.abs(stamp - ref);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestYear = year;
    }
  }
  return bestYear == null ? null : String(bestYear);
}

const MONTH_INDEX: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

export function normalizePickupDate(value: string, reference?: string | Date): string | null {
  const raw = (value || "").trim();
  if (!raw || /^tbd$/i.test(raw) || /^n\/?a$/i.test(raw)) return null;

  const iso = raw.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  const named = raw.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?/i);
  if (named) {
    const month = MONTH_INDEX[named[1].slice(0, 3).toLowerCase()];
    const day = Number(named[2]);
    const year = named[3] || closestYear(month, day, referenceDay(reference));
    if (!year || utcDay(Number(year), month, day) == null) return null;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  const us = raw.match(/(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?/);
  if (!us) return null;
  const month = Number(us[1]);
  const day = Number(us[2]);
  const year = us[3]
    ? us[3].length === 2
      ? `20${us[3]}`
      : us[3]
    : closestYear(month, day, referenceDay(reference));
  if (!year || utcDay(Number(year), month, day) == null) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function formatPickupDate(value: string, reference?: string | Date): string {
  return normalizePickupDate(value, reference) ?? (value.trim() ? value.trim() : "TBD");
}

export function pickupOnOrAfter(pickup: string, selected: string, reference?: string | Date): boolean {
  if (!selected) return true;
  const iso = normalizePickupDate(pickup, reference ?? new Date());
  return Boolean(iso && iso >= selected);
}

export function filterLoadsByPickupDate<T extends { pickupDate: string }>(
  loads: T[],
  selected: string,
  reference?: string | Date,
): T[] {
  if (!selected) return loads;
  return loads.filter((load) => pickupOnOrAfter(load.pickupDate, selected, reference));
}

export function pickupInRange(pickup: string, start: string, end: string, reference?: string | Date): boolean {
  if (!start && !end) return true;
  const iso = normalizePickupDate(pickup, reference ?? new Date());
  if (!iso) return false;
  if (start && iso < start) return false;
  if (end && iso > end) return false;
  return true;
}

export function filterLoadsByDateRange<T extends { pickupDate: string }>(
  loads: T[],
  start: string,
  end: string,
  reference?: string | Date,
): T[] {
  if (!start && !end) return loads;
  return loads.filter((load) => pickupInRange(load.pickupDate, start, end, reference));
}

export function todayIsoDate(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function formatUsDate(iso: string): string {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso;
  return `${match[2]}/${match[3]}/${match[1]}`;
}
