import { sql } from "@/lib/db";

export type EldProvider = "motive" | "samsara" | "geotab" | "omnitracs";

export type EldVehicle = {
  id: string;
  name: string;
  vehicleNumber: string;
  driverName: string;
  lat: number;
  lon: number;
  speedMph: number;
  heading: number;
  locatedAt: string | null;
};

export type EldFieldStatus = {
  name: string;
  label: string;
  required: boolean;
  secret: boolean;
  set: boolean;
};

export type EldConnectorStatus = {
  id: "eld";
  provider: EldProvider;
  providerLabel: string;
  fleetId: string;
  configured: boolean;
  verified: boolean;
  live: boolean;
  badge: "ELD: Simulated" | `ELD: Live (${string})`;
  checkedAt: string;
  vehicleCount: number;
  note: string;
  fields: EldFieldStatus[];
};

const PROVIDERS: Record<EldProvider, string> = {
  motive: "Motive",
  samsara: "Samsara",
  geotab: "Geotab",
  omnitracs: "Omnitracs",
};

const vehicleCache = globalThis as unknown as {
  eldVehicles?: { at: number; provider: EldProvider; vehicles: EldVehicle[] };
};

function env(name: string): string {
  return process.env[name]?.trim() ?? "";
}

export function isEldProvider(value: string): value is EldProvider {
  return value === "motive" || value === "samsara" || value === "geotab" || value === "omnitracs";
}

function providerLabel(provider: EldProvider): string {
  return PROVIDERS[provider];
}

function fieldsFor(provider: EldProvider, fleetId: string): EldFieldStatus[] {
  if (provider === "motive") {
    return [
      { name: "MOTIVE_API_KEY", label: "API Key / Token", required: true, secret: true, set: Boolean(env("MOTIVE_API_KEY")) },
      { name: "MOTIVE_COMPANY_ID", label: "Fleet / Org ID", required: false, secret: false, set: Boolean(fleetId || env("MOTIVE_COMPANY_ID")) },
    ];
  }
  if (provider === "samsara") {
    return [
      { name: "SAMSARA_API_TOKEN", label: "API Key / Token", required: true, secret: true, set: Boolean(env("SAMSARA_API_TOKEN")) },
      { name: "SAMSARA_ORG_ID", label: "Fleet / Org ID", required: false, secret: false, set: Boolean(fleetId || env("SAMSARA_ORG_ID")) },
    ];
  }
  if (provider === "geotab") {
    return [
      { name: "GEOTAB_USERNAME", label: "Username", required: true, secret: true, set: Boolean(env("GEOTAB_USERNAME")) },
      { name: "GEOTAB_PASSWORD", label: "Password", required: true, secret: true, set: Boolean(env("GEOTAB_PASSWORD")) },
      { name: "GEOTAB_DATABASE", label: "Database / Fleet ID", required: false, secret: false, set: Boolean(fleetId || env("GEOTAB_DATABASE")) },
      { name: "GEOTAB_SERVER", label: "Server", required: false, secret: false, set: Boolean(env("GEOTAB_SERVER")) },
    ];
  }
  return [
    { name: "OMNITRACS_API_TOKEN", label: "API Key / Token", required: true, secret: true, set: Boolean(env("OMNITRACS_API_TOKEN")) },
    { name: "OMNITRACS_COMPANY_ID", label: "Fleet / Org ID", required: false, secret: false, set: Boolean(fleetId || env("OMNITRACS_COMPANY_ID")) },
  ];
}

function configured(provider: EldProvider): boolean {
  return fieldsFor(provider, "").filter((field) => field.required).every((field) => field.set);
}

async function ensureEldTable() {
  await sql(`create table if not exists eld_connector (
    id integer primary key,
    provider text not null default 'motive',
    fleet_id text not null default '',
    verified boolean not null default false,
    verified_at timestamptz,
    last_note text not null default '',
    vehicle_count integer not null default 0,
    updated_at timestamptz not null default now()
  )`);
  await sql(`insert into eld_connector (id, provider) values (1, 'motive') on conflict (id) do nothing`);
}

async function readSettings(): Promise<{ provider: EldProvider; fleetId: string; verified: boolean; note: string; vehicleCount: number }> {
  try {
    await ensureEldTable();
    const rows = await sql<{
      provider: string;
      fleet_id: string;
      verified: boolean;
      last_note: string;
      vehicle_count: number;
    }>("select provider, fleet_id, verified, last_note, vehicle_count from eld_connector where id = 1");
    const row = rows[0];
    const provider = row && isEldProvider(row.provider) ? row.provider : "motive";
    return {
      provider,
      fleetId: row?.fleet_id ?? "",
      verified: Boolean(row?.verified),
      note: row?.last_note ?? "",
      vehicleCount: Number(row?.vehicle_count ?? 0),
    };
  } catch {
    return { provider: "motive", fleetId: "", verified: false, note: "", vehicleCount: 0 };
  }
}

async function writeSettings(patch: {
  provider?: EldProvider;
  fleetId?: string;
  verified?: boolean;
  note?: string;
  vehicleCount?: number;
}) {
  await ensureEldTable();
  const current = await readSettings();
  const provider = patch.provider ?? current.provider;
  const fleetId = patch.fleetId ?? current.fleetId;
  const verified = patch.verified ?? current.verified;
  const note = patch.note ?? current.note;
  const vehicleCount = patch.vehicleCount ?? current.vehicleCount;
  await sql(
    `insert into eld_connector (id, provider, fleet_id, verified, verified_at, last_note, vehicle_count, updated_at)
     values (1, $1, $2, $3, case when $3 then now() else null end, $4, $5, now())
     on conflict (id) do update set
       provider = excluded.provider,
       fleet_id = excluded.fleet_id,
       verified = excluded.verified,
       verified_at = case when excluded.verified then now() else null end,
       last_note = excluded.last_note,
       vehicle_count = excluded.vehicle_count,
       updated_at = now()`,
    [provider, fleetId, verified, note, vehicleCount],
  );
}

export async function saveEldSettings(provider: string, fleetId: string): Promise<EldConnectorStatus> {
  if (!isEldProvider(provider)) throw new Error("Choose Motive, Samsara, Geotab, or Omnitracs.");
  const current = await readSettings();
  const nextFleet = fleetId.trim().slice(0, 80);
  const changed = current.provider !== provider || current.fleetId !== nextFleet;
  await writeSettings({
    provider,
    fleetId: nextFleet,
    verified: changed ? false : current.verified,
    note: changed ? "Provider settings saved. Run Test Connection to verify live credentials." : current.note,
    vehicleCount: changed ? 0 : current.vehicleCount,
  });
  if (changed) vehicleCache.eldVehicles = undefined;
  return eldConnectorStatus(false);
}

function statusFrom(
  settings: { provider: EldProvider; fleetId: string; verified: boolean; note: string; vehicleCount: number },
  live: boolean,
  note: string,
): EldConnectorStatus {
  const label = providerLabel(settings.provider);
  return {
    id: "eld",
    provider: settings.provider,
    providerLabel: label,
    fleetId: settings.fleetId,
    configured: configured(settings.provider),
    verified: settings.verified && live,
    live,
    badge: live ? `ELD: Live (${label})` : "ELD: Simulated",
    checkedAt: new Date().toISOString(),
    vehicleCount: live ? settings.vehicleCount : 0,
    note,
    fields: fieldsFor(settings.provider, settings.fleetId),
  };
}

export async function eldConnectorStatus(probe = false): Promise<EldConnectorStatus> {
  const settings = await readSettings();
  const ready = configured(settings.provider);
  if (!ready) {
    if (settings.verified) await writeSettings({ verified: false, vehicleCount: 0, note: "ELD credentials are not configured. Simulated telemetry stays on." }).catch(() => undefined);
    return statusFrom(
      { ...settings, verified: false, vehicleCount: 0 },
      false,
      `Add the ${providerLabel(settings.provider)} secrets in App Secrets, then run Test Connection. Until that check succeeds, HaulDesk stays on simulated ELD telemetry.`,
    );
  }
  if (!probe) {
    const live = settings.verified;
    return statusFrom(
      settings,
      live,
      live
        ? settings.note || `${providerLabel(settings.provider)} credentials were verified. Live vehicle locations are in use.`
        : `${providerLabel(settings.provider)} secrets are present. Run Test Connection to switch from simulated telemetry to live locations.`,
    );
  }
  try {
    const vehicles = await fetchProviderVehicles(settings.provider, settings.fleetId);
    vehicleCache.eldVehicles = { at: Date.now(), provider: settings.provider, vehicles };
    const note = `${providerLabel(settings.provider)} connection verified. ${vehicles.length} vehicle location${vehicles.length === 1 ? "" : "s"} returned.`;
    await writeSettings({ verified: true, note, vehicleCount: vehicles.length });
    return statusFrom({ ...settings, verified: true, note, vehicleCount: vehicles.length }, true, note);
  } catch (error) {
    const note = error instanceof Error ? error.message : "ELD connection test failed";
    await writeSettings({ verified: false, note, vehicleCount: 0 }).catch(() => undefined);
    vehicleCache.eldVehicles = undefined;
    return statusFrom({ ...settings, verified: false, note, vehicleCount: 0 }, false, note);
  }
}

export async function liveEldVehicles(): Promise<{ live: boolean; provider: EldProvider; providerLabel: string; vehicles: EldVehicle[] }> {
  const status = await eldConnectorStatus(false);
  if (!status.live) return { live: false, provider: status.provider, providerLabel: status.providerLabel, vehicles: [] };
  const cached = vehicleCache.eldVehicles;
  if (cached && cached.provider === status.provider && Date.now() - cached.at < 30_000) {
    return { live: true, provider: status.provider, providerLabel: status.providerLabel, vehicles: cached.vehicles };
  }
  try {
    const vehicles = await fetchProviderVehicles(status.provider, status.fleetId);
    vehicleCache.eldVehicles = { at: Date.now(), provider: status.provider, vehicles };
    return { live: true, provider: status.provider, providerLabel: status.providerLabel, vehicles };
  } catch {
    await writeSettings({ verified: false, vehicleCount: 0, note: "Live ELD fetch failed. Simulated telemetry is shown until Test Connection succeeds again." }).catch(() => undefined);
    return { live: false, provider: status.provider, providerLabel: status.providerLabel, vehicles: [] };
  }
}

async function eldFetch(url: string, init: RequestInit = {}): Promise<{ status: number; body: string }> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") throw new Error("ELD upstream must use https");
  const host = parsed.hostname.toLowerCase();
  const allowed =
    host === "api.gomotive.com" ||
    host === "api.samsara.com" ||
    host === "my.geotab.com" ||
    host.endsWith(".geotab.com") ||
    host === "rdc-prod-ws.aws.roadnet.com";
  if (!allowed) throw new Error("ELD upstream host is not allowlisted");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal, cache: "no-store", redirect: "manual" });
    return { status: response.status, body: await response.text() };
  } finally {
    clearTimeout(timer);
  }
}

function num(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

async function fetchProviderVehicles(provider: EldProvider, fleetId: string): Promise<EldVehicle[]> {
  if (provider === "motive") return fetchMotive();
  if (provider === "samsara") return fetchSamsara();
  if (provider === "geotab") return fetchGeotab(fleetId);
  return fetchOmnitracs(fleetId);
}

async function fetchMotive(): Promise<EldVehicle[]> {
  const key = env("MOTIVE_API_KEY");
  const headers: Record<string, string> = { Accept: "application/json", "X-Api-Key": key };
  let response = await eldFetch("https://api.gomotive.com/v1/vehicle_locations?per_page=100&page_no=1", { headers });
  if (response.status === 401 || response.status === 403) {
    response = await eldFetch("https://api.gomotive.com/v1/vehicle_locations?per_page=100&page_no=1", {
      headers: { Accept: "application/json", Authorization: `Bearer ${key}` },
    });
  }
  if (response.status === 401 || response.status === 403) throw new Error(`Motive rejected the configured credentials (HTTP ${response.status}).`);
  if (response.status < 200 || response.status >= 300) throw new Error(`Motive vehicle locations returned HTTP ${response.status}.`);
  const data = JSON.parse(response.body) as { vehicles?: unknown[] };
  const vehicles: EldVehicle[] = [];
  for (const item of data.vehicles ?? []) {
    const row = asRecord(item);
    const vehicle = asRecord(row.vehicle ?? row);
    const location = asRecord(vehicle.current_location ?? row.current_location);
    const lat = num(location.lat);
    const lon = num(location.lon);
    if (lat == null || lon == null) continue;
    const driver = asRecord(vehicle.current_driver ?? row.current_driver);
    const driverName = `${driver.first_name ?? ""} ${driver.last_name ?? ""}`.trim();
    vehicles.push({
      id: String(vehicle.id ?? row.id ?? vehicles.length),
      name: String(vehicle.number ?? vehicle.id ?? "Motive vehicle"),
      vehicleNumber: String(vehicle.number ?? ""),
      driverName,
      lat,
      lon,
      speedMph: num(location.speed) ?? 0,
      heading: num(location.bearing) ?? 0,
      locatedAt: location.located_at ? String(location.located_at) : null,
    });
  }
  return vehicles;
}

async function fetchSamsara(): Promise<EldVehicle[]> {
  const token = env("SAMSARA_API_TOKEN");
  const vehicles: EldVehicle[] = [];
  let after = "";
  for (let page = 0; page < 5; page += 1) {
    const url = new URL("https://api.samsara.com/fleet/vehicles/stats");
    url.searchParams.set("types", "gps");
    if (after) url.searchParams.set("after", after);
    const response = await eldFetch(url.toString(), {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
    });
    if (response.status === 401 || response.status === 403) throw new Error(`Samsara rejected the configured credentials (HTTP ${response.status}).`);
    if (response.status < 200 || response.status >= 300) throw new Error(`Samsara vehicle stats returned HTTP ${response.status}.`);
    const data = JSON.parse(response.body) as { data?: unknown[]; pagination?: { endCursor?: string; hasNextPage?: boolean } };
    for (const item of data.data ?? []) {
      const row = asRecord(item);
      const gps = asRecord(row.gps);
      const lat = num(gps.latitude);
      const lon = num(gps.longitude);
      if (lat == null || lon == null) continue;
      vehicles.push({
        id: String(row.id ?? vehicles.length),
        name: String(row.name ?? row.id ?? "Samsara vehicle"),
        vehicleNumber: String(row.name ?? ""),
        driverName: "",
        lat,
        lon,
        speedMph: num(gps.speedMilesPerHour) ?? 0,
        heading: num(gps.headingDegrees) ?? 0,
        locatedAt: gps.time ? String(gps.time) : null,
      });
    }
    if (!data.pagination?.hasNextPage || !data.pagination.endCursor) break;
    after = data.pagination.endCursor;
  }
  return vehicles;
}

function geotabHost(): string {
  const raw = env("GEOTAB_SERVER") || "my.geotab.com";
  const host = raw.replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  if (host !== "my.geotab.com" && !host.endsWith(".geotab.com")) throw new Error("GEOTAB_SERVER must be a geotab.com host.");
  return host;
}

async function geotabCall(host: string, method: string, params: Record<string, unknown>): Promise<unknown> {
  const response = await eldFetch(`https://${host}/apiv1`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ method, params }),
  });
  if (response.status < 200 || response.status >= 300) throw new Error(`Geotab ${method} returned HTTP ${response.status}.`);
  const data = JSON.parse(response.body) as { result?: unknown; error?: { message?: string; data?: { type?: string } } };
  if (data.error) throw new Error(data.error.message || data.error.data?.type || `Geotab ${method} failed.`);
  return data.result;
}

async function fetchGeotab(fleetId: string): Promise<EldVehicle[]> {
  const userName = env("GEOTAB_USERNAME");
  const password = env("GEOTAB_PASSWORD");
  const database = fleetId || env("GEOTAB_DATABASE");
  let host = geotabHost();
  const auth = asRecord(
    await geotabCall(host, "Authenticate", {
      userName,
      password,
      ...(database ? { database } : {}),
    }),
  );
  const path = String(auth.path ?? "ThisServer");
  if (path && path !== "ThisServer") {
    const next = path.replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
    if (next !== "my.geotab.com" && !next.endsWith(".geotab.com")) throw new Error("Geotab returned an unexpected server.");
    host = next;
  }
  const credentials = asRecord(auth.credentials);
  if (!credentials.sessionId) throw new Error("Geotab authentication did not return a session.");
  const rows = (await geotabCall(host, "Get", { typeName: "DeviceStatusInfo", credentials })) as unknown[];
  const vehicles: EldVehicle[] = [];
  for (const item of Array.isArray(rows) ? rows : []) {
    const row = asRecord(item);
    const lat = num(row.latitude);
    const lon = num(row.longitude);
    if (lat == null || lon == null) continue;
    const device = asRecord(row.device);
    const driver = asRecord(row.driver);
    const speedKmh = num(row.speed);
    vehicles.push({
      id: String(device.id ?? row.id ?? vehicles.length),
      name: String(device.name ?? device.id ?? "Geotab vehicle"),
      vehicleNumber: String(device.name ?? ""),
      driverName: String(driver.name ?? `${driver.firstName ?? ""} ${driver.lastName ?? ""}`.trim()),
      lat,
      lon,
      speedMph: speedKmh == null ? 0 : Math.round(speedKmh * 0.621371 * 10) / 10,
      heading: num(row.bearing) ?? 0,
      locatedAt: row.dateTime ? String(row.dateTime) : null,
    });
  }
  return vehicles;
}

async function fetchOmnitracs(fleetId: string): Promise<EldVehicle[]> {
  const token = env("OMNITRACS_API_TOKEN");
  const org = fleetId || env("OMNITRACS_COMPANY_ID");
  const url = new URL("https://rdc-prod-ws.aws.roadnet.com/VehicleStatusWebService.svc/vehiclestatus/");
  url.searchParams.set("Limit", "200");
  url.searchParams.set("Offset", "0");
  if (org) {
    if (/^\d+$/.test(org)) url.searchParams.set("OrganizationSID", org);
    else url.searchParams.set("OrganizationID", org);
  }
  const response = await eldFetch(url.toString(), {
    headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
  });
  if (response.status === 401 || response.status === 403) throw new Error(`Omnitracs rejected the configured credentials (HTTP ${response.status}).`);
  if (response.status < 200 || response.status >= 300) throw new Error(`Omnitracs vehicle status returned HTTP ${response.status}.`);
  const parsed = JSON.parse(response.body) as unknown;
  const rows = Array.isArray(parsed) ? parsed : Array.isArray(asRecord(parsed).VehicleStatus) ? (asRecord(parsed).VehicleStatus as unknown[]) : [];
  const vehicles: EldVehicle[] = [];
  for (const item of rows) {
    const row = asRecord(item);
    const lat = num(row.VehicleLatitude);
    const lon = num(row.VehicleLongitude);
    if (lat == null || lon == null) continue;
    const speed = num(row.Speed) ?? 0;
    vehicles.push({
      id: String(row.VehicleSID ?? row.VehicleName ?? vehicles.length),
      name: String(row.VehicleName ?? row.DriverName ?? "Omnitracs vehicle"),
      vehicleNumber: String(row.VehicleName ?? ""),
      driverName: String(row.DriverName ?? ""),
      lat,
      lon,
      speedMph: speed > 120 ? Math.round(speed * 0.621371 * 10) / 10 : speed,
      heading: num(row.Heading) ?? 0,
      locatedAt: row.LastUpdate ? String(row.LastUpdate) : null,
    });
  }
  return vehicles;
}
