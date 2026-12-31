import type { Page } from "playwright";
import { extractEmail } from "@/lib/pick-email";
import { money, num, titleCase } from "@/lib/score";
import { clearAndType, pressEscape, waitForQuiet } from "@/lib/playwright-engine/interact";
import { failClosedLoads, isRealCityState, parseCityState, validBoardLoad } from "@/lib/playwright-engine/parse";
import { calendarLabel, displayedDatesMatch } from "@/lib/playwright-engine/dates";
import { parsePlaceQuery, placeTextMatches, waitForMatchingOption } from "@/lib/playwright-engine/place";
import { formatUsDate, type LoadTypeFilter } from "@/lib/search-filters";

export type TruckerToolsLoad = {
  id: string;
  source: "Trucker Tools";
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
  contact?: string;
};

export type TruckerToolsSearchParams = {
  origin: string;
  destination: string;
  equipmentLabels: string[];
  equipmentAll: boolean;
  maxWeightLbs: number | null;
  dateStart: string;
  dateEnd: string;
  maxDeadhead: number;
  destDeadhead: number;
  loadType: LoadTypeFilter;
  lengthFt: number | null;
};

async function setPlaceMode(page: Page, which: "origin" | "destination") {
  const index = which === "origin" ? 0 : 1;
  const select = page.locator(".MuiSelect-select").nth(index);
  if (!(await select.count())) return false;
  const current = (await select.innerText().catch(() => "")).trim();
  if (/^address$/i.test(current)) return true;
  await select.click({ timeout: 8000 });
  await waitForQuiet(page, 300);
  const option = page.locator('[role="option"], .MuiMenuItem-root').filter({ hasText: /^Address$/ }).first();
  if (!(await option.count())) return false;
  await option.click({ timeout: 8000 });
  await waitForQuiet(page, 300);
  return true;
}

async function fillPlace(page: Page, which: "origin" | "destination", value: string) {
  if (!value) return which === "destination";
  const query = parsePlaceQuery(value);
  if (!query.city) return false;
  if (!(await setPlaceMode(page, which))) return false;
  const inputs = page.locator('input[type="text"]:visible');
  const count = await inputs.count();
  if (count < (which === "origin" ? 1 : 2)) return false;
  const input = which === "origin" ? inputs.first() : inputs.nth(1);
  await clearAndType(input, query.typed);
  await waitForQuiet(page, 900);
  const option = await waitForMatchingOption(
    page,
    page.locator('[role="option"], .MuiAutocomplete-option'),
    query.city,
    query.state,
  );
  if (!option) return false;
  await option.click({ timeout: 8000 });
  await waitForQuiet(page, 300);
  await pressEscape(page);
  const shown = `${await input.inputValue().catch(() => "")} ${await input.locator("xpath=..").innerText().catch(() => "")}`;
  return placeTextMatches(shown, query.city, query.state);
}

async function calendarMonthYear(page: Page) {
  const heading = page.locator('[role="grid"][aria-label], .MuiPickersCalendarHeader-label, [class*="CalendarHeader"]').first();
  const aria = (await heading.getAttribute("aria-label").catch(() => "")) || "";
  const text = `${aria} ${await heading.innerText().catch(() => "")}`.replace(/\s+/g, " ").trim();
  const match = text.match(/(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})/i);
  if (!match) return null;
  return { month: match[1], year: Number(match[2]), label: `${match[1]} ${match[2]}` };
}

async function clickTtDay(page: Page, iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  const wantedMonth = new Date(year, month - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const fullLabel = calendarLabel(iso);
  for (let step = 0; step < 14; step += 1) {
    const current = await calendarMonthYear(page);
    if (current && current.label.toLowerCase() !== wantedMonth.toLowerCase()) {
      const currentIndex = new Date(`${current.month} 1, ${current.year}`).getTime();
      const targetIndex = new Date(year, month - 1, 1).getTime();
      const nav = page.locator(`button[aria-label="${targetIndex > currentIndex ? "Next month" : "Previous month"}"]`).first();
      if (!(await nav.count()) || !(await nav.isVisible().catch(() => false))) return false;
      await nav.click({ timeout: 4000 });
      await waitForQuiet(page, 200);
      continue;
    }
    if (!current) return false;
    const labeled = page.locator(`button[aria-label="${fullLabel}"], button[aria-label*="${fullLabel}"]`).first();
    if (await labeled.count() && await labeled.isVisible().catch(() => false)) {
      await labeled.click({ timeout: 4000 });
      await waitForQuiet(page, 200);
      return true;
    }
    const dayButton = page.locator("button.MuiPickersDay-root, [role='gridcell'] button").filter({ hasText: new RegExp(`^${day}$`) });
    const count = await dayButton.count();
    for (let index = 0; index < count; index += 1) {
      const button = dayButton.nth(index);
      if (!(await button.isVisible().catch(() => false))) continue;
      if (await button.isDisabled().catch(() => false)) continue;
      const className = (await button.getAttribute("class").catch(() => "")) || "";
      if (/dayOutsideMonth|outside/i.test(className)) continue;
      await button.click({ timeout: 4000 });
      await waitForQuiet(page, 200);
      return true;
    }
    return false;
  }
  return false;
}

async function setDateRange(page: Page, start: string, end: string) {
  if (!start && !end) return true;
  const startIso = start || end;
  const endIso = end || start;
  const input = page.locator('input[placeholder*="MM/DD/YYYY"], input[aria-label*="date" i], input[aria-label*="pickup" i]').first();
  if (!(await input.count())) return false;
  const current = await input.inputValue().catch(() => "");
  if (displayedDatesMatch(current, startIso, endIso)) return true;
  const startText = formatUsDate(startIso);
  const endText = formatUsDate(endIso);
  const readonly = await input.getAttribute("readonly");
  if (readonly == null) {
    await clearAndType(input, startIso === endIso ? startText : `${startText} - ${endText}`);
    const typed = await input.inputValue().catch(() => "");
    if (displayedDatesMatch(typed, startIso, endIso)) return true;
  }
  await input.click({ timeout: 8000 });
  await waitForQuiet(page, 400);
  if (!(await clickTtDay(page, startIso))) return false;
  if (endIso !== startIso && !(await clickTtDay(page, endIso))) return false;
  const ok = page.getByRole("button", { name: /^ok$/i }).first();
  if (await ok.count()) await ok.click({ timeout: 4000 }).catch(() => undefined);
  const shown = await input.inputValue().catch(() => "");
  return displayedDatesMatch(shown, startIso, endIso);
}

async function setLabeledNumber(page: Page, label: string, value: string) {
  const field = page.getByLabel(new RegExp(label, "i")).first();
  if (await field.count()) {
    await clearAndType(field, value);
    return true;
  }
  const wrap = page.locator("label, div").filter({ hasText: new RegExp(label, "i") }).locator("input").first();
  if (!(await wrap.count())) return false;
  await clearAndType(wrap, value);
  return true;
}

async function chooseEquipment(page: Page, label: string) {
  const input = page.locator("input").filter({ has: page.locator("xpath=..") }).first();
  const equipment = page.getByLabel(/equipment/i).first();
  const target = (await equipment.count()) ? equipment : page.locator("input").nth(2);
  if (!(await target.count()) && !(await input.count())) return false;
  const field = (await equipment.count()) ? equipment : target;
  await field.click({ timeout: 8000 });
  await clearAndType(field, label);
  await waitForQuiet(page, 500);
  const option = page.locator('[role="option"], .MuiAutocomplete-option').filter({ hasText: new RegExp(label, "i") }).first();
  if (!(await option.count())) return false;
  await option.click({ timeout: 8000 });
  return true;
}

export async function applyTruckerToolsFilters(page: Page, params: TruckerToolsSearchParams, beforeSearch?: () => void | Promise<void>) {
  if (!(await fillPlace(page, "origin", params.origin))) {
    return { ok: false, reason: "Origin could not be set on Trucker Tools after switching to Address and clearing the field to the requested city and state." };
  }
  if (params.destination && !(await fillPlace(page, "destination", params.destination))) {
    return { ok: false, reason: "Destination could not be set on Trucker Tools after switching to Address and clearing the field to the requested city and state." };
  }
  if (!params.destination) {
    const destInputs = page.locator('input[type="text"]:visible');
    if ((await destInputs.count()) >= 2) await clearAndType(destInputs.nth(1), "");
  }
  const advanced = page.getByRole("button", { name: /show advanced search|advanced search/i });
  if (await advanced.count()) {
    await advanced.first().click({ timeout: 8000 }).catch(() => undefined);
    await waitForQuiet(page, 400);
  }
  if (params.origin && !(await setLabeledNumber(page, "origin search radius", String(params.maxDeadhead)))) {
    return { ok: false, reason: "Origin search radius (DH-O) could not be set on Trucker Tools." };
  }
  if (params.destination && !(await setLabeledNumber(page, "destination search radius", String(params.destDeadhead)))) {
    return { ok: false, reason: "Destination search radius (DH-D) could not be set on Trucker Tools." };
  }
  if (!params.equipmentAll && params.equipmentLabels.length) {
    for (const label of params.equipmentLabels) {
      if (!(await chooseEquipment(page, label))) {
        return { ok: false, reason: `Equipment ${label} could not be selected on Trucker Tools.` };
      }
    }
  }
  if (params.maxWeightLbs && !(await setLabeledNumber(page, "max weight", String(params.maxWeightLbs)))) {
    return { ok: false, reason: "Max weight could not be set on Trucker Tools." };
  }
  if (params.lengthFt && !(await setLabeledNumber(page, "max length", String(params.lengthFt)))) {
    return { ok: false, reason: "Max length could not be set on Trucker Tools." };
  }
  if ((params.dateStart || params.dateEnd) && !(await setDateRange(page, params.dateStart, params.dateEnd))) {
    return { ok: false, reason: "Pickup date range could not be set on Trucker Tools." };
  }
  const search = page.getByRole("button", { name: /^search$/i });
  if (!(await search.count())) return { ok: false, reason: "Trucker Tools Search button was not found." };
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

function stopPlace(stop: unknown) {
  const row = asRecord(stop);
  return {
    city: titleCase(textField(row, ["city"])),
    state: textField(row, ["state"]).toUpperCase().slice(0, 2),
    when: textField(row, ["scheduledAt", "scheduledAtLatest"]),
  };
}

export function normalizeTruckerToolsLoad(raw: unknown): TruckerToolsLoad | null {
  const row = asRecord(raw);
  const stops = Array.isArray(row.stops) ? row.stops : [];
  const origin = stopPlace(stops[0]);
  const dest = stopPlace(stops[stops.length - 1]);
  const originCity = origin.city || parseCityState(textField(row, ["origin"])).city;
  const originState = origin.state || parseCityState(textField(row, ["origin"])).state;
  const destCity = dest.city || parseCityState(textField(row, ["destination"])).city;
  const destState = dest.state || parseCityState(textField(row, ["destination"])).state;
  if (!isRealCityState(originCity, originState) || !isRealCityState(destCity, destState)) return null;
  const broker = asRecord(row.broker);
  const id = textField(row, ["loadId", "id", "loadNumber"]) || `${originCity}-${destCity}`;
  const pickup = (origin.when || textField(row, ["pickupTimeUTC", "pickupDate"])).slice(0, 10);
  const rate = money(row.bookItNowRate) ?? money(row.rate) ?? money(row.postedRate) ?? money(asRecord(row.fullLoadDetails).bookItNowRate);
  const weight = num(row.weight) ?? num(row.weightLbs) ?? num(asRecord(row.fullLoadDetails).weight);
  const miles = num(row.miles) ?? num(row.loadedMiles) ?? num(asRecord(row.fullLoadDetails).miles);
  const length = num(row.length) ?? num(row.lengthFt);
  const load: TruckerToolsLoad = {
    id: `tt-${id}`,
    source: "Trucker Tools",
    sourceId: id,
    sourceUrl: `https://bookaload.truckertools.com/loads?loadId=${encodeURIComponent(id)}`,
    sourceKind: "live",
    originCity,
    originState,
    destCity,
    destState,
    equipment: textField(row, ["truckType", "equipment", "equipmentType"]) || "Van",
    loadSize: textField(row, ["loadSize", "fullPartial"]),
    weightLbs: weight,
    lengthFt: length,
    lengthLabel: length ? `${length} ft` : "",
    commodity: textField(row, ["commodity", "comments"]),
    pickupDate: pickup,
    loadedMiles: miles,
    loadedMilesBasis: miles ? "posted by Trucker Tools" : "",
    postedRate: rate,
    rateNote: rate ? "Posted" : "No rate posted",
    broker: textField(broker, ["name"]) || textField(row, ["brokerName"]) || "Trucker Tools posting",
    brokerEmail: extractEmail(broker.email, row.brokerEmail, row.email),
    brokerPhone: textField(broker, ["phone", "phoneNumber"]) || textField(row, ["brokerPhone", "phone"]),
    brokerMc: textField(broker, ["mc", "mcNumber"]) || textField(row, ["brokerMc", "mcNumber"]),
    brokerDot: textField(broker, ["dot", "usdot", "dotNumber"]) || textField(row, ["brokerDot", "usdot"]),
    contact: textField(broker, ["contact", "contactName"]) || textField(row, ["contact"]),
  };
  return validBoardLoad(load) ? load : null;
}

export function loadsFromTruckerToolsBodies(bodies: string[]) {
  const loads: TruckerToolsLoad[] = [];
  const seen = new Set<string>();
  for (const body of bodies) {
    let payload: unknown = null;
    try {
      payload = JSON.parse(body);
    } catch {
      continue;
    }
    const root = asRecord(payload);
    const rows = Array.isArray(root.data) ? root.data : Array.isArray(payload) ? payload : [];
    for (const row of rows) {
      const load = normalizeTruckerToolsLoad(row);
      if (!load || seen.has(load.id)) continue;
      seen.add(load.id);
      loads.push(load);
    }
  }
  return loads.slice(0, 80);
}

export async function loadsFromTruckerToolsPage(page: Page) {
  const rows = await page.locator("table tbody tr, [class*='load'] [class*='row']").all();
  const loads: TruckerToolsLoad[] = [];
  const seen = new Set<string>();
  for (const row of rows.slice(0, 80)) {
    const text = (await row.innerText().catch(() => "")).replace(/\s+/g, " ");
    const matches = [...text.matchAll(/([A-Za-z .'-]+),\s*([A-Z]{2})/g)];
    if (matches.length < 2) continue;
    const rateMatch = text.match(/\$\s*([0-9,]+(?:\.\d{2})?)/);
    const load = normalizeTruckerToolsLoad({
      origin: `${matches[0][1]}, ${matches[0][2]}`,
      destination: `${matches[1][1]}, ${matches[1][2]}`,
      postedRate: rateMatch?.[1],
      brokerName: "Trucker Tools posting",
    });
    if (!load || seen.has(load.id)) continue;
    seen.add(load.id);
    loads.push(load);
  }
  return loads;
}

export function closedTruckerToolsLoads(applied: boolean, loads: TruckerToolsLoad[]) {
  return failClosedLoads(applied, loads);
}
