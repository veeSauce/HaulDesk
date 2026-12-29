import cityIndex from "@/data/city-index.json";

const CITIES = cityIndex as unknown as Record<string, [number, number]>;
const ROAD_FACTOR = 1.2;

const STATE_CENTROIDS: Record<string, [number, number]> = {
  AL: [32.8, -86.8], AK: [64.2, -152.5], AZ: [34.3, -111.7], AR: [34.9, -92.4],
  CA: [37.2, -119.4], CO: [39.0, -105.5], CT: [41.6, -72.7], DE: [39.0, -75.5],
  FL: [28.6, -82.4], GA: [32.6, -83.4], HI: [20.3, -156.4], ID: [44.4, -114.6],
  IL: [40.0, -89.2], IN: [39.9, -86.3], IA: [42.1, -93.5], KS: [38.5, -98.4],
  KY: [37.5, -85.3], LA: [31.0, -92.0], ME: [45.4, -69.2], MD: [39.0, -76.8],
  MA: [42.3, -71.8], MI: [44.3, -85.4], MN: [46.3, -94.3], MS: [32.7, -89.7],
  MO: [38.4, -92.5], MT: [47.0, -109.6], NE: [41.5, -99.8], NV: [39.3, -116.6],
  NH: [43.7, -71.6], NJ: [40.2, -74.7], NM: [34.4, -106.1], NY: [42.9, -75.5],
  NC: [35.5, -79.4], ND: [47.4, -100.5], OH: [40.3, -82.8], OK: [35.6, -97.5],
  OR: [43.9, -120.6], PA: [40.9, -77.8], RI: [41.7, -71.6], SC: [33.9, -80.9],
  SD: [44.4, -100.2], TN: [35.9, -86.4], TX: [31.5, -99.3], UT: [39.3, -111.7],
  VT: [44.1, -72.7], VA: [37.5, -78.8], WA: [47.4, -120.5], WV: [38.6, -80.6],
  WI: [44.6, -90.0], WY: [43.0, -107.6], DC: [38.9, -77.0],
};

const ALIASES: Record<string, string> = {
  "SOUTH CHICAGO|IL": "CHICAGO|IL",
  "W CHICAGO|IL": "WEST CHICAGO|IL",
  "ELK GROVE VLG|IL": "ELK GROVE VILLAGE|IL",
  "DE KALB|IL": "DEKALB|IL",
  "ST LOUIS|MO": "SAINT LOUIS|MO",
  "ST PAUL|MN": "SAINT PAUL|MN",
};

export function normCity(city: string): string {
  return city
    .toUpperCase()
    .replace(/[.'']/g, "")
    .replace(/\bSAINT\b/g, "ST")
    .replace(/\bMOUNT\b/g, "MT")
    .replace(/\bTWP\b/g, "TOWNSHIP")
    .replace(/\bVLG\b/g, "VILLAGE")
    .replace(/\s+/g, " ")
    .trim();
}

export function geocodeCity(city: string, state: string): { lat: number; lon: number } | null {
  if (!city || !state) return null;
  const st = state.trim().toUpperCase();
  let key = `${normCity(city)}|${st}`;
  key = ALIASES[key] ?? key;
  const hit = CITIES[key];
  if (hit) return { lat: hit[0], lon: hit[1] };
  const stripped = key.replace(/\b(TOWNSHIP|TWP)\b/g, "").replace(/\s+\|/g, "|").trim();
  const alt = CITIES[stripped];
  return alt ? { lat: alt[0], lon: alt[1] } : null;
}

export function geocode(city: string, state: string): { lat: number; lon: number } | null {
  const cityHit = geocodeCity(city, state);
  if (cityHit) return cityHit;
  if (!city || !state) return null;
  const centroid = STATE_CENTROIDS[state.trim().toUpperCase()];
  return centroid ? { lat: centroid[0], lon: centroid[1] } : null;
}

export function stateCentroid(state: string): { lat: number; lon: number } | null {
  const hit = STATE_CENTROIDS[state.trim().toUpperCase()];
  return hit ? { lat: hit[0], lon: hit[1] } : null;
}

export function parseOrigin(origin: string): { city: string; state: string } | null {
  const m = origin.trim().match(/^(.+),\s*([A-Za-z]{2})$/);
  if (!m) return null;
  return { city: m[1].trim(), state: m[2].toUpperCase() };
}

export function haversineMi(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const toRad = (n: number) => (n * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function roadMi(a: { lat: number; lon: number } | null, b: { lat: number; lon: number } | null): number | null {
  if (!a || !b) return null;
  return haversineMi(a, b) * ROAD_FACTOR;
}

export function interpolateRoute(waypoints: { lat: number; lon: number }[], progress: number) {
  if (waypoints.length === 0) return { lat: 39.8, lon: -98.6, heading: 0 };
  if (waypoints.length === 1) return { ...waypoints[0], heading: 0 };
  const clamped = Math.min(0.999, Math.max(0, progress));
  const segs: number[] = [];
  let total = 0;
  for (let i = 0; i < waypoints.length - 1; i++) {
    const d = haversineMi(waypoints[i], waypoints[i + 1]);
    segs.push(d);
    total += d;
  }
  let remain = clamped * total;
  for (let i = 0; i < segs.length; i++) {
    if (remain <= segs[i] || i === segs.length - 1) {
      const t = segs[i] === 0 ? 0 : remain / segs[i];
      const a = waypoints[i];
      const b = waypoints[i + 1];
      const lat = a.lat + (b.lat - a.lat) * t;
      const lon = a.lon + (b.lon - a.lon) * t;
      const heading = (Math.atan2(b.lon - a.lon, b.lat - a.lat) * 180) / Math.PI;
      return { lat, lon, heading };
    }
    remain -= segs[i];
  }
  const last = waypoints[waypoints.length - 1];
  return { ...last, heading: 0 };
}

export function routeMiles(waypoints: { lat: number; lon: number }[]): number {
  let total = 0;
  for (let i = 0; i < waypoints.length - 1; i++) total += haversineMi(waypoints[i], waypoints[i + 1]);
  return total * ROAD_FACTOR;
}

export const STATE_NAMES: Record<string, string> = {
  AL: "alabama", AK: "alaska", AZ: "arizona", AR: "arkansas", CA: "california",
  CO: "colorado", CT: "connecticut", DE: "delaware", FL: "florida", GA: "georgia",
  HI: "hawaii", ID: "idaho", IL: "illinois", IN: "indiana", IA: "iowa", KS: "kansas",
  KY: "kentucky", LA: "louisiana", ME: "maine", MD: "maryland", MA: "massachusetts",
  MI: "michigan", MN: "minnesota", MS: "mississippi", MO: "missouri", MT: "montana",
  NE: "nebraska", NV: "nevada", NH: "new-hampshire", NJ: "new-jersey", NM: "new-mexico",
  NY: "new-york", NC: "north-carolina", ND: "north-dakota", OH: "ohio", OK: "oklahoma",
  OR: "oregon", PA: "pennsylvania", RI: "rhode-island", SC: "south-carolina",
  SD: "south-dakota", TN: "tennessee", TX: "texas", UT: "utah", VT: "vermont",
  VA: "virginia", WA: "washington", WV: "west-virginia", WI: "wisconsin", WY: "wyoming",
  DC: "district-of-columbia",
};

export function isStateCode(value: string): boolean {
  return /^[A-Z]{2}$/.test(value) && value in STATE_NAMES;
}
