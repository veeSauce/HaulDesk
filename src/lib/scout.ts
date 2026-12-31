import { EQUIPMENT_COVERAGE_LOADS } from "@/data/equipment-coverage";
import { SAMPLE_LOADS } from "@/data/sample-loads";
import { cleanCargoNote, parseLength, parsePostedLoadSize, trulosCargoNote } from "@/lib/cargo";
import { datConnectorStatus, fetchDatLoads, type DatApiSearch } from "@/lib/dat";
import { applyDestinationPreference, parseDestination } from "@/lib/destination";
import { datSessionLoads, datSessionPublic } from "@/lib/dat-session";
import { extensionDatLoads, extensionStoreStamp, extensionTruckerToolsLoads, extensionTruckSmarterLoads } from "@/lib/extension-loads";
import { truckerToolsSessionLoads, truckerToolsSessionPublic } from "@/lib/trucker-tools-session";
import { truckSmarterSessionLoads, truckSmarterSessionPublic } from "@/lib/trucksmarter-session";
import { sql } from "@/lib/db";
import { mergeCrossPlatformLoads } from "@/lib/dedupe";
import { geocode, isStateCode, parseOrigin, roadMi, STATE_NAMES } from "@/lib/geo";
import {
  EQUIPMENT_CLASSES,
  classifyEquipment,
  loadPassesEquipmentFilter,
  normalizeWeightCap,
  parseClassCaps,
  parseEquipmentMode,
  parseEquipmentSelection,
  parseMaxWeightLbs,
  serializeClassCaps,
  serializeEquipmentSelection,
  type EquipmentMode,
  type WeightCap,
} from "@/lib/equipment";
import { extractEmail } from "@/lib/pick-email";
import { normalizePickupDate } from "@/lib/pickup";
import { parseCacheDate, scoutQueryKey } from "@/lib/scout-query";
import { readScoutQueryCache, writeScoutQueryCache } from "@/lib/scout-query-cache";
import {
  applyScoutSearchFilters,
  parseIsoDate,
  parseLoadType,
  parsePositiveNumber,
  parseSearchBackHours,
  type LoadTypeFilter,
} from "@/lib/search-filters";
import { BROWSER_UA, publicFetch } from "@/lib/http";
import { equipGroup, equipMatch, money, num, scoreLoad, titleCase } from "@/lib/score";
import type { LoadRecord, ScoutResult, SourceKind, SourceStatus } from "@/lib/types";

type RawLoad = Omit<
  LoadRecord,
  | "deadheadMiles"
  | "loadedRpm"
  | "allInRpm"
  | "qualityScore"
  | "scoreBasis"
  | "scoreBreakdown"
  | "counterOffer"
  | "meetsTargetRpm"
  | "withinMaxDeadhead"
  | "equipmentMatch"
  | "equipmentGroup"
  | "equipmentCode"
  | "equipmentClass"
  | "equipmentClasses"
  | "equipmentSubtype"
> & { equipmentGroup?: string };

const memory = globalThis as unknown as {
  scoutMemos?: Map<string, { key: string; at: number; result: ScoutResult }>;
  scoutInflights?: Map<string, Promise<ScoutResult>>;
  scoutGenerations?: Map<string, number>;
};

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function splitCityState(value: string): { city: string; state: string } {
  const idx = value.lastIndexOf(",");
  if (idx < 0) return { city: titleCase(value), state: "" };
  return { city: titleCase(value.slice(0, idx)), state: value.slice(idx + 1).trim().toUpperCase() };
}

function parsePickup(value: string): string {
  const cleaned = value.replace(/^Pickup\s*/i, "").trim();
  return normalizePickupDate(cleaned) ?? cleaned;
}

async function fetchTrulos(state: string): Promise<{ loads: RawLoad[]; status: SourceStatus }> {
  const fetchedAt = new Date().toISOString();
  const status: SourceStatus = {
    id: "trulos",
    board: "Trulos free load board",
    url: "https://www.trulos.com/load-board/",
    kind: "live",
    ok: false,
    loads: 0,
    withRate: 0,
    fetchedAt,
    note: "",
  };
  try {
    const page = await publicFetch("https://www.trulos.com/load-board/", {
      preferCurl: true,
      headers: { Accept: "text/html", "Accept-Language": "en-US,en;q=0.9" },
    });
    if (page.status !== 200) throw new Error(`Trulos page HTTP ${page.status}`);
    const token = page.body.match(/TRULOS_PUBLIC_LOADBOARD_TOKEN="([^"]+)/)?.[1] ?? "";
    if (!token) throw new Error("Trulos public page token missing");
    const loads: RawLoad[] = [];
    let pageNo = 1;
    let hasMore = true;
    while (hasMore && pageNo <= 3) {
      const url =
        `https://www.trulos.com/loadboard.php?page=${pageNo}&limit=100&sortColumn=pickupDate&sortOrder=asc` +
        `&originStates=${encodeURIComponent(state)}&includeTotal=1`;
      const api = await publicFetch(url, {
        preferCurl: true,
        headers: {
          Accept: "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Referer: "https://www.trulos.com/load-board/",
          "X-Trulos-Loadboard-Token": token,
        },
      });
      if (api.status !== 200) throw new Error(`Trulos API HTTP ${api.status}`);
      const data = JSON.parse(api.body) as {
        loads?: Array<Record<string, unknown>>;
        hasMore?: boolean;
      };
      for (const row of data.loads ?? []) {
        const rate = money(row.Rate);
        const weight = num(row.Weight);
        const id = String(row.LoadID ?? "");
        loads.push({
          id: `trulos-${id}`,
          source: "Trulos",
          sourceId: id,
          sourceUrl: `https://www.trulos.com/load-detail.php?id=${encodeURIComponent(id)}`,
          sourceKind: "live",
          originCity: titleCase(String(row.OriginCity ?? "")),
          originState: String(row.OriginState ?? "").toUpperCase(),
          destCity: titleCase(String(row.DestinationCity ?? "")),
          destState: String(row.DestinationState ?? "").toUpperCase(),
          equipment: String(row.Equipment ?? ""),
          loadSize: String(row.loadSize ?? "").trim(),
          weightLbs: weight != null && weight < 100 ? weight * 1000 : weight,
          lengthFt: null,
          lengthLabel: "",
          commodity: trulosCargoNote(row.comment),
          pickupDate: parsePickup(String(row.PickupDate ?? "")),
          loadedMiles: null,
          loadedMilesBasis: "",
          postedRate: rate,
          rateNote: rate ? "Posted" : String(row.Rate).toLowerCase() === "call" ? "Call for rate" : "No rate posted",
          broker: String(row.CompanyName ?? "").trim(),
          brokerEmail: extractEmail(row.CompanyName, row.comment, row.Email, row.ContactEmail),
        });
      }
      hasMore = Boolean(data.hasMore);
      pageNo += 1;
    }
    status.ok = true;
    status.loads = loads.length;
    status.withRate = loads.filter((l) => l.postedRate).length;
    status.note = "Live public Trulos feed. No MC login. Token issued to anonymous visitors.";
    return { loads, status };
  } catch (error) {
    status.ok = false;
    status.kind = "sample";
    status.note = `Live Trulos fetch failed: ${error instanceof Error ? error.message : "unknown error"}`;
    return { loads: [], status };
  }
}

async function fetchTql(city: string, state: string, pickupDate?: string): Promise<{ loads: RawLoad[]; status: SourceStatus }> {
  const fetchedAt = new Date().toISOString();
  const status: SourceStatus = {
    id: "tql",
    board: "TQL Carrier Dashboard (guest search)",
    url: "https://carrierdashboard.tql.com/LoadSearch",
    kind: "live",
    ok: false,
    loads: 0,
    withRate: 0,
    fetchedAt,
    note: "",
  };
  try {
    const body = JSON.stringify({
      CarrierID: 0,
      DestCity: "",
      DestCityId: "",
      DestRadius: "",
      DestState: "",
      IsActive: true,
      IsFavorite: 0,
      LoadDate: `${pickupDate || new Date().toISOString().slice(0, 10)}T00:00:00`,
      OriginCity: city,
      OriginCityID: "",
      OriginRadius: "250",
      OriginState: state,
      RowID: 0,
      SaveSearch: false,
      TrailerSizeId: "",
      TrailerTypeId: "",
      Weight: null,
      EquipmentMinLength: null,
      EquipmentMaxLength: null,
    });
    const response = await publicFetch(
      "https://lmservicesext.tql.com/carrierdashboard.web/api/SearchLoads2/SearchAvailableLoadsByState/",
      {
        method: "POST",
        body,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Origin: "https://carrierdashboard.tql.com",
          Referer: "https://carrierdashboard.tql.com/",
        },
      },
    );
    if (response.status !== 200) throw new Error(`TQL HTTP ${response.status}`);
    const data = JSON.parse(response.body) as { PostedLoads?: Array<Record<string, unknown>> };
    const loads: RawLoad[] = [];
    for (const row of data.PostedLoads ?? []) {
      const origin = (row.Origin ?? {}) as Record<string, unknown>;
      const dest = (row.Destination ?? {}) as Record<string, unknown>;
      const pickup = ((row.Pickups as Array<Record<string, unknown>> | undefined) ?? [{}])[0] ?? {};
      const dropList = (row.Drops as Array<Record<string, unknown>> | undefined) ?? [{}];
      const drop = dropList[dropList.length - 1] ?? {};
      const trailer = (row.TrailerType ?? {}) as Record<string, unknown>;
      const size = (row.TrailerSize ?? {}) as Record<string, unknown>;
      const rate = money(row.FlatRate) ?? money(row.BookItNowRate);
      const miles = num(row.Miles);
      const id = String(row.PostIdReferenceNumber ?? row.LoadPostingId ?? "");
      const equipment = `${trailer.TrailerType ?? ""}${size.TrailerSize ? ` / ${size.TrailerSize}` : ""}`.trim();
      const length = parseLength(size.TrailerSize);
      loads.push({
        id: `tql-${id}`,
        source: "TQL Carrier Dashboard",
        sourceId: id,
        sourceUrl: "https://carrierdashboard.tql.com/LoadSearch",
        sourceKind: "live",
        originCity: titleCase(String(pickup.City ?? origin.City ?? "")),
        originState: String(pickup.State ?? origin.StateCode ?? "").toUpperCase(),
        destCity: titleCase(String(drop.City ?? dest.City ?? "")),
        destState: String(drop.State ?? dest.StateCode ?? "").toUpperCase(),
        equipment,
        loadSize: String(row.Mode ?? "").trim(),
        weightLbs: num(row.Weight),
        lengthFt: length.lengthFt,
        lengthLabel: length.lengthLabel,
        commodity: cleanCargoNote(row.CommoditySummary, row.LoadRequirementSummary, row.LoadInstructions, row.SpecialInstruction, row.Notes),
        pickupDate: parsePickup(String(row.LoadDate ?? "")),
        loadedMiles: miles,
        loadedMilesBasis: miles ? "posted by TQL" : "",
        postedRate: rate,
        rateNote: rate ? "Posted" : "No rate shown to guests",
        broker: `TQL${row.SalesPersonFirstName ? ` (rep: ${row.SalesPersonFirstName})` : ""}`,
        brokerEmail: extractEmail(row.SalesPersonEmail, row.ContactEmail, row.Email, row.Notes, row.LoadInstructions),
      });
    }
    status.ok = true;
    status.loads = loads.length;
    status.withRate = loads.filter((l) => l.postedRate).length;
    status.note = "Live TQL guest search. Some posted flat rates; others hidden from guests.";
    return { loads, status };
  } catch (error) {
    status.ok = false;
    status.kind = "sample";
    status.note = `Live TQL fetch failed: ${error instanceof Error ? error.message : "unknown error"}`;
    return { loads: [], status };
  }
}

function parse123Rows(html: string): Array<Record<string, string>> {
  const rows: Array<Record<string, string>> = [];
  const blocks = html.match(/<ul class="row-info clearfix">([\s\S]*?)<\/ul>/g) ?? [];
  for (const block of blocks) {
    const cells: Record<string, string> = {};
    const items = block.matchAll(/<li class="([^"]+)">([\s\S]*?)<\/li>/g);
    for (const item of items) {
      cells[item[1].split(/\s+/)[0]] = decodeHtml(item[2]);
    }
    rows.push(cells);
  }
  return rows;
}

async function fetch123(city: string, state: string): Promise<{ loads: RawLoad[]; status: SourceStatus }> {
  const fetchedAt = new Date().toISOString();
  const status: SourceStatus = {
    id: "l123",
    board: "123Loadboard public preview pages",
    url: "https://www.123loadboard.com/find-loads/",
    kind: "live",
    ok: false,
    loads: 0,
    withRate: 0,
    fetchedAt,
    note: "",
  };
  const stateName = STATE_NAMES[state];
  if (!stateName) {
    status.note = "No 123Loadboard public state page for this origin.";
    return { loads: [], status };
  }
  const citySlug = city.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const pages = [
    `https://www.123loadboard.com/find-loads/${stateName}/all-cities/all-loads/`,
    `https://www.123loadboard.com/find-loads/${stateName}/${citySlug}/all-loads/`,
  ];
  const collected: Array<Record<string, string> & { _url: string }> = [];
  let okPages = 0;
  for (const url of pages) {
    try {
      const response = await publicFetch(url, { headers: { Accept: "text/html", "User-Agent": BROWSER_UA } });
      if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
      for (const row of parse123Rows(response.body)) collected.push({ ...row, _url: url });
      okPages += 1;
    } catch {
      // keep going; public preview pages can 404 for unknown cities
    }
  }
  const seen = new Set<string>();
  const loads: RawLoad[] = [];
  for (const row of collected) {
    const origin = splitCityState(row.origin ?? "");
    const dest = splitCityState(row.dest ?? "");
    const miles = num((row.miles ?? "").replace(/^Miles\s*/i, ""));
    const sizeWeight = row["size-weight"] ?? "";
    const weightMatch = sizeWeight.match(/([\d,]+)\s*lbs/i);
    const length = parseLength(sizeWeight);
    const equipment = (row.equip ?? "").replace(/^Equipment type\s*/i, "");
    const pickup = parsePickup(row.pickup ?? "");
    const key = `${origin.city}|${origin.state}|${dest.city}|${dest.state}|${pickup}|${miles}|${equipment}`;
    if (seen.has(key) || !origin.city) continue;
    seen.add(key);
    loads.push({
      id: `l123-${key}`,
      source: "123Loadboard",
      sourceId: "",
      sourceUrl: row._url,
      sourceKind: "live",
      originCity: origin.city,
      originState: origin.state,
      destCity: dest.city,
      destState: dest.state,
      equipment,
      loadSize: parsePostedLoadSize(sizeWeight),
      weightLbs: weightMatch ? num(weightMatch[1]) : null,
      lengthFt: length.lengthFt,
      lengthLabel: length.lengthLabel,
      commodity: cleanCargoNote(row.commodity, row.notes, row.details && !/sign up|sign in/i.test(row.details) ? row.details : ""),
      pickupDate: pickup,
      loadedMiles: miles,
      loadedMilesBasis: miles ? "posted by 123Loadboard" : "",
      postedRate: null,
      rateNote: "Rate hidden (sign-up required)",
      broker: "Hidden (sign-up required)",
      brokerEmail: extractEmail(row.notes, row.details, row.commodity),
    });
  }
  status.ok = okPages > 0;
  status.kind = status.ok ? "live" : "sample";
  status.loads = loads.length;
  status.note = status.ok
    ? `Live public preview from ${okPages} page(s). Rates and broker contacts require sign-up.`
    : "Live 123Loadboard preview pages were unreachable.";
  return { loads, status };
}

function enrich(
  raw: RawLoad[],
  truck: { lat: number; lon: number } | null,
  equipment: string,
  targetRpm: number,
  maxDeadhead: number,
  includeDeadhead = true,
): LoadRecord[] {
  const uniq: RawLoad[] = [];
  const seen = new Set<string>();
  for (const load of raw) {
    const key = [
      load.source,
      load.originCity.toUpperCase(),
      load.originState,
      load.destCity.toUpperCase(),
      load.destState,
      load.pickupDate,
      load.equipment,
      load.postedRate,
      load.weightLbs,
      load.loadedMiles,
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    uniq.push(load);
  }
  return uniq
    .map((rawLoad) => {
      const origin = geocode(rawLoad.originCity, rawLoad.originState);
      const dest = geocode(rawLoad.destCity, rawLoad.destState);
      const deadhead = roadMi(truck, origin);
      let loadedMiles = rawLoad.loadedMiles;
      let basis = rawLoad.loadedMilesBasis;
      if (!loadedMiles) {
        const est = roadMi(origin, dest);
        loadedMiles = est != null ? Math.round(est) : null;
        basis = est != null ? "estimated (straight-line x 1.20)" : "unknown";
      }
      const classified = classifyEquipment(rawLoad.equipment);
      const group = equipGroup(rawLoad.equipment);
      const selectedClasses = parseEquipmentSelection(equipment);
      const match = selectedClasses.length === EQUIPMENT_CLASSES.length
        ? 1
        : classified.equipmentClasses.some((code) => selectedClasses.includes(code))
          ? 1
          : equipMatch(group, equipment);
      const deadheadMiles = deadhead != null ? Math.round(deadhead) : null;
      const postedRate = rawLoad.postedRate;
      const loadedRpm = postedRate && loadedMiles ? Math.round((postedRate / loadedMiles) * 100) / 100 : null;
      const tripMiles = loadedMiles
        ? loadedMiles + (includeDeadhead ? deadheadMiles ?? 0 : 0)
        : null;
      const allInRpm =
        postedRate && tripMiles
          ? Math.round((postedRate / tripMiles) * 100) / 100
          : null;
      const load: LoadRecord = {
        ...rawLoad,
        loadSize: String(rawLoad.loadSize ?? "").trim(),
        lengthFt: rawLoad.lengthFt ?? null,
        lengthLabel: rawLoad.lengthLabel ?? "",
        commodity: rawLoad.commodity ?? "",
        equipmentGroup: group,
        equipmentCode: classified.equipmentCode,
        equipmentClass: classified.equipmentClass,
        equipmentClasses: classified.equipmentClasses,
        equipmentSubtype: classified.equipmentSubtype,
        equipmentMatch: match,
        deadheadMiles,
        loadedMiles,
        loadedMilesBasis: basis,
        loadedRpm,
        allInRpm,
        qualityScore: 0,
        scoreBasis: "",
        scoreBreakdown: {},
        counterOffer: null,
        meetsTargetRpm: false,
        withinMaxDeadhead: false,
      };
      return scoreLoad(load, targetRpm, maxDeadhead);
    })
    .sort((a, b) => b.qualityScore - a.qualityScore || (b.allInRpm ?? 0) - (a.allInRpm ?? 0));
}

async function readCache(owner: string): Promise<ScoutResult | null> {
  if (!owner) return null;
  const rows = await sql<{ payload: ScoutResult }>("select payload from scout_cache_owner where owner = $1", [owner]);
  return rows[0]?.payload ?? null;
}

async function writeCache(owner: string, result: ScoutResult) {
  if (!owner) return;
  await sql(
    `insert into scout_cache_owner (owner, origin, equipment, fetched_at, payload)
     values ($1, $2, $3, $4, $5::jsonb)
     on conflict (owner) do update set origin = excluded.origin, equipment = excluded.equipment,
       fetched_at = excluded.fetched_at, payload = excluded.payload`,
    [owner, result.origin, result.equipment, result.fetchedAt, JSON.stringify(result)],
  );
}

export function applyScoutFallback(
  liveLoads: RawLoad[],
  statuses: SourceStatus[],
  cached: ScoutResult | null,
): { loads: RawLoad[]; statuses: SourceStatus[] } {
  const nextStatuses = statuses.map((status) => ({ ...status }));
  const loads = [...liveLoads];
  for (const status of nextStatuses) {
    if (status.ok) continue;
    if (status.id === "dat" || status.id === "truckertools" || status.id === "trucksmarter") {
      status.loads = 0;
      status.withRate = 0;
      continue;
    }
    const cachedLoads = (cached?.loads ?? []).filter(
      (load) => load.source.startsWith(status.board.split(" ")[0]) || load.source === status.board || sourceMatch(load.source, status.id),
    );
    if (cachedLoads.length) {
      for (const load of cachedLoads) loads.push({ ...load, sourceKind: "cached" });
      status.kind = "cached";
      status.loads = cachedLoads.length;
      status.withRate = cachedLoads.filter((l) => l.postedRate).length;
      status.fetchedAt = cached?.fetchedAt ?? status.fetchedAt;
      status.note = `${status.note} Showing last cached live snapshot from ${cached?.fetchedAt ?? "earlier run"}.`;
    } else {
      const sample = SAMPLE_LOADS.filter((load) => sourceMatch(load.source, status.id));
      for (const load of sample) loads.push({ ...load, sourceKind: "sample" });
      status.kind = "sample";
      status.loads = sample.length;
      status.withRate = sample.filter((l) => l.postedRate).length;
      status.note = `${status.note} Showing labeled sample lanes only because the live board was unreachable and no cache exists.`;
    }
  }
  return { loads, statuses: nextStatuses };
}

function sourceMatch(source: string, id: string): boolean {
  if (id === "trulos") return source === "Trulos";
  if (id === "tql") return source.startsWith("TQL");
  if (id === "l123") return source === "123Loadboard";
  if (id === "dat") return source === "DAT One";
  if (id === "truckertools") return source === "Trucker Tools";
  if (id === "trucksmarter") return source === "TruckSmarter";
  return false;
}

async function fetchTruckerTools(preferExtension = false, owner = ""): Promise<{ loads: RawLoad[]; status: SourceStatus }> {
  if (preferExtension) {
    const loads = owner ? await extensionTruckerToolsLoads(owner) : [];
    return {
      loads,
      status: {
        id: "truckertools",
        board: "Trucker Tools",
        url: "https://bookaload.truckertools.com/loads",
        kind: "live",
        ok: true,
        loads: loads.length,
        withRate: loads.filter((load) => load.postedRate).length,
        fetchedAt: new Date().toISOString(),
        note: loads.length
          ? "Live Trucker Tools loads from the HaulDesk Companion Chrome extension."
          : "HaulDesk Companion is connected. Trucker Tools is queried from the signed-in board tab when you click Scout Live Loads.",
        badge: "LIVE",
      },
    };
  }
  const session = truckerToolsSessionPublic();
  const failed = session.phase === "failed" || session.phase === "blocked" || session.phase === "expired" || / error: /i.test(session.note);
  const loads = !failed && (session.connected || session.phase === "syncing") ? truckerToolsSessionLoads() : [];
  if (failed) {
    return {
      loads: [],
      status: {
        id: "truckertools",
        board: "Trucker Tools",
        url: "https://bookaload.truckertools.com/loads",
        kind: "live",
        ok: false,
        loads: 0,
        withRate: 0,
        fetchedAt: session.updatedAt,
        note: session.note,
        badge: session.phase === "expired" ? "SESSION EXPIRED" : session.phase === "failed" || session.phase === "blocked" ? "AUTH FAILED" : "LIVE",
      },
    };
  }
  const status: SourceStatus = {
    id: "truckertools",
    board: "Trucker Tools",
    url: "https://bookaload.truckertools.com/loads",
    kind: session.connected ? "live" : "sample",
    ok: session.connected && !failed,
    loads: loads.length,
    withRate: loads.filter((load) => load.postedRate).length,
    fetchedAt: session.updatedAt,
    note: session.note,
    badge: session.connected && !failed ? "LIVE" : session.phase === "expired" ? "SESSION EXPIRED" : session.phase === "failed" || session.phase === "blocked" ? "AUTH FAILED" : "NOT CONNECTED",
  };
  if (!session.connected && session.phase === "idle") {
    status.kind = "sample";
    status.note = "Trucker Tools is not connected. Sign in from Load Boards.";
  }
  return { loads, status };
}

async function fetchTruckSmarter(preferExtension = false, owner = ""): Promise<{ loads: RawLoad[]; status: SourceStatus }> {
  if (preferExtension) {
    const loads = owner ? await extensionTruckSmarterLoads(owner) : [];
    return {
      loads,
      status: {
        id: "trucksmarter",
        board: "TruckSmarter",
        url: "https://app.trucksmarter.com/loadboard",
        kind: "live",
        ok: true,
        loads: loads.length,
        withRate: loads.filter((load) => load.postedRate).length,
        fetchedAt: new Date().toISOString(),
        note: loads.length
          ? "Live TruckSmarter loads from the HaulDesk Companion Chrome extension."
          : "HaulDesk Companion is connected. TruckSmarter is queried from the signed-in board tab when you click Scout Live Loads.",
        badge: "LIVE",
      },
    };
  }
  const session = truckSmarterSessionPublic();
  const loads = session.connected || session.phase === "syncing" ? truckSmarterSessionLoads() : [];
  const failed = session.phase === "failed" || session.phase === "blocked" || session.phase === "expired" || / error: /i.test(session.note);
  const status: SourceStatus = {
    id: "trucksmarter",
    board: "TruckSmarter",
    url: "https://app.trucksmarter.com/loadboard",
    kind: session.connected ? "live" : "sample",
    ok: session.connected && !failed,
    loads: failed ? 0 : loads.length,
    withRate: failed ? 0 : loads.filter((load) => load.postedRate).length,
    fetchedAt: session.updatedAt,
    note: session.note,
    badge: session.connected ? "LIVE" : session.phase === "expired" ? "SESSION EXPIRED" : session.phase === "failed" || session.phase === "blocked" ? "AUTH FAILED" : "NOT CONNECTED",
  };
  if (!session.connected && session.phase === "idle") {
    status.kind = "sample";
    status.note = "TruckSmarter is not connected. Sign in from Load Boards.";
  }
  return { loads: failed ? [] : loads, status };
}

async function fetchDat(city: string, state: string, equipment: string, pickupDate?: string, mode: EquipmentMode = "all", maxWeightLbs?: number | null, queryDat = false, cachedLoads: RawLoad[] = [], search: DatApiSearch = {}, preferExtension = false, owner = ""): Promise<{ loads: RawLoad[]; status: SourceStatus }> {
  const connector = await datConnectorStatus(false);
  const session = datSessionPublic();
  const datFailed = session.phase === "failed" || session.phase === "blocked" || session.phase === "expired" || / error: /i.test(session.note);
  const sessionLoads = preferExtension ? (owner ? await extensionDatLoads(owner) : []) : datFailed ? [] : datSessionLoads();
  const status: SourceStatus = {
    id: "dat",
    board: "DAT One",
    url: "https://one.dat.com/",
    kind: connector.configured || session.connected ? "live" : "sample",
    ok: false,
    loads: 0,
    withRate: 0,
    fetchedAt: connector.checkedAt,
    note: connector.note,
    badge: connector.badge,
  };
  const loads: RawLoad[] = [];
  if (preferExtension) {
    loads.push(...sessionLoads);
    status.ok = true;
    status.kind = "live";
    status.badge = "LIVE";
    status.note = sessionLoads.length
      ? "Live DAT One loads from the HaulDesk Companion Chrome extension."
      : "HaulDesk Companion is connected. DAT One is queried from the signed-in board tab when you click Scout Live Loads.";
  } else if (session.connected || session.phase === "syncing") {
    loads.push(...sessionLoads);
    status.ok = session.connected && !datFailed;
    status.kind = "live";
    status.badge = session.connected && !datFailed ? "LIVE" : status.badge;
    status.note = session.note;
    if (datFailed) {
      loads.length = 0;
      status.loads = 0;
      status.withRate = 0;
    }
  } else if (session.phase === "blocked" || session.phase === "failed") {
    status.badge = "AUTH FAILED";
    status.note = session.note;
  } else if (session.busy || session.phase === "needs_2fa") {
    status.note = session.note;
  }
  if (!connector.configured && !session.connected && !preferExtension) {
    if (session.phase === "idle") {
      status.note = "DAT One is not connected. Sign in from Load Boards, or add DAT API credentials in App Secrets.";
    }
    return { loads, status };
  }
  if (!connector.configured || !queryDat) {
    if (connector.configured && !queryDat) {
      const cachedDat = cachedLoads.filter((load) => load.source === "DAT One" && !loads.some((item) => item.id === load.id));
      for (const load of cachedDat) loads.push({ ...load, sourceKind: load.sourceKind === "live" ? "cached" : load.sourceKind });
      if (!session.connected && !preferExtension) {
        status.note = "DAT One API credentials are configured. Click Scout Live Loads to query DAT One.";
        status.badge = "LIVE";
        status.ok = cachedDat.length > 0 || session.connected;
        status.kind = cachedDat.length ? "cached" : status.kind;
      }
    }
    status.loads = loads.length;
    status.withRate = loads.filter((load) => load.postedRate).length;
    status.fetchedAt = new Date().toISOString();
    return { loads, status };
  }
  try {
    const apiLoads = await fetchDatLoads(city, state, equipment, pickupDate, mode, maxWeightLbs, search);
    loads.push(...apiLoads);
    status.ok = true;
    status.kind = "live";
    status.badge = "LIVE";
    status.loads = loads.length;
    status.withRate = loads.filter((load) => load.postedRate).length;
    status.fetchedAt = new Date().toISOString();
    status.note = preferExtension || session.connected
      ? `${status.note} DAT API results are merged with the signed-in dashboard loads.`
      : "Live DAT One Freight Search results, normalized into the shared HaulDesk load schema.";
    return { loads, status };
  } catch (error) {
    if (preferExtension || session.connected) {
      status.loads = loads.length;
      status.withRate = loads.filter((load) => load.postedRate).length;
      status.note = `${status.note} DAT API fetch failed: ${error instanceof Error ? error.message : "unknown error"}`;
      return { loads, status };
    }
    status.ok = false;
    status.kind = "cached";
    status.badge = "AUTH FAILED";
    status.note = `DAT One fetch failed: ${error instanceof Error ? error.message : "unknown error"}`;
    return { loads: [], status };
  }
}

export async function scoutLoads(options: {
  origin: string;
  equipment: string;
  equipmentMode?: string;
  maxWeightLbs?: string | number | null;
  classCaps?: string;
  targetRpm: number;
  maxDeadhead: number;
  pickupDate?: string;
  dateStart?: string;
  dateEnd?: string;
  destination?: string;
  destDeadhead?: number;
  loadType?: string;
  lengthFt?: string | number | null;
  includeDeadhead?: boolean;
  searchBackHours?: string | number;
  refresh?: boolean;
  queryDat?: boolean;
  preferExtension?: boolean;
  owner?: string;
  cacheDate?: string;
}): Promise<ScoutResult> {
  const parsed = parseOrigin(options.origin) ?? { city: "Chicago", state: "IL" };
  if (!isStateCode(parsed.state)) throw new Error("Origin state must be a US state code");
  const origin = `${parsed.city}, ${parsed.state}`;
  const dateStart = parseIsoDate(options.dateStart) || parseIsoDate(options.pickupDate);
  const dateEnd = parseIsoDate(options.dateEnd) || dateStart;
  const pickupDate = dateStart;
  const destination = String(options.destination ?? "").trim().slice(0, 60);
  const destDeadhead = parsePositiveNumber(options.destDeadhead ?? options.maxDeadhead, 999) ?? options.maxDeadhead;
  const loadType: LoadTypeFilter = parseLoadType(options.loadType);
  const lengthFt = parsePositiveNumber(options.lengthFt ?? null, 99);
  const includeDeadhead = options.includeDeadhead !== false;
  const searchBackHours = parseSearchBackHours(options.searchBackHours);
  const destTarget = destination ? parseDestination(destination) : null;
  const selectedEquipment = parseEquipmentSelection(options.equipment);
  const equipmentMode = parseEquipmentMode(options.equipmentMode);
  const equipmentKey = serializeEquipmentSelection(selectedEquipment);
  const weightCap: WeightCap = normalizeWeightCap({
    overallLbs: parseMaxWeightLbs(options.maxWeightLbs ?? null),
    byClass: parseClassCaps(options.classCaps),
  }, selectedEquipment);
  const classCapsKey = serializeClassCaps(weightCap.byClass);
  const datSession = datSessionPublic();
  const truckerTools = truckerToolsSessionPublic();
  const truckSmarter = truckSmarterSessionPublic();
  const preferExtension = Boolean(options.preferExtension);
  const owner = String(options.owner || "");
  const cacheDate = parseCacheDate(options.cacheDate);
  const queryKey = scoutQueryKey({
    origin: String(options.origin ?? ""),
    maxDeadhead: options.maxDeadhead,
    destination,
    destDeadhead,
    equipment: equipmentKey,
    equipmentMode,
    loadType,
    lengthFt,
    weightLbs: weightCap.overallLbs,
    dateStart,
    dateEnd,
  }, cacheDate);
  const extensionStamp = preferExtension && owner ? await extensionStoreStamp(owner) : "";
  const key = `v14|${cacheDate}|${queryKey}|${owner}|${origin}|${destination}|${equipmentKey}|${equipmentMode}|${weightCap.overallLbs ?? ""}|${classCapsKey}|${options.targetRpm}|${options.maxDeadhead}|${destDeadhead}|${loadType}|${lengthFt ?? ""}|${includeDeadhead ? 1 : 0}|${searchBackHours}|${dateStart}|${dateEnd}|${datSession.phase}|${datSession.loadCount}|${datSession.updatedAt}|${truckerTools.phase}|${truckerTools.loadCount}|${truckerTools.updatedAt}|${truckSmarter.phase}|${truckSmarter.loadCount}|${truckSmarter.updatedAt}|${preferExtension ? 1 : 0}|${extensionStamp}`;
  const now = Date.now();
  memory.scoutMemos ??= new Map();
  memory.scoutInflights ??= new Map();
  memory.scoutGenerations ??= new Map();
  const memo = owner ? memory.scoutMemos.get(owner) : undefined;
  if (!options.refresh && memo && memo.key === key && now - memo.at < 90_000) {
    return memo.result;
  }
  const inflight = owner ? memory.scoutInflights.get(owner) : undefined;
  if (inflight && !options.refresh) return inflight;

  const generation = (memory.scoutGenerations.get(owner) ?? 0) + 1;
  memory.scoutGenerations.set(owner, generation);
  const run = (async () => {
    const cached = await readScoutQueryCache(owner, queryKey, cacheDate).catch(() => null);
    if (
      !options.refresh &&
      cached &&
      cached.equipmentSchema === 4 &&
      cached.summary?.duplicatesMerged != null &&
      Array.isArray(cached.topPicks) &&
      cached.cargoSchema === 1 &&
      cached.pickupSchema === 2
    ) {
      if (owner) memory.scoutMemos?.set(owner, { key, at: Date.now(), result: cached });
      return cached;
    }

    const truck = geocode(parsed.city, parsed.state);
    const [trulos, tql, l123, dat] = await Promise.all([
      fetchTrulos(parsed.state),
      fetchTql(parsed.city, parsed.state, pickupDate),
      fetch123(parsed.city, parsed.state),
      fetchDat(
        parsed.city,
        parsed.state,
        equipmentKey,
        pickupDate,
        equipmentMode,
        weightCap.overallLbs,
        Boolean(options.queryDat),
        (cached?.loads ?? []).filter((load) => load.source === "DAT One" || load.seenOn?.includes("DAT One") || load.alsoOn?.includes("DAT One")),
        {
          destinationCity: destTarget?.city,
          destinationState: destTarget?.state,
          dateStart,
          dateEnd,
          originDeadhead: options.maxDeadhead,
          destDeadhead,
          loadType,
          lengthFt,
          maxWeightLbs: weightCap.overallLbs,
          searchBackHours,
        },
        preferExtension,
        owner,
      ),
    ]);
    const truckerToolsResult = await fetchTruckerTools(preferExtension, owner);
    const truckSmarterResult = await fetchTruckSmarter(preferExtension, owner);
    const liveLoads = [...trulos.loads, ...tql.loads, ...l123.loads, ...dat.loads, ...truckerToolsResult.loads, ...truckSmarterResult.loads];
    const fallback = applyScoutFallback(liveLoads, [trulos.status, tql.status, l123.status, dat.status, truckerToolsResult.status, truckSmarterResult.status], cached);
    const coverageStatus: SourceStatus = {
      id: "equip-sample",
      board: "Sample equipment coverage",
      url: "",
      kind: "sample",
      ok: true,
      loads: EQUIPMENT_COVERAGE_LOADS.length,
      withRate: EQUIPMENT_COVERAGE_LOADS.filter((load) => load.postedRate).length,
      fetchedAt: new Date().toISOString(),
      note: "Labeled sample lanes for DAT equipment classes and weight caps. These are not live postings.",
    };
    const enriched = enrich(
      [...fallback.loads, ...EQUIPMENT_COVERAGE_LOADS],
      truck,
      equipmentKey,
      options.targetRpm,
      options.maxDeadhead,
      includeDeadhead,
    );
    const merged = mergeCrossPlatformLoads(enriched);
    const loads = merged.loads
      .map((load) => {
        const postedRate = load.postedRate;
        const loadedMiles = load.loadedMiles;
        const deadheadMiles = load.deadheadMiles;
        load.loadedRpm = postedRate && loadedMiles ? Math.round((postedRate / loadedMiles) * 100) / 100 : null;
        const tripMiles = loadedMiles
          ? loadedMiles + (includeDeadhead ? deadheadMiles ?? 0 : 0)
          : null;
        load.allInRpm =
          postedRate && tripMiles
            ? Math.round((postedRate / tripMiles) * 100) / 100
            : null;
        return scoreLoad(load, options.targetRpm, options.maxDeadhead);
      })
      .sort((a, b) => b.qualityScore - a.qualityScore || (b.allInRpm ?? 0) - (a.allInRpm ?? 0));
    const boardLoad = (load: { source?: string; seenOn?: string[]; alsoOn?: string[] }) => {
      const names = [load.source, ...(load.seenOn ?? []), ...(load.alsoOn ?? [])];
      return names.some((name) => name === "Trucker Tools" || name === "DAT One" || name === "TruckSmarter");
    };
    const filtered = applyScoutSearchFilters(loads, {
      dateStart,
      dateEnd,
      maxDeadhead: options.maxDeadhead,
      loadType,
      lengthFt,
      searchBackHours,
      reference: new Date(),
    }).filter((load) => loadPassesEquipmentFilter(load, selectedEquipment, equipmentMode, weightCap));
    const dated = destination
      ? applyDestinationPreference(filtered, truck, destination, destDeadhead).loads.filter((load) => {
          if (!boardLoad(load)) return true;
          const destMiles = load.destDeadheadMiles ?? load.destMatch?.milesFromTarget ?? null;
          if (destDeadhead && destMiles != null && destMiles > destDeadhead + 50) return false;
          if (destDeadhead && destMiles == null && !load.destMatch) return false;
          return true;
        })
      : filtered;
    const sources = [...fallback.statuses, coverageStatus].map((status) => {
      const matched = dated.filter((load) => {
        const names = [load.source, ...(load.seenOn ?? []), ...(load.alsoOn ?? [])];
        return status.id === "equip-sample" ? load.source === "Sample equipment coverage" : names.some((name) => sourceMatch(name, status.id));
      });
      return {
        ...status,
        loads: matched.length,
        withRate: matched.filter((load) => load.postedRate).length,
      };
    });
    const datedSources = dateStart || dateEnd
      ? sources.map((status) => ({
          ...status,
          note: status.ok
            ? `${status.note} Date range kept ${status.loads} load${status.loads === 1 ? "" : "s"} from ${dateStart || "any"} to ${dateEnd || "any"}.`
            : status.note,
        }))
      : sources;
    const rated = dated.filter((l) => l.postedRate);
    const boardUnrated = dated.filter((l) => !l.postedRate && (l.source === "Trucker Tools" || l.source === "DAT One" || l.source === "TruckSmarter" || l.seenOn?.includes("Trucker Tools") || l.alsoOn?.includes("Trucker Tools") || l.seenOn?.includes("TruckSmarter") || l.alsoOn?.includes("TruckSmarter")));
    const ranked = [...rated, ...boardUnrated];
    const boardPicks = ranked.filter((load) => boardLoad(load));
    const otherPicks = ranked.filter((load) => !boardLoad(load));
    const topPicks = [...boardPicks, ...otherPicks].slice(0, 5);
    const result: ScoutResult = {
      fetchedAt: new Date().toISOString(),
      origin,
      equipment: equipmentKey,
      equipmentMode,
      maxWeightLbs: weightCap.overallLbs,
      classCaps: classCapsKey,
      targetRpm: options.targetRpm,
      maxDeadhead: options.maxDeadhead,
      pickupDate,
      dateStart,
      dateEnd,
      destination,
      destDeadhead,
      loadType,
      lengthFt,
      includeDeadhead,
      searchBackHours,
      cargoSchema: 1,
      pickupSchema: 2,
      equipmentSchema: 4,
      truck,
      sources: datedSources,
      loads: dated,
      topPicks,
      summary: {
        total: dated.length,
        withRate: rated.length,
        liveLoads: dated.filter((l) => l.sourceKind === "live").length,
        sampleLoads: dated.filter((l) => l.sourceKind === "sample").length,
        topAllInRpm: rated.reduce<number | null>((best, load) => {
          if (load.allInRpm == null) return best;
          return best == null ? load.allInRpm : Math.max(best, load.allInRpm);
        }, null),
        targetMatches: dated.filter((l) => l.equipmentMatch >= 0.9).length,
        duplicatesMerged: dateStart || dateEnd
          ? dated.filter((load) => (load.alsoOn?.length ?? 0) > 0).length
          : merged.duplicatesMerged,
      },
    };
    if (generation === memory.scoutGenerations?.get(owner)) {
      await writeCache(owner, result).catch(() => undefined);
      await writeScoutQueryCache(owner, queryKey, cacheDate, result).catch(() => undefined);
      if (owner) memory.scoutMemos?.set(owner, { key, at: Date.now(), result });
    }
    return result;
  })();

  const pending = run.finally(() => {
    if (memory.scoutInflights?.get(owner) === pending) memory.scoutInflights.delete(owner);
  });
  if (owner) memory.scoutInflights.set(owner, pending);
  return pending;
}

export async function latestScout(owner: string): Promise<ScoutResult | null> {
  const memo = owner ? memory.scoutMemos?.get(owner) : undefined;
  if (memo) return memo.result;
  return readCache(owner);
}

export async function sameDayScoutQuery(owner: string, queryKey: string, cacheDate: string): Promise<ScoutResult | null> {
  return readScoutQueryCache(owner, queryKey, cacheDate);
}
