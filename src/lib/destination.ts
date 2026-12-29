import { geocode, isStateCode, parseOrigin, roadMi, stateCentroid, STATE_NAMES } from "@/lib/geo";
import { isBoardLoad } from "@/lib/search-filters";
import type { LoadRecord } from "@/lib/types";

export type DestinationTarget = {
  raw: string;
  city: string;
  state: string;
  stateOnly: boolean;
  label: string;
  point: { lat: number; lon: number } | null;
};

export type DestinationMatch = {
  kind: "match" | "near" | "corridor";
  milesFromTarget: number | null;
  label: string;
};

const STATE_BY_NAME = Object.fromEntries(
  Object.entries(STATE_NAMES).map(([code, name]) => [name.replace(/-/g, " "), code]),
);

function normCity(city: string): string {
  return city
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/\bst\b/g, "saint")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function parseDestination(value: string): DestinationTarget | null {
  const raw = value.trim();
  if (!raw) return null;

  const upper = raw.toUpperCase();
  if (isStateCode(upper)) {
    return {
      raw,
      city: "",
      state: upper,
      stateOnly: true,
      label: upper,
      point: stateCentroid(upper),
    };
  }

  const named = STATE_BY_NAME[raw.toLowerCase().replace(/-/g, " ")];
  if (named) {
    return {
      raw,
      city: "",
      state: named,
      stateOnly: true,
      label: named,
      point: stateCentroid(named),
    };
  }

  const comma = parseOrigin(raw);
  const spaced = raw.match(/^(.+?)\s+([A-Za-z]{2})$/);
  const parsed = comma ?? (spaced ? { city: spaced[1].trim(), state: spaced[2].toUpperCase() } : null);
  if (!parsed || !isStateCode(parsed.state)) return null;
  return {
    raw,
    city: parsed.city,
    state: parsed.state,
    stateOnly: false,
    label: `${parsed.city}, ${parsed.state}`,
    point: geocode(parsed.city, parsed.state),
  };
}

function cityMatches(load: LoadRecord, target: DestinationTarget): boolean {
  if (load.destState.toUpperCase() !== target.state) return false;
  if (target.stateOnly) return true;
  return normCity(load.destCity) === normCity(target.city);
}

function projectMiles(
  origin: { lat: number; lon: number },
  target: { lat: number; lon: number },
  point: { lat: number; lon: number },
): { progress: number; offRoute: number; routeMiles: number } {
  const lat0 = ((origin.lat + target.lat) / 2) * (Math.PI / 180);
  const toXY = (p: { lat: number; lon: number }) => ({
    x: p.lon * Math.cos(lat0) * 69.172,
    y: p.lat * 69.0,
  });
  const a = toXY(origin);
  const b = toXY(target);
  const p = toXY(point);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const routeMiles = Math.hypot(dx, dy) || 1;
  const progress = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (routeMiles * routeMiles);
  const closest = {
    x: a.x + progress * dx,
    y: a.y + progress * dy,
  };
  return { progress, offRoute: Math.hypot(p.x - closest.x, p.y - closest.y), routeMiles };
}

export function matchDestination(
  load: LoadRecord,
  originPoint: { lat: number; lon: number } | null,
  target: DestinationTarget,
  destDeadheadMiles?: number | null,
): DestinationMatch | null {
  const destPoint = geocode(load.destCity, load.destState);
  const milesFromTarget =
    destPoint && target.point ? Math.round(roadMi(destPoint, target.point) ?? 0) : null;

  if (cityMatches(load, target)) {
    return {
      kind: "match",
      milesFromTarget,
      label: target.stateOnly ? `Destination match · ${target.state}` : "Destination match",
    };
  }

  const nearLimit = destDeadheadMiles != null && destDeadheadMiles > 0
    ? destDeadheadMiles
    : target.stateOnly ? 180 : 100;
  if (milesFromTarget != null && milesFromTarget <= nearLimit) {
    return {
      kind: "near",
      milesFromTarget,
      label: `${milesFromTarget} mi from target`,
    };
  }

  if (originPoint && target.point && destPoint) {
    const corridor = projectMiles(originPoint, target.point, destPoint);
    const maxOff = Math.max(80, corridor.routeMiles * 0.22);
    if (corridor.progress >= 0.2 && corridor.progress <= 1.15 && corridor.offRoute <= maxOff) {
      return {
        kind: "corridor",
        milesFromTarget,
        label:
          milesFromTarget != null
            ? `Along corridor · ${milesFromTarget} mi from target`
            : "Along corridor",
      };
    }
  }

  return null;
}

const KIND_RANK = { match: 0, near: 1, corridor: 2 };

export function applyDestinationPreference(
  loads: LoadRecord[],
  originPoint: { lat: number; lon: number } | null,
  destination: string,
  destDeadheadMiles?: number | null,
): { loads: Array<LoadRecord & { destMatch?: DestinationMatch }>; target: DestinationTarget | null; error: string } {
  const trimmed = destination.trim();
  if (!trimmed) return { loads, target: null, error: "" };
  const target = parseDestination(trimmed);
  if (!target) {
    return { loads, target: null, error: "Enter a destination as City, ST or a state code." };
  }
  const radius = destDeadheadMiles != null && destDeadheadMiles > 0 ? destDeadheadMiles : null;

  const ranked = loads
    .flatMap((load) => {
      const destMatch = matchDestination(load, originPoint, target, radius);
      if (!destMatch) {
        if (!isBoardLoad(load)) return [];
        return [{ ...load, destDeadheadMiles: load.destDeadheadMiles ?? null }];
      }
      if (radius != null && destMatch.milesFromTarget != null && destMatch.milesFromTarget > radius && !isBoardLoad(load)) return [];
      return [{ ...load, destMatch, destDeadheadMiles: load.destDeadheadMiles ?? destMatch.milesFromTarget ?? null }];
    })
    .sort((a, b) => {
      const kind = KIND_RANK[a.destMatch?.kind ?? "corridor"] - KIND_RANK[b.destMatch?.kind ?? "corridor"];
      if (kind) return kind;
      const miles = (a.destMatch?.milesFromTarget ?? 9999) - (b.destMatch?.milesFromTarget ?? 9999);
      if (miles) return miles;
      return b.qualityScore - a.qualityScore || (b.allInRpm ?? 0) - (a.allInRpm ?? 0);
    });

  return { loads: ranked, target, error: "" };
}
