import { cleanCargoNote, lengthFromFeet } from "@/lib/cargo";
import { extractEmail } from "@/lib/pick-email";
import { normalizePickupDate } from "@/lib/pickup";
import { classifyEquipment, equipmentClass, parseEquipmentSelection, type EquipmentMode } from "@/lib/equipment";
import { money, num, titleCase } from "@/lib/score";

export type DatRawLoad = {
  id: string;
  source: "DAT One";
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

export type DatConnectorStatus = {
  id: "dat";
  name: "DAT One";
  configured: boolean;
  connected: boolean;
  badge: "NOT CONNECTED" | "LIVE" | "AUTH FAILED";
  authMode: "none" | "api_key" | "client_credentials";
  userEmailSet: boolean;
  checkedAt: string;
  note: string;
};

const IDENTITY = "https://identity.api.dat.com";
const FREIGHT = "https://freight.api.dat.com";

const tokenCache = globalThis as unknown as {
  datToken?: { value: string; expiresAt: number };
};

function env(name: string): string {
  return process.env[name]?.trim() ?? "";
}

export function datCredentials() {
  const apiKey = env("DAT_API_KEY");
  const clientId = env("DAT_CLIENT_ID");
  const clientSecret = env("DAT_CLIENT_SECRET");
  const userEmail = env("DAT_USER_EMAIL");
  const clientPair = Boolean(clientId && clientSecret);
  return {
    apiKey,
    clientId,
    clientSecret,
    userEmail,
    configured: Boolean(apiKey || clientPair),
    authMode: clientPair ? ("client_credentials" as const) : apiKey ? ("api_key" as const) : ("none" as const),
  };
}

async function datFetch(url: string, init: RequestInit, timeoutMs = 20000): Promise<{ status: number; body: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
    return { status: response.status, body: await response.text() };
  } finally {
    clearTimeout(timer);
  }
}

function readToken(body: string): string {
  try {
    const data = JSON.parse(body) as Record<string, unknown>;
    return String(data.accessToken ?? data.access_token ?? data.token ?? "");
  } catch {
    return "";
  }
}

async function organizationToken(username: string, password: string): Promise<string> {
  const response = await datFetch(`${IDENTITY}/access/v1/token/organization`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`DAT organization auth HTTP ${response.status}`);
  }
  const token = readToken(response.body);
  if (!token) throw new Error("DAT organization token missing");
  return token;
}

async function userToken(orgToken: string, username: string): Promise<string> {
  const response = await datFetch(`${IDENTITY}/access/v1/token/user`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${orgToken}`,
    },
    body: JSON.stringify({ username }),
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`DAT user auth HTTP ${response.status}`);
  }
  const token = readToken(response.body);
  if (!token) throw new Error("DAT user token missing");
  return token;
}

export async function getDatAccessToken(): Promise<string> {
  const creds = datCredentials();
  if (!creds.configured) throw new Error("DAT One credentials are not configured");
  if (tokenCache.datToken && tokenCache.datToken.expiresAt > Date.now() + 30_000) {
    return tokenCache.datToken.value;
  }

  let token = "";
  if (creds.clientId && creds.clientSecret) {
    const org = await organizationToken(creds.clientId, creds.clientSecret);
    token = creds.userEmail ? await userToken(org, creds.userEmail) : org;
  } else if (creds.apiKey && creds.userEmail) {
    try {
      const org = await organizationToken(creds.userEmail, creds.apiKey);
      token = await userToken(org, creds.userEmail);
    } catch {
      token = creds.apiKey;
    }
  } else {
    token = creds.apiKey;
  }

  tokenCache.datToken = { value: token, expiresAt: Date.now() + 20 * 60_000 };
  return token;
}

function equipmentLabel(code: string): string {
  const classified = classifyEquipment(code, code);
  const item = equipmentClass(classified.equipmentClass);
  return item ? `${classified.equipmentCode} · ${item.label}` : code;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function place(value: unknown): { city: string; state: string } {
  const row = asRecord(value);
  const nested = asRecord(row.place ?? row.location ?? row.address);
  const city = String(row.city ?? nested.city ?? row.originCity ?? row.destinationCity ?? "");
  const state = String(
    row.stateProv ?? row.stateProvince ?? row.state ?? nested.stateProv ?? nested.stateProvince ?? nested.state ?? "",
  ).toUpperCase();
  return { city: titleCase(city), state };
}

function collectMatches(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  const row = asRecord(payload);
  for (const key of ["matches", "results", "assets", "loads", "data", "items"]) {
    if (Array.isArray(row[key])) return row[key] as unknown[];
  }
  const nested = asRecord(row.data);
  for (const key of ["matches", "results", "assets", "loads"]) {
    if (Array.isArray(nested[key])) return nested[key] as unknown[];
  }
  return [];
}

function queryId(payload: unknown): string {
  const row = asRecord(payload);
  return String(row.queryId ?? row.id ?? asRecord(row.data).queryId ?? asRecord(row.data).id ?? "");
}

export function normalizeDatMatch(raw: unknown): DatRawLoad | null {
  const row = asRecord(raw);
  const asset = asRecord(row.asset ?? row.load ?? row.shipment ?? row);
  const lane = asRecord(asset.lane ?? row.lane);
  const origin = place(asset.origin ?? lane.origin ?? row.origin ?? asset.pickup);
  const dest = place(asset.destination ?? lane.destination ?? row.destination ?? asset.drop);
  if (!origin.city || !dest.city) return null;

  const rateObj = asRecord(asset.rate ?? row.rate ?? asset.payment);
  const postedRate =
    money(asset.rateUsd) ??
    money(rateObj.rateUsd) ??
    money(rateObj.amount) ??
    money(asset.rate) ??
    money(row.rate) ??
    money(asset.loadBoardRate);
  const miles =
    num(asset.tripMiles) ??
    num(asset.mileage) ??
    num(asset.miles) ??
    num(asRecord(asset.trip).miles) ??
    num(row.tripMiles);
  const equipmentCodeValue = String(
    asset.equipmentType ?? asRecord(asset.equipment).type ?? row.equipmentType ?? asset.equipment ?? "",
  );
  const id = String(asset.id ?? asset.matchId ?? row.id ?? row.matchId ?? `${origin.city}-${dest.city}-${postedRate ?? "na"}`);
  const poster = asRecord(asset.posterInfo ?? asset.poster ?? row.posterInfo);
  const pickupRaw = String(
    asset.pickupDate ??
      asRecord(asset.availability).earliestWhen ??
      asset.servicedWhen ??
      row.postedWhen ??
      "",
  );
  const pickup = normalizePickupDate(pickupRaw) ?? pickupRaw.slice(0, 10);
  const sizeRaw = asset.fullPartial ?? asset.loadSize ?? row.fullPartial ?? asset.mode ?? row.mode ?? "";
  const length = lengthFromFeet(
    asset.lengthFeet ?? asset.lengthFt ?? asset.length ?? row.lengthFeet ?? row.length,
  );
  const commodityValue = asset.commodity ?? row.commodity;
  const commodityRecord = commodityValue && typeof commodityValue === "object" ? asRecord(commodityValue) : {};

  return {
    id: `dat-${id}`,
    source: "DAT One",
    sourceId: id,
    sourceUrl: "https://one.dat.com/",
    sourceKind: "live",
    originCity: origin.city,
    originState: origin.state,
    destCity: dest.city,
    destState: dest.state,
    equipment: equipmentLabel(equipmentCodeValue || "V"),
    loadSize: String(sizeRaw ?? "").trim(),
    weightLbs: num(asset.weightPounds) ?? num(asset.weight) ?? num(row.weight),
    lengthFt: length.lengthFt,
    lengthLabel: length.lengthLabel,
    commodity: cleanCargoNote(
      typeof commodityValue === "string" ? commodityValue : "",
      commodityRecord.details,
      commodityRecord.name,
      commodityRecord.commodity,
      asset.comments,
      asset.notes,
      row.comments,
      row.notes,
    ),
    pickupDate: pickup,
    loadedMiles: miles,
    loadedMilesBasis: miles ? "posted by DAT One" : "",
    postedRate,
    rateNote: postedRate ? "Posted" : "No rate posted",
    broker: String(poster.companyName ?? poster.name ?? asset.companyName ?? "DAT One posting"),
    brokerEmail: extractEmail(poster.email, poster.contactEmail, asset.contactEmail, row.email),
  };
}

async function authorizedFreight(path: string, token: string, init: RequestInit = {}) {
  return datFetch(`${FREIGHT}${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(init.headers ?? {}),
    },
  });
}

export type DatApiSearch = {
  destinationCity?: string;
  destinationState?: string;
  dateStart?: string;
  dateEnd?: string;
  originDeadhead?: number;
  destDeadhead?: number;
  loadType?: "both" | "full" | "partial";
  lengthFt?: number | null;
  maxWeightLbs?: number | null;
  searchBackHours?: number;
};

async function searchBodies(
  city: string,
  state: string,
  equipment: string,
  pickupDate?: string,
  mode: EquipmentMode = "all",
  maxWeightLbs?: number | null,
  search: DatApiSearch = {},
) {
  const codes = parseEquipmentSelection(equipment);
  const classes = codes.filter((code) => code !== "SB");
  const types = codes.includes("SB") ? (mode === "only" ? codes : ["SB", ...classes]) : (mode === "only" ? codes : []);
  const dateStart = search.dateStart || pickupDate || "";
  const dateEnd = search.dateEnd || dateStart;
  const availability = dateStart
    ? {
        earliestWhen: `${dateStart}T00:00:00.000Z`,
        ...(dateEnd ? { latestWhen: `${dateEnd}T23:59:59.000Z` } : {}),
      }
    : undefined;
  const weightLbs = search.maxWeightLbs ?? maxWeightLbs;
  const weight = weightLbs != null && weightLbs > 0 ? { maxWeightPounds: weightLbs, maxWeightLbs: weightLbs } : {};
  const originDeadhead = search.originDeadhead && search.originDeadhead > 0 ? search.originDeadhead : 150;
  const destDeadhead = search.destDeadhead && search.destDeadhead > 0 ? search.destDeadhead : originDeadhead;
  const maxAgeMinutes = (search.searchBackHours && search.searchBackHours > 0 ? search.searchBackHours : 24) * 60;
  const fullPartial = search.loadType === "full" ? "FULL" : search.loadType === "partial" ? "PARTIAL" : "BOTH";
  const length = search.lengthFt && search.lengthFt > 0 ? { maxLengthFeet: search.lengthFt, lengthFeet: search.lengthFt } : {};
  const destination = search.destinationCity && search.destinationState
    ? { city: search.destinationCity, stateProvince: search.destinationState, country: "US" }
    : undefined;
  const flat = {
    origin: { city, stateProvince: state, country: "US" },
    ...(destination ? { destination } : {}),
    equipmentType: codes[0],
    equipmentClasses: classes,
    equipmentTypes: types.length ? types : codes,
    equipmentMode: mode,
    maxAgeMinutes,
    maxOriginDeadheadMiles: originDeadhead,
    maxDestinationDeadheadMiles: destDeadhead,
    fullPartial,
    ...weight,
    ...length,
    ...(availability ? { availability, pickupDate: dateStart, dateEnd } : {}),
  };
  const criteria = {
    criteria: {
      lane: {
        assetType: "SHIPMENT",
        equipment: mode === "only" || codes.includes("SB")
          ? { types: types.length ? types : codes, classes }
          : { classes },
        origin: { place: { city, stateProv: state, country: "US" } },
        ...(destination
          ? { destination: { place: { city: destination.city, stateProv: destination.stateProvince, country: "US" } } }
          : {}),
      },
      maxAgeMinutes,
      maxOriginDeadheadMiles: originDeadhead,
      maxDestinationDeadheadMiles: destDeadhead,
      fullPartial,
      ...weight,
      ...length,
      ...(availability ? { availability } : {}),
    },
  };
  return [criteria, flat];
}

export async function fetchDatLoads(
  city: string,
  state: string,
  equipment: string,
  pickupDate?: string,
  mode: EquipmentMode = "all",
  maxWeightLbs?: number | null,
  search: DatApiSearch = {},
): Promise<DatRawLoad[]> {
  const token = await getDatAccessToken();
  let payload: unknown = null;
  let lastStatus = 0;
  for (const body of await searchBodies(city, state, equipment, pickupDate, mode, maxWeightLbs, search)) {
    const response = await authorizedFreight("/search/v3/asset-queries", token, {
      method: "POST",
      body: JSON.stringify(body),
    });
    lastStatus = response.status;
    if (response.status === 401 || response.status === 403) {
      tokenCache.datToken = undefined;
      throw new Error(`DAT search auth HTTP ${response.status}`);
    }
    if (response.status >= 200 && response.status < 300) {
      payload = JSON.parse(response.body || "{}");
      break;
    }
  }
  if (!payload) throw new Error(`DAT search HTTP ${lastStatus || "failed"}`);

  let matches = collectMatches(payload);
  const id = queryId(payload);
  if (!matches.length && id) {
    for (const path of [`/search/v3/asset-queries/${encodeURIComponent(id)}/matches`, `/search/v3/asset-queries/${encodeURIComponent(id)}`]) {
      const response = await authorizedFreight(path, token, { method: "GET" });
      if (response.status >= 200 && response.status < 300) {
        matches = collectMatches(JSON.parse(response.body || "{}"));
        if (matches.length) break;
      }
    }
  }

  const loads: DatRawLoad[] = [];
  const seen = new Set<string>();
  for (const match of matches.slice(0, 150)) {
    const load = normalizeDatMatch(match);
    if (!load || seen.has(load.id)) continue;
    seen.add(load.id);
    loads.push(load);
  }
  return loads;
}

export async function datConnectorStatus(probe = false): Promise<DatConnectorStatus> {
  const creds = datCredentials();
  const checkedAt = new Date().toISOString();
  if (!creds.configured) {
    return {
      id: "dat",
      name: "DAT One",
      configured: false,
      connected: false,
      badge: "NOT CONNECTED",
      authMode: "none",
      userEmailSet: Boolean(creds.userEmail),
      checkedAt,
      note: "Add DAT_API_KEY, or DAT_CLIENT_ID and DAT_CLIENT_SECRET, in App Secrets.",
    };
  }
  if (!probe) {
    return {
      id: "dat",
      name: "DAT One",
      configured: true,
      connected: true,
      badge: "LIVE",
      authMode: creds.authMode,
      userEmailSet: Boolean(creds.userEmail),
      checkedAt,
      note: "DAT credentials are configured on the server. Use Test Connection to verify the live API.",
    };
  }
  try {
    await getDatAccessToken();
    const token = tokenCache.datToken?.value ?? "";
    const probeResponse = await authorizedFreight("/search/v3/asset-queries", token, {
      method: "POST",
      body: JSON.stringify({
        origin: { city: "Chicago", stateProvince: "IL", country: "US" },
        maxAgeMinutes: 60,
      }),
    });
    if (probeResponse.status === 401 || probeResponse.status === 403) {
      throw new Error(`DAT rejected the configured credentials (HTTP ${probeResponse.status})`);
    }
    return {
      id: "dat",
      name: "DAT One",
      configured: true,
      connected: probeResponse.status < 500,
      badge: probeResponse.status === 401 || probeResponse.status === 403 ? "AUTH FAILED" : "LIVE",
      authMode: creds.authMode,
      userEmailSet: Boolean(creds.userEmail),
      checkedAt,
      note:
        probeResponse.status < 500
          ? `DAT One API reachable with configured credentials (HTTP ${probeResponse.status}).`
          : `DAT One API returned HTTP ${probeResponse.status}.`,
    };
  } catch (error) {
    return {
      id: "dat",
      name: "DAT One",
      configured: true,
      connected: false,
      badge: "AUTH FAILED",
      authMode: creds.authMode,
      userEmailSet: Boolean(creds.userEmail),
      checkedAt,
      note: error instanceof Error ? error.message : "DAT connection test failed",
    };
  }
}
