import type { Page } from "playwright";
import { normalizeDatMatch, type DatRawLoad } from "@/lib/dat";
import { extractEmail } from "@/lib/pick-email";
import { formatUsDate } from "@/lib/pickup";
import { money, num, titleCase } from "@/lib/score";
import { parseAgeMinutes, type LoadTypeFilter } from "@/lib/search-filters";
import { clearAndType, pressEscape, waitForQuiet } from "@/lib/playwright-engine/interact";
import { failClosedLoads, isRealCityState, parseCityState, validBoardLoad } from "@/lib/playwright-engine/parse";
import { displayedDatesMatch } from "@/lib/playwright-engine/dates";
import { parsePlaceQuery, placeTextMatches, waitForMatchingOption } from "@/lib/playwright-engine/place";

export type DatSearchParams = {
  origin: string;
  destination: string;
  equipment: string;
  equipmentMode: string;
  equipmentLabels: string[];
  maxWeightLbs: number | null;
  pickupDate: string;
  dateStart: string;
  dateEnd: string;
  maxDeadhead: number;
  destDeadhead: number;
  loadType: LoadTypeFilter;
  lengthFt: number | null;
  includeDeadhead: boolean;
  searchBackHours: number;
  minRatePerMile: number;
};

async function fieldByLabel(page: Page, pattern: RegExp) {
  const labeled = page.getByLabel(pattern).first();
  if (await labeled.count()) return labeled;
  return page.locator("input, textarea, [role=combobox]").filter({ hasText: pattern }).first();
}

async function fillNamed(page: Page, pattern: RegExp, value: string, place = false) {
  if (!value) return true;
  const field = await fieldByLabel(page, pattern);
  if (!(await field.count())) return false;
  const query = parsePlaceQuery(value);
  await clearAndType(field, place && query.typed ? query.typed : value);
  await waitForQuiet(page, 400);
  const options = page.locator('[role="option"]');
  if (await options.count()) {
    if (place) {
      const option = await waitForMatchingOption(page, options, query.city, query.state, 1500);
      if (!option) return false;
      await option.click({ timeout: 5000 });
      await pressEscape(page);
    } else {
      const option = options.filter({ hasText: new RegExp(value.split(",")[0].trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }).first();
      if (await option.count()) await option.click({ timeout: 5000 }).catch(() => undefined);
    }
  } else if (place && query.state) {
    const shown = `${await field.inputValue().catch(() => "")} ${await field.locator("xpath=..").innerText().catch(() => "")}`;
    return placeTextMatches(shown, query.city, query.state);
  }
  if (!place) return true;
  const shown = `${await field.inputValue().catch(() => "")} ${await field.locator("xpath=..").innerText().catch(() => "")}`;
  return placeTextMatches(shown, query.city, query.state);
}

function loadTypeLabel(loadType: LoadTypeFilter) {
  if (loadType === "full") return "Full";
  if (loadType === "partial") return "Partial";
  return "Full & Partial";
}

export async function applyDatOneFilters(page: Page, params: DatSearchParams, beforeSearch?: () => void | Promise<void>) {
  if (!(await fillNamed(page, /^origin$/i, params.origin, true))) {
    return { ok: false, reason: "Origin could not be set on DAT One to the requested city and state." };
  }
  if (!(await fillNamed(page, /dh-?o|origin deadhead|origin radius/i, String(params.maxDeadhead)))) {
    return { ok: false, reason: "DH-O could not be set on DAT One." };
  }
  if (params.destination && !(await fillNamed(page, /^destination$|^dest$/i, params.destination, true))) {
    return { ok: false, reason: "Destination could not be set on DAT One to the requested city and state." };
  }
  if (!params.destination) {
    const dest = await fieldByLabel(page, /^destination$|^dest$/i);
    if (await dest.count()) await clearAndType(dest, "");
  }
  if (!(await fillNamed(page, /dh-?d|destination deadhead|dest(?:ination)? radius/i, String(params.destDeadhead)))) {
    return { ok: false, reason: "DH-D could not be set on DAT One." };
  }
  const equipmentValue = params.equipmentLabels.join(", ") || params.equipment;
  if (!(await fillNamed(page, /equipment/i, equipmentValue))) {
    return { ok: false, reason: "Equipment Type could not be set on DAT One." };
  }
  if (!(await fillNamed(page, /load type|full\s*&\s*partial/i, loadTypeLabel(params.loadType)))) {
    return { ok: false, reason: "Load Type could not be set on DAT One." };
  }
  if (params.lengthFt && !(await fillNamed(page, /length/i, String(params.lengthFt)))) {
    return { ok: false, reason: "Length could not be set on DAT One." };
  }
  if (params.maxWeightLbs && !(await fillNamed(page, /weight/i, String(params.maxWeightLbs)))) {
    return { ok: false, reason: "Weight could not be set on DAT One." };
  }
  if (params.dateStart || params.dateEnd) {
    const startIso = params.dateStart || params.dateEnd;
    const endIso = params.dateEnd || params.dateStart;
    const range = startIso === endIso
      ? formatUsDate(startIso)
      : `${formatUsDate(startIso)} - ${formatUsDate(endIso)}`;
    const field = await fieldByLabel(page, /date range|pickup date|available/i);
    if (!(await field.count())) {
      return { ok: false, reason: "Date Range could not be set on DAT One." };
    }
    const current = await field.inputValue().catch(() => "");
    if (!displayedDatesMatch(current, startIso, endIso)) {
      const readonly = await field.getAttribute("readonly");
      if (readonly != null) {
        return { ok: false, reason: "Date Range did not keep the requested start and end dates on DAT One." };
      }
      if (!(await fillNamed(page, /date range|pickup date|available/i, range))) {
        return { ok: false, reason: "Date Range could not be set on DAT One." };
      }
    }
    const shown = await field.inputValue().catch(() => "");
    if (!displayedDatesMatch(shown, startIso, endIso)) {
      return { ok: false, reason: "Date Range did not keep the requested start and end dates on DAT One." };
    }
  }
  const search = page.getByRole("button", { name: /^search$/i });
  if (!(await search.count())) return { ok: false, reason: "DAT One SEARCH button was not found." };
  if (beforeSearch) await beforeSearch();
  await search.first().click({ timeout: 8000 });
  return { ok: true, reason: "" };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function textField(row: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }
  return "";
}

function placeFrom(row: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.includes(",")) return parseCityState(value);
    const nested = asRecord(value);
    const city = textField(nested, ["city", "originCity", "destinationCity", "name"]);
    const state = textField(nested, ["state", "stateProv", "stateProvince", "originState", "destinationState"]).toUpperCase();
    if (city) return { city: titleCase(city), state: state.slice(0, 2) };
  }
  return { city: "", state: "" };
}

export function normalizeDatBoardLoad(raw: unknown): DatRawLoad | null {
  const fromApi = normalizeDatMatch(raw);
  const row = asRecord(raw);
  const origin = placeFrom(row, ["origin", "pickup", "originCity", "lane"]);
  const dest = placeFrom(row, ["destination", "drop", "dest", "destinationCity"]);
  const originCity = origin.city || textField(row, ["originCity"]);
  const destCity = dest.city || textField(row, ["destCity", "destinationCity"]);
  if ((!originCity || !destCity) && !fromApi) return null;
  const base = fromApi ?? {
    id: "",
    source: "DAT One" as const,
    sourceId: "",
    sourceUrl: "https://one.dat.com/",
    sourceKind: "live" as const,
    originCity: titleCase(originCity),
    originState: origin.state || textField(row, ["originState"]).toUpperCase(),
    destCity: titleCase(destCity),
    destState: dest.state || textField(row, ["destState", "destinationState"]).toUpperCase(),
    equipment: textField(row, ["equipment", "equipmentType", "equipmentCode"]) || "V",
    loadSize: textField(row, ["loadSize", "fullPartial"]),
    weightLbs: num(row.weightLbs) ?? num(row.weight) ?? num(row.weightPounds),
    lengthFt: num(row.lengthFt) ?? num(row.lengthFeet) ?? num(row.length),
    lengthLabel: "",
    commodity: textField(row, ["commodity", "comments"]),
    pickupDate: textField(row, ["pickupDate", "pickup", "availability"]),
    loadedMiles: num(row.loadedMiles) ?? num(row.miles) ?? num(row.tripMiles),
    loadedMilesBasis: "",
    postedRate: money(row.postedRate) ?? money(row.rate) ?? money(row.rateUsd),
    rateNote: "",
    broker: textField(row, ["broker", "companyName", "company"]) || "DAT One posting",
  };
  if (!isRealCityState(base.originCity, base.originState) || !isRealCityState(base.destCity, base.destState)) return null;
  const id = base.sourceId || textField(row, ["id", "matchId", "postingId", "loadId"]) || `${base.originCity}-${base.destCity}-${base.postedRate ?? "na"}`;
  const poster = asRecord(row.posterInfo ?? row.poster ?? row.contact);
  const load: DatRawLoad = {
    ...base,
    id: `dat-${id}`,
    sourceId: id,
    sourceUrl: "https://one.dat.com/search-loads",
    loadedMilesBasis: base.loadedMiles ? "posted by DAT One" : "",
    rateNote: base.postedRate ? "Posted" : "No rate posted",
    brokerEmail: base.brokerEmail || extractEmail(poster.email, poster.contactEmail, row.email, row.brokerEmail),
    brokerPhone: textField(row, ["brokerPhone", "phone", "contactPhone"]) || textField(poster, ["phone", "phoneNumber"]),
    brokerMc: textField(row, ["brokerMc", "mc", "mcNumber", "docket"]) || textField(poster, ["mcNumber", "mc"]),
    brokerDot: textField(row, ["brokerDot", "dot", "usdot", "dotNumber"]) || textField(poster, ["dotNumber", "usdot"]),
    destDeadheadMiles: num(row.destDeadheadMiles) ?? num(row.destinationDeadhead) ?? num(row.dhd),
    ageLabel: textField(row, ["age", "ageLabel", "postedAge"]),
    ageMinutes: num(row.ageMinutes) ?? parseAgeMinutes(textField(row, ["age", "ageLabel", "postedAge"])),
    capacity: textField(row, ["capacity", "capacityType"]),
    contact: textField(row, ["contact", "contactName"]) || textField(poster, ["name", "contactName"]),
    csDtp: textField(row, ["csDtp", "csdtp", "creditScore", "daysToPay"]),
  };
  return validBoardLoad(load) ? load : null;
}

export function loadsFromDatBodies(bodies: string[]) {
  const loads: DatRawLoad[] = [];
  const seen = new Set<string>();
  const walk = (value: unknown, depth = 0) => {
    if (depth > 6 || value == null) return;
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 200)) walk(item, depth + 1);
      return;
    }
    if (typeof value !== "object") return;
    const load = normalizeDatBoardLoad(value);
    if (load && !seen.has(load.id)) {
      seen.add(load.id);
      loads.push(load);
    }
    for (const nested of Object.values(value as Record<string, unknown>)) walk(nested, depth + 1);
  };
  for (const body of bodies) {
    try {
      walk(JSON.parse(body));
    } catch {
      // ignore non-JSON
    }
  }
  return loads.slice(0, 150);
}

export async function loadsFromDatTable(page: Page) {
  const table = page.locator("table").filter({ hasText: /origin/i }).first();
  if (!(await table.count())) return [] as DatRawLoad[];
  const headers = (await table.locator("thead th, tr th").allInnerTexts()).map((item) => item.trim()).filter(Boolean);
  const rows = await table.locator("tbody tr").all();
  const loads: DatRawLoad[] = [];
  const seen = new Set<string>();
  for (const row of rows.slice(0, 150)) {
    const cells = (await row.locator("td").allInnerTexts()).map((item) => item.replace(/\s+/g, " ").trim());
    const record: Record<string, string> = {};
    headers.forEach((header, index) => {
      record[header] = cells[index] || "";
    });
    const origin = parseCityState(record.Origin || record.Pickup || cells[0] || "");
    const dest = parseCityState(record.Destination || record.Dest || cells[1] || "");
    const rateText = record.Rate || cells.find((cell) => /^\$/.test(cell)) || "";
    const load = normalizeDatBoardLoad({
      originCity: origin.city,
      originState: origin.state,
      destCity: dest.city,
      destState: dest.state,
      postedRate: rateText,
      loadedMiles: record.Trip || record.Miles,
      equipment: record.EQ || record.Equipment,
      broker: record.Company,
      pickupDate: record["Pick Up"] || record.Pickup,
    });
    if (!load || seen.has(load.id)) continue;
    seen.add(load.id);
    loads.push(load);
  }
  return loads;
}

export function closedDatLoads(applied: boolean, loads: DatRawLoad[]) {
  return failClosedLoads(applied, loads);
}
