import { equipGroup } from "@/lib/score";
import type { LoadRecord } from "@/lib/types";

const SOURCE_ORDER = ["Trulos", "TQL Carrier Dashboard", "123Loadboard", "DAT One", "Trucker Tools", "TruckSmarter"];

const CITY_ALIASES: Record<string, string> = {
  "st louis": "saint louis",
  "st paul": "saint paul",
  "st petersburg": "saint petersburg",
  "ft worth": "fort worth",
  "ft lauderdale": "fort lauderdale",
  "mt vernon": "mount vernon",
  nyc: "new york",
  "n york": "new york",
};

function normCity(city: string): string {
  const cleaned = city
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/\bst\b/g, "saint")
    .replace(/\bft\b/g, "fort")
    .replace(/\bmt\b/g, "mount")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return CITY_ALIASES[cleaned] ?? cleaned;
}

function normState(state: string): string {
  return state.trim().toUpperCase();
}

function equipmentKey(load: LoadRecord): string {
  return load.equipmentGroup || equipGroup(load.equipment);
}

function equipmentCompatible(a: LoadRecord, b: LoadRecord): boolean {
  const left = equipmentKey(a);
  const right = equipmentKey(b);
  if (left === right) return true;
  const pair = new Set([left, right]);
  return pair.has("van_or_reefer") && (pair.has("van") || pair.has("reefer"));
}

function pickupParts(value: string): { iso: string; monthDay: string } | null {
  const raw = (value || "").trim();
  if (!raw) return null;
  const iso = raw.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return { iso: `${iso[1]}-${iso[2]}-${iso[3]}`, monthDay: `${iso[2]}-${iso[3]}` };
  const us = raw.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (us) {
    const month = us[1].padStart(2, "0");
    const day = us[2].padStart(2, "0");
    const year = us[3] ? (us[3].length === 2 ? `20${us[3]}` : us[3]) : "";
    return { iso: year ? `${year}-${month}-${day}` : "", monthDay: `${month}-${day}` };
  }
  return null;
}

function pickupCompatible(a: string, b: string): boolean {
  const left = pickupParts(a);
  const right = pickupParts(b);
  if (!left || !right) return true;
  if (left.iso && right.iso) return left.iso === right.iso;
  return left.monthDay === right.monthDay;
}

function similarNumber(a: number | null, b: number | null, absTol: number, pctTol: number): boolean {
  if (a == null || b == null) return true;
  const diff = Math.abs(a - b);
  return diff <= Math.max(absTol, pctTol * Math.max(a, b));
}

function hiddenBroker(name: string): boolean {
  const n = name.toLowerCase();
  return (
    !n.trim() ||
    /hidden|sign-?up|login required|call for|not a live|sample broker|dat one posting|unknown|n\/a/.test(n)
  );
}

function normBroker(name: string): string {
  if (hiddenBroker(name)) return "";
  let n = name
    .toLowerCase()
    .replace(/\(rep:[^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (n === "tql" || n.startsWith("tql ")) n = "total quality logistics";
  return n
    .replace(/\b(inc|llc|ltd|co|corp|company|logistics|transportation|transport|trucking|freight)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function brokersCompatible(a: string, b: string): boolean {
  const left = normBroker(a);
  const right = normBroker(b);
  if (!left || !right) return true;
  if (left === right) return true;
  if (left.length >= 4 && right.length >= 4 && (left.includes(right) || right.includes(left))) return true;
  return false;
}

function normRef(value: string): string {
  return value.replace(/[^a-z0-9]/gi, "").toLowerCase();
}

function refsMatch(a: LoadRecord, b: LoadRecord): boolean {
  const left = normRef(a.sourceId);
  const right = normRef(b.sourceId);
  return left.length >= 4 && left === right;
}

export function loadsAreCrossPlatformDuplicates(a: LoadRecord, b: LoadRecord): boolean {
  if (a.source === b.source) return false;
  if (normCity(a.originCity) !== normCity(b.originCity) || normState(a.originState) !== normState(b.originState)) {
    return false;
  }
  if (normCity(a.destCity) !== normCity(b.destCity) || normState(a.destState) !== normState(b.destState)) {
    return false;
  }
  if (!equipmentCompatible(a, b)) return false;
  if (refsMatch(a, b)) return true;
  if (!pickupCompatible(a.pickupDate, b.pickupDate)) return false;
  if (!similarNumber(a.loadedMiles, b.loadedMiles, 25, 0.1)) return false;
  if (!similarNumber(a.postedRate, b.postedRate, 100, 0.1)) return false;
  return brokersCompatible(a.broker, b.broker);
}

function realBroker(name: string): boolean {
  return Boolean(normBroker(name));
}

function richness(load: LoadRecord): number {
  let score = 0;
  if (load.postedRate) score += 1000;
  if (realBroker(load.broker)) score += 200;
  if (load.sourceKind === "live") score += 80;
  else if (load.sourceKind === "cached") score += 40;
  if (load.sourceId) score += 20;
  if (load.loadedMiles && !/estimated/i.test(load.loadedMilesBasis)) score += 15;
  if (load.pickupDate) score += 8;
  if (load.weightLbs) score += 4;
  if (load.lengthFt || load.lengthLabel) score += 2;
  if (load.commodity) score += 2;
  if (load.loadSize) score += 1;
  score += load.qualityScore;
  return score;
}

function orderedSources(sources: Iterable<string>): string[] {
  const unique = [...new Set([...sources].filter(Boolean))];
  return unique.sort((a, b) => {
    const ai = SOURCE_ORDER.indexOf(a);
    const bi = SOURCE_ORDER.indexOf(b);
    if (ai === -1 && bi === -1) return a.localeCompare(b);
    if (ai === -1) return 1;
    if (bi === -1) return -1;
    return ai - bi;
  });
}

function fillFrom(keep: LoadRecord, other: LoadRecord): LoadRecord {
  const next = { ...keep };
  if (!next.postedRate && other.postedRate) {
    next.postedRate = other.postedRate;
    next.rateNote = other.rateNote || "Posted";
  }
  if (!realBroker(next.broker) && realBroker(other.broker)) next.broker = other.broker;
  if (!next.brokerEmail && other.brokerEmail) next.brokerEmail = other.brokerEmail;
  if (!next.brokerPhone && other.brokerPhone) next.brokerPhone = other.brokerPhone;
  if (!next.brokerMc && other.brokerMc) next.brokerMc = other.brokerMc;
  if (!next.brokerDot && other.brokerDot) next.brokerDot = other.brokerDot;
  if (next.loadedMiles == null && other.loadedMiles != null) {
    next.loadedMiles = other.loadedMiles;
    next.loadedMilesBasis = other.loadedMilesBasis;
  }
  if (!next.pickupDate && other.pickupDate) next.pickupDate = other.pickupDate;
  if (next.weightLbs == null && other.weightLbs != null) next.weightLbs = other.weightLbs;
  if (!next.loadSize && other.loadSize) next.loadSize = other.loadSize;
  if (next.lengthFt == null && other.lengthFt != null) next.lengthFt = other.lengthFt;
  if (!next.lengthLabel && other.lengthLabel) next.lengthLabel = other.lengthLabel;
  if (!next.commodity && other.commodity) next.commodity = other.commodity;
  if (!next.sourceId && other.sourceId) next.sourceId = other.sourceId;
  if (next.ageMinutes == null && other.ageMinutes != null) next.ageMinutes = other.ageMinutes;
  if (!next.ageLabel && other.ageLabel) next.ageLabel = other.ageLabel;
  if (next.destDeadheadMiles == null && other.destDeadheadMiles != null) next.destDeadheadMiles = other.destDeadheadMiles;
  if (!next.capacity && other.capacity) next.capacity = other.capacity;
  if (!next.contact && other.contact) next.contact = other.contact;
  if (!next.csDtp && other.csDtp) next.csDtp = other.csDtp;
  return next;
}

function stampSources(load: LoadRecord, sources: string[]): LoadRecord {
  const seenOn = orderedSources(sources);
  return {
    ...load,
    seenOn,
    alsoOn: seenOn.filter((source) => source !== load.source),
  };
}

export function mergeCrossPlatformLoads(loads: LoadRecord[]): { loads: LoadRecord[]; duplicatesMerged: number } {
  const parent = loads.map((_, index) => index);
  const find = (index: number): number => {
    let current = index;
    while (parent[current] !== current) current = parent[current];
    let walk = index;
    while (parent[walk] !== current) {
      const next = parent[walk];
      parent[walk] = current;
      walk = next;
    }
    return current;
  };
  const union = (a: number, b: number) => {
    const pa = find(a);
    const pb = find(b);
    if (pa !== pb) parent[pb] = pa;
  };

  for (let i = 0; i < loads.length; i += 1) {
    for (let j = i + 1; j < loads.length; j += 1) {
      if (loadsAreCrossPlatformDuplicates(loads[i], loads[j])) union(i, j);
    }
  }

  const groups = new Map<number, number[]>();
  for (let i = 0; i < loads.length; i += 1) {
    const root = find(i);
    const list = groups.get(root) ?? [];
    list.push(i);
    groups.set(root, list);
  }

  const merged: LoadRecord[] = [];
  for (const indexes of groups.values()) {
    const members = indexes.map((index) => loads[index]);
    const sources = members.flatMap((load) => load.seenOn?.length ? load.seenOn : [load.source]);
    const boardLive = (load: LoadRecord) => (load.source === "Trucker Tools" || load.source === "DAT One" || load.source === "TruckSmarter") && load.sourceKind === "live";
    let keep = members.reduce((best, load) => {
      if (boardLive(load) && !boardLive(best)) return load;
      if (!boardLive(load) && boardLive(best)) return best;
      return richness(load) > richness(best) ? load : best;
    });
    for (const member of members) {
      if (member === keep) continue;
      keep = fillFrom(keep, member);
    }
    merged.push(stampSources(keep, sources));
  }

  merged.sort((a, b) => b.qualityScore - a.qualityScore || (b.allInRpm ?? 0) - (a.allInRpm ?? 0));
  return { loads: merged, duplicatesMerged: Math.max(0, loads.length - merged.length) };
}
