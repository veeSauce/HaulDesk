import type { Corridor } from "@/lib/types";

export const CORRIDORS: Record<string, Corridor> = {
  "chi-stl": {
    id: "chi-stl",
    name: "Chicago → St. Louis",
    highways: "I-55",
    states: ["IL", "MO"],
    cruiseMph: 58,
    waypoints: [
      { lat: 41.8781, lon: -87.6298 },
      { lat: 41.525, lon: -88.0817 },
      { lat: 40.4842, lon: -88.9937 },
      { lat: 39.7817, lon: -89.6501 },
      { lat: 38.627, lon: -90.1994 },
    ],
  },
  "atl-mia": {
    id: "atl-mia",
    name: "Atlanta → Miami",
    highways: "I-75",
    states: ["GA", "FL"],
    cruiseMph: 62,
    waypoints: [
      { lat: 33.749, lon: -84.388 },
      { lat: 32.8407, lon: -83.6324 },
      { lat: 31.5785, lon: -84.1557 },
      { lat: 30.3322, lon: -81.6557 },
      { lat: 28.5383, lon: -81.3792 },
      { lat: 26.1224, lon: -80.1373 },
      { lat: 25.7617, lon: -80.1918 },
    ],
  },
  "dal-phx": {
    id: "dal-phx",
    name: "Dallas → Phoenix",
    highways: "I-20 / I-10",
    states: ["TX", "NM", "AZ"],
    cruiseMph: 64,
    waypoints: [
      { lat: 32.7767, lon: -96.797 },
      { lat: 32.4487, lon: -99.7331 },
      { lat: 31.7619, lon: -106.485 },
      { lat: 32.3199, lon: -106.7637 },
      { lat: 32.2226, lon: -110.9747 },
      { lat: 33.4484, lon: -112.074 },
    ],
  },
  "den-mci": {
    id: "den-mci",
    name: "Denver → Kansas City",
    highways: "I-70",
    states: ["CO", "KS", "MO"],
    cruiseMph: 63,
    waypoints: [
      { lat: 39.7392, lon: -104.9903 },
      { lat: 39.0639, lon: -102.618 },
      { lat: 38.8792, lon: -99.3268 },
      { lat: 39.0558, lon: -95.689 },
      { lat: 39.0997, lon: -94.5786 },
    ],
  },
  "idle-chi": {
    id: "idle-chi",
    name: "Chicago yard",
    highways: "I-55 / I-80 staging",
    states: ["IL"],
    cruiseMph: 0,
    waypoints: [
      { lat: 41.525, lon: -88.0817 },
      { lat: 41.54, lon: -88.05 },
    ],
  },
  "ewr-cle": {
    id: "ewr-cle",
    name: "Newark → Cleveland",
    highways: "I-80",
    states: ["NJ", "PA", "OH"],
    cruiseMph: 57,
    waypoints: [
      { lat: 40.7357, lon: -74.1724 },
      { lat: 40.9168, lon: -74.1718 },
      { lat: 41.0534, lon: -75.331 },
      { lat: 41.409, lon: -75.6624 },
      { lat: 41.0998, lon: -80.6495 },
      { lat: 41.4993, lon: -81.6944 },
    ],
  },
};

export function corridorById(id: string): Corridor {
  return CORRIDORS[id] ?? CORRIDORS["chi-stl"];
}
