export function normalizePickupDate(value: string, fallbackYear?: string): string | null {
  const raw = (value || "").trim();
  if (!raw || /^tbd$/i.test(raw) || /^n\/?a$/i.test(raw)) return null;

  const iso = raw.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  const us = raw.match(/(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?/);
  if (!us) return null;
  const month = us[1].padStart(2, "0");
  const day = us[2].padStart(2, "0");
  const year = us[3] ? (us[3].length === 2 ? `20${us[3]}` : us[3]) : fallbackYear || "";
  if (!year) return null;
  return `${year}-${month}-${day}`;
}

export function formatPickupDate(value: string): string {
  return normalizePickupDate(value) ?? (value.trim() ? value.trim() : "TBD");
}

export function pickupOnOrAfter(pickup: string, selected: string): boolean {
  if (!selected) return true;
  const iso = normalizePickupDate(pickup, selected.slice(0, 4));
  return Boolean(iso && iso >= selected);
}

export function filterLoadsByPickupDate<T extends { pickupDate: string }>(loads: T[], selected: string): T[] {
  if (!selected) return loads;
  return loads.filter((load) => pickupOnOrAfter(load.pickupDate, selected));
}
