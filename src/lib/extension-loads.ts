export type ExtensionLoad = {
  id: string;
  source: "DAT One" | "Trucker Tools";
  sourceId: string;
  sourceUrl: string;
  sourceKind: "live";
  originCity: string;
  originState: string;
  destCity: string;
  destState: string;
  equipment: string;
  loadSize: string;
  weightLbs: number | null;
  lengthFt: number | null;
  lengthLabel: string;
  commodity: string;
  pickupDate: string;
  loadedMiles: number | null;
  loadedMilesBasis: string;
  postedRate: number | null;
  rateNote: string;
  broker: string;
  brokerEmail?: string;
  brokerPhone?: string;
  brokerMc?: string;
  brokerDot?: string;
  destDeadheadMiles?: number | null;
  ageMinutes?: number | null;
  ageLabel?: string;
  capacity?: string;
  contact?: string;
  csDtp?: string;
};

type BoardBucket = {
  loads: ExtensionLoad[];
  updatedAt: string;
};

type ExtensionStore = {
  active: boolean;
  dat: BoardBucket;
  truckertools: BoardBucket;
};

const memory = globalThis as unknown as { hauldeskExtensionLoads?: ExtensionStore };

function emptyBucket(): BoardBucket {
  return { loads: [], updatedAt: "" };
}

function store(): ExtensionStore {
  memory.hauldeskExtensionLoads ??= {
    active: false,
    dat: emptyBucket(),
    truckertools: emptyBucket(),
  };
  return memory.hauldeskExtensionLoads;
}

const STATE_CODES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO",
  connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID",
  illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA",
  maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS",
  missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ",
  "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH",
  oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC",
  "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA",
  washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY", "district of columbia": "DC",
};

function stateCode(value: unknown) {
  const raw = text(value, 40);
  if (/^[A-Za-z]{2}$/.test(raw)) return raw.toUpperCase();
  return STATE_CODES[raw.toLowerCase().replace(/[^a-z]+/g, " ").trim()] || "";
}

function text(value: unknown, max: number) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function num(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function safeUrl(source: "DAT One" | "Trucker Tools", value: unknown) {
  const fallback = source === "DAT One" ? "https://one.dat.com/search-loads" : "https://bookaload.truckertools.com/loads";
  try {
    const url = new URL(String(value || fallback));
    if (url.protocol !== "https:") return fallback;
    if (source === "DAT One" && /(^|\.)dat\.com$/i.test(url.hostname)) return url.toString();
    if (source === "Trucker Tools" && /(^|\.)truckertools\.com$/i.test(url.hostname)) return url.toString();
  } catch {
    // use the board fallback
  }
  return fallback;
}

const BLOCKED_KEYS = /password|passwd|token|authorization|cookie|secret|refresh/i;

function normalizeTruckerToolsEquipment(value: string) {
  const lower = value.toLowerCase();
  if (!lower) return "Van";
  if (/reefer|refrig/.test(lower)) return "Reefer";
  if (/flat\s*bed|flatbed/.test(lower) && !/step/.test(lower)) return "Flatbed";
  if (/box truck|straight truck|straight box/.test(lower)) return "Straight Box Truck";
  if (/step\s*deck|stepdeck/.test(lower)) return "Step Deck";
  if (/conestoga/.test(lower)) return "Conestoga";
  if (/container/.test(lower)) return "Container";
  if (/gooseneck|rgn/.test(lower)) return "Removable GooseNeck";
  if (/hopper/.test(lower)) return "Hopper Bottom";
  if (/hazmat/.test(lower)) return "Van Hazmat";
  if (/power only/.test(lower)) return "Power Only";
  if (/tanker/.test(lower)) return "Tanker Aluminum";
  if (/van/.test(lower)) return "Van";
  return value;
}

function normalizePickup(value: string) {
  const iso = value.match(/(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  return value;
}

export function sanitizeExtensionLoad(raw: unknown): ExtensionLoad | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  for (const key of Object.keys(row)) {
    if (BLOCKED_KEYS.test(key)) delete row[key];
  }
  const source = row.source === "DAT One" || row.source === "Trucker Tools" ? row.source : null;
  if (!source) return null;
  const originCity = text(row.originCity, 60);
  const destCity = text(row.destCity, 60);
  const originState = stateCode(row.originState);
  const destState = stateCode(row.destState);
  if (!originCity || !destCity || !/^[A-Z]{2}$/.test(originState) || !/^[A-Z]{2}$/.test(destState)) return null;
  const sourceId = text(row.sourceId, 80) || `${originCity}-${destCity}`;
  const postedRate = num(row.postedRate);
  const loadedMiles = num(row.loadedMiles);
  const equipmentRaw = text(row.equipment, 80);
  const datEquipment: Record<string, string> = {
    V: "Van", F: "Flatbed", R: "Reefer", S: "Van Insulated", SB: "Straight Box Truck",
    N: "Conestoga", C: "Container", D: "Step Deck", K: "Removable GooseNeck",
    B: "Hopper Bottom", Z: "Van Hazmat", O: "Power Only", T: "Tanker",
  };
  const equipment = source === "DAT One" && datEquipment[equipmentRaw.toUpperCase()]
    ? datEquipment[equipmentRaw.toUpperCase()]
    : source === "Trucker Tools"
      ? normalizeTruckerToolsEquipment(equipmentRaw)
      : equipmentRaw || "Van";
  return {
    id: text(row.id, 120) || `${source === "DAT One" ? "dat" : "tt"}-${sourceId}`,
    source,
    sourceId,
    sourceUrl: safeUrl(source, row.sourceUrl),
    sourceKind: "live",
    originCity,
    originState,
    destCity,
    destState,
    equipment,
    loadSize: text(row.loadSize, 40),
    weightLbs: num(row.weightLbs),
    lengthFt: num(row.lengthFt),
    lengthLabel: text(row.lengthLabel, 40),
    commodity: text(row.commodity, 240),
    pickupDate: normalizePickup(text(row.pickupDate, 40)),
    loadedMiles,
    loadedMilesBasis: text(row.loadedMilesBasis, 80) || (loadedMiles ? `posted by ${source}` : ""),
    postedRate,
    rateNote: text(row.rateNote, 80) || (postedRate ? "Posted" : "No rate posted"),
    broker: text(row.broker, 120) || `${source} posting`,
    brokerEmail: text(row.brokerEmail, 120) || undefined,
    brokerPhone: text(row.brokerPhone, 40) || undefined,
    brokerMc: text(row.brokerMc, 20) || undefined,
    brokerDot: text(row.brokerDot, 20) || undefined,
    destDeadheadMiles: num(row.destDeadheadMiles),
    ageMinutes: num(row.ageMinutes),
    ageLabel: text(row.ageLabel, 40) || undefined,
    capacity: text(row.capacity, 40) || undefined,
    contact: text(row.contact, 80) || undefined,
    csDtp: text(row.csDtp, 40) || undefined,
  };
}

export function setExtensionActive(active: boolean) {
  store().active = active;
  if (!active) {
    store().dat = emptyBucket();
    store().truckertools = emptyBucket();
  }
}

export function replaceExtensionLoads(loads: ExtensionLoad[], sources?: Array<"DAT One" | "Trucker Tools">) {
  const now = new Date().toISOString();
  const replaceDat = !sources || sources.includes("DAT One");
  const replaceTt = !sources || sources.includes("Trucker Tools");
  if (replaceDat) store().dat = { loads: loads.filter((load) => load.source === "DAT One").slice(0, 150), updatedAt: now };
  if (replaceTt) store().truckertools = { loads: loads.filter((load) => load.source === "Trucker Tools").slice(0, 80), updatedAt: now };
  store().active = true;
}

export function extensionLoadsPublic() {
  const current = store();
  return {
    active: current.active,
    datCount: current.dat.loads.length,
    truckerToolsCount: current.truckertools.loads.length,
    datUpdatedAt: current.dat.updatedAt,
    truckerToolsUpdatedAt: current.truckertools.updatedAt,
  };
}

export function extensionDatLoads(): ExtensionLoad[] {
  return store().active ? store().dat.loads.map((load) => ({ ...load })) : [];
}

export function extensionTruckerToolsLoads(): ExtensionLoad[] {
  return store().active ? store().truckertools.loads.map((load) => ({ ...load })) : [];
}

export function extensionStoreStamp() {
  const current = store();
  return `${current.active ? 1 : 0}|${current.dat.loads.length}|${current.dat.updatedAt}|${current.truckertools.loads.length}|${current.truckertools.updatedAt}`;
}
