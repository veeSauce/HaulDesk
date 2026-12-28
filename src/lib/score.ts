import type { LoadRecord } from "@/lib/types";

export function equipGroup(equipment: string): string {
  const e = (equipment || "").toLowerCase();
  if (e.includes("van or reefer") || e.includes("van/reefer")) return "van_or_reefer";
  if (e.includes("reefer") || e.includes("refrig")) return "reefer";
  if (e.includes("flat") || e.includes("step")) return "flatbed";
  if (e.includes("power only")) return "power_only";
  if (e.includes("hopper")) return "hopper";
  if (e.includes("van")) return "van";
  return "other";
}

export function equipMatch(group: string, target: string): number {
  const t = target.toLowerCase();
  if (t === "any" || t === "all") return 1;
  const codes = target.split(/[,\s|+]+/).map((part) => part.trim().toUpperCase()).filter(Boolean);
  if (codes.length && codes.every((code) => /^(?:[VFRSNCDKBZOT]|SB)$/.test(code))) {
    const groupClasses: Record<string, string[]> = {
      van: ["V", "S"],
      van_or_reefer: ["V", "R"],
      reefer: ["R"],
      flatbed: ["F", "D", "K", "N"],
      power_only: ["O"],
      hopper: ["B"],
      other: ["O", "T", "C", "Z", "SB"],
    };
    const classes = groupClasses[group] ?? ["O"];
    if (codes.some((code) => classes.includes(code))) return 1;
    if (codes.includes("V") && group === "power_only") return 0.5;
    return 0;
  }
  if (t === "van" || t === "dry van" || t === "dry_van" || t === "v") {
    return { van: 1, van_or_reefer: 0.9, power_only: 0.5 }[group] ?? 0;
  }
  if (t === "reefer" || t === "r") return { reefer: 1, van_or_reefer: 0.9 }[group] ?? 0;
  if (t === "flatbed" || t === "f") return group === "flatbed" ? 1 : 0;
  return group === t ? 1 : 0;
}

export function scoreLoad(load: LoadRecord, targetRpm: number, maxDeadhead: number): LoadRecord {
  const parts: Record<string, number> = {};
  const dh = load.deadheadMiles;
  const lm = load.loadedMiles;
  if (dh == null) parts.deadhead = 8;
  else {
    parts.deadhead =
      dh <= 25 ? 20 : Math.max(0, 20 * (1 - (dh - 25) / Math.max(1, maxDeadhead * 2 - 25)));
    if (lm && dh / (lm + dh) > 0.25) parts.deadhead *= 0.6;
  }
  if (!lm) parts.haul_length = 6;
  else if (lm < 100) parts.haul_length = 4;
  else if (lm < 250) parts.haul_length = 4 + (11 * (lm - 100)) / 150;
  else if (lm <= 1200) parts.haul_length = 15;
  else parts.haul_length = Math.max(9, 15 - (lm - 1200) / 400);
  parts.equipment = 10 * load.equipmentMatch;
  const rated = load.postedRate != null;
  if (rated) {
    const rpm = load.allInRpm ?? 0;
    const lo = 1;
    const hi = targetRpm + 0.75;
    parts.rpm = Math.min(45, Math.max(0, (45 * (rpm - lo)) / (hi - lo)));
    parts.rate_visibility = 10;
  }
  const score = Object.values(parts).reduce((a, b) => a + b, 0);
  load.scoreBreakdown = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v * 10) / 10]));
  load.qualityScore = Math.round(score * 10) / 10;
  load.scoreBasis = rated ? "rated (max 100)" : "unrated: pay unknown (max 45)";
  if (lm) {
    const rpmMiles = load.allInRpm && load.postedRate
      ? load.postedRate / load.allInRpm
      : lm + (dh ?? 0);
    const bench = targetRpm * rpmMiles;
    load.counterOffer = load.postedRate ? Math.round(Math.max(load.postedRate * 1.12, bench)) : Math.round(bench);
  }
  load.meetsTargetRpm = Boolean(load.allInRpm && load.allInRpm >= targetRpm);
  load.withinMaxDeadhead = load.deadheadMiles != null && load.deadheadMiles <= maxDeadhead;
  return load;
}

export function money(value: unknown): number | null {
  if (value == null) return null;
  const n = Number(String(value).replace(/[$,]/g, "").trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function num(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(String(value).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : null;
}

export function titleCase(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
