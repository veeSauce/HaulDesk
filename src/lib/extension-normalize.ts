export type ExtensionSource = "DAT One" | "Trucker Tools" | "TruckSmarter";

export type ExtensionLoad = {
  id: string;
  source: ExtensionSource;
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

const BLOCKED_KEYS = /password|passwd|token|authorization|cookie|secret|refresh/i;

function text(value: unknown, max: number) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function stateCode(value: unknown) {
  const raw = text(value, 40);
  if (/^[A-Za-z]{2}$/.test(raw)) return raw.toUpperCase();
  return STATE_CODES[raw.toLowerCase().replace(/[^a-z]+/g, " ").trim()] || "";
}

function num(value: unknown): number | null {
  if (value == null || value === "") return null;
  if (typeof value === "string" && /call|tbd|n\/?a/i.test(value)) return null;
  const n = Number(String(value).replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function positive(value: unknown): number | null {
  const n = num(value);
  return n != null && n > 0 ? n : null;
}

const UI_WORDS = /\b(load board|my loads|broker directory|carrier team|refresh|search|filter|trailer type|sign in|log in|log out|sign out|pickup tbd)\b/i;
const CITY_RE = /^[A-Za-z][A-Za-z .'-]{0,30}$/;
const RATE_KEYS = [
  "postedRate", "rate", "price", "totalRate", "totalPrice", "allInRate", "linehaul", "linehaulRate",
  "bookNowPrice", "bookItNowPrice", "bookItNowRate", "offerPrice", "pay", "amount", "revenue",
  "estimatedRate", "maxRate", "minRate", "rateAmount", "postedPrice",
];
const CENT_KEYS = ["rateCents", "priceCents", "amountCents", "totalRateCents", "payCents"];
const NESTED_RATE = ["pricing", "rateInfo", "quote", "bidding", "fullLoadDetails", "payment"];

function validCity(city: string, state: string) {
  const words = city.trim().split(/\s+/).filter(Boolean);
  if (!CITY_RE.test(city) || words.length < 1 || words.length > 4) return false;
  if (!/^[A-Z]{2}$/.test(state)) return false;
  if (UI_WORDS.test(city)) return false;
  return true;
}

function moneyValue(value: unknown, cents = false): number | null {
  if (value == null || value === "") return null;
  if (typeof value === "object") {
    const row = value as Record<string, unknown>;
    return moneyValue(row.amount ?? row.value ?? row.rate ?? row.price ?? row.total, cents)
      ?? moneyValue(row.amountCents ?? row.priceCents ?? row.rateCents, true);
  }
  const raw = String(value).trim();
  if (!raw || /call|tbd|n\/?a/i.test(raw)) return null;
  const n = Number(raw.replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(n) || n <= 0) return null;
  const dollars = cents ? n / 100 : n;
  return Math.round(dollars * 100) / 100;
}

function rateFromRow(row: Record<string, unknown>, depth = 0): number | null {
  if (depth > 3) return null;
  for (const key of CENT_KEYS) {
    const hit = moneyValue(row[key], true);
    if (hit) return hit;
  }
  for (const key of RATE_KEYS) {
    if (!(key in row)) continue;
    const hit = moneyValue(row[key], /cents$/i.test(key));
    if (hit) return hit;
  }
  for (const key of Object.keys(row)) {
    if (/cents$/i.test(key)) {
      const hit = moneyValue(row[key], true);
      if (hit) return hit;
    }
  }
  for (const key of NESTED_RATE) {
    const nested = record(row[key]);
    if (Object.keys(nested).length) {
      const hit = rateFromRow(nested, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

function postedRateOf(row: Record<string, unknown>) {
  const direct = rateFromRow(row);
  const rpm = moneyValue(row.ratePerMile ?? row.rpm ?? row.loadedRpm ?? row.pricePerMile);
  const miles = positive(row.loadedMiles ?? row.miles ?? row.distance ?? row.tripMiles);
  if (direct && direct >= 50) return direct;
  if (rpm && rpm < 30 && miles) return Math.round(rpm * miles);
  return direct;
}

function hasLoadMetadata(row: Record<string, unknown>, postedRate: number | null, loadedMiles: number | null, broker: string) {
  if (postedRate) return true;
  if (loadedMiles) return true;
  if (positive(row.weightLbs ?? row.weight)) return true;
  const pickup = text(row.pickupDate || row.pickupTimeUTC, 40);
  if (pickup && /\d/.test(pickup) && !/tbd/i.test(pickup)) return true;
  if (text(row.brokerEmail, 120) || text(row.brokerPhone, 40) || text(row.brokerMc, 20)) return true;
  if (broker && !/posting$/i.test(broker)) return true;
  const equipment = text(row.equipment || row.truckType || row.equipmentType, 80);
  if (equipment && !/^(van|v)$/i.test(equipment)) return true;
  return false;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function brokerEmailOf(row: Record<string, unknown>) {
  const broker = record(row.broker);
  const contact = record(row.contact);
  const poster = record(row.poster);
  const candidates = [
    row.brokerEmail, row.contactEmail, row.contact_email, row.dispatchEmail, row.biddingEmail, row.email,
    broker.email, broker.contactEmail, broker.contact_email, broker.dispatchEmail, broker.biddingEmail,
    contact.email, contact.contactEmail, contact.contact_email, contact.dispatchEmail, contact.biddingEmail,
    poster.email, poster.contactEmail,
  ];
  for (const value of candidates) {
    const email = text(value, 120);
    if (!/^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(email)) continue;
    if (/@([a-z0-9-]+\.)*trucksmarter\.com$/i.test(email)) continue;
    return email;
  }
  return undefined;
}

function place(cityValue: unknown, stateValue: unknown) {
  let city = text(cityValue, 60);
  let state = stateCode(stateValue);
  const combined = city.match(/^(.+?),\s*([A-Za-z][A-Za-z .]+)$/);
  if (combined) {
    city = text(combined[1], 60);
    if (!state) state = stateCode(combined[2]);
  }
  return { city, state };
}

function sourceOf(value: unknown): ExtensionSource | null {
  const raw = text(value, 40).toLowerCase();
  if (raw === "dat one" || raw === "dat" || raw.includes("dat one")) return "DAT One";
  if (raw === "trucksmarter" || raw === "truck smarter" || raw.includes("trucksmarter") || raw.includes("truck smarter")) return "TruckSmarter";
  if (raw === "trucker tools" || raw === "truckertools" || raw.includes("trucker tools") || raw === "trucker") return "Trucker Tools";
  return null;
}

function safeUrl(source: ExtensionSource, value: unknown) {
  const fallback = source === "DAT One"
    ? "https://one.dat.com/search-loads"
    : source === "TruckSmarter"
      ? "https://app.trucksmarter.com/loadboard"
      : "https://bookaload.truckertools.com/loads";
  try {
    const url = new URL(String(value || fallback));
    if (url.protocol !== "https:") return fallback;
    if (source === "DAT One" && /(^|\.)dat\.com$/i.test(url.hostname)) return url.toString();
    if (source === "Trucker Tools" && /(^|\.)truckertools\.com$/i.test(url.hostname)) return url.toString();
    if (source === "TruckSmarter" && /(^|\.)trucksmarter\.com$/i.test(url.hostname)) return url.toString();
  } catch {
    // use the board fallback
  }
  return fallback;
}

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
  const row = { ...(raw as Record<string, unknown>) };
  for (const key of Object.keys(row)) {
    if (BLOCKED_KEYS.test(key)) delete row[key];
  }
  const source = sourceOf(row.source) || sourceOf(row.board);
  if (!source) return null;
  const originObj = record(row.origin || row.pickup);
  const destObj = record(row.destination || row.dest || row.dropoff);
  const origin = place(row.originCity || originObj.city || row.origin, row.originState || originObj.state);
  const dest = place(row.destCity || row.destinationCity || destObj.city || row.destination, row.destState || row.destinationState || destObj.state);
  if (!validCity(origin.city, origin.state) || !validCity(dest.city, dest.state)) return null;
  const sourceId = text(row.sourceId || row.loadId || row.id, 80) || `${origin.city}-${dest.city}`;
  const postedRate = postedRateOf(row);
  const loadedMiles = positive(row.loadedMiles ?? row.miles ?? row.distance ?? row.tripMiles);
  const equipmentRaw = text(row.equipment || row.truckType || row.equipmentType, 80);
  const datEquipment: Record<string, string> = {
    V: "Van", F: "Flatbed", R: "Reefer", S: "Van Insulated", SB: "Straight Box Truck",
    N: "Conestoga", C: "Container", D: "Step Deck", K: "Removable GooseNeck",
    B: "Hopper Bottom", Z: "Van Hazmat", O: "Power Only", T: "Tanker",
  };
  const equipment = source === "DAT One" && datEquipment[equipmentRaw.toUpperCase()]
    ? datEquipment[equipmentRaw.toUpperCase()]
    : source === "Trucker Tools" || source === "TruckSmarter"
      ? normalizeTruckerToolsEquipment(equipmentRaw)
      : equipmentRaw || "Van";
  const prefix = source === "DAT One" ? "dat" : source === "TruckSmarter" ? "ts" : "tt";
  const broker = text(row.broker && typeof row.broker === "object" ? record(row.broker).name : row.broker, 120) || `${source} posting`;
  if (!hasLoadMetadata(row, postedRate, loadedMiles, broker)) return null;
  return {
    id: text(row.id, 120) || `${prefix}-${sourceId}`,
    source,
    sourceId,
    sourceUrl: safeUrl(source, row.sourceUrl),
    sourceKind: "live",
    originCity: origin.city,
    originState: origin.state,
    destCity: dest.city,
    destState: dest.state,
    equipment,
    loadSize: text(row.loadSize, 40),
    weightLbs: positive(row.weightLbs ?? row.weight),
    lengthFt: positive(row.lengthFt ?? row.length),
    lengthLabel: text(row.lengthLabel, 40),
    commodity: text(row.commodity, 240),
    pickupDate: normalizePickup(text(row.pickupDate || row.pickupTimeUTC, 40)),
    loadedMiles,
    loadedMilesBasis: text(row.loadedMilesBasis, 80) || (loadedMiles ? `posted by ${source}` : ""),
    postedRate,
    rateNote: text(row.rateNote, 80) || (postedRate ? "Posted" : "No rate posted"),
    broker,
    brokerEmail: brokerEmailOf(row),
    brokerPhone: text(row.brokerPhone, 40) || text(row.contactPhone, 40) || text(row.contact_phone, 40) || undefined,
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
