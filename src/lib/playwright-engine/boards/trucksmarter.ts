import type { Page } from "playwright";
import { extractEmail } from "@/lib/pick-email";
import { clearAndType, clearFirst, pressEscape, waitForQuiet } from "@/lib/playwright-engine/interact";
import { failClosedLoads, isRealCityState, parseCityState, parseMoney, parseNumber, titleCase, validBoardLoad } from "@/lib/playwright-engine/parse";

export const TRUCKSMARTER_TRAILERS: Record<string, string> = {
  V: "(V) Dry Van",
  R: "(R) Reefer",
  F: "(F) Flatbed",
  O: "(PO) Power Only",
  D: "(SD) Step Deck",
  N: "(N) Conestoga",
  C: "(C) Container",
  SB: "(SB) Box Truck",
  SV: "(CV) Cargo Van",
  K: "(RGN) Gooseneck",
};

export type TruckSmarterLoad = {
  id: string;
  source: "TruckSmarter";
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
};

export type TruckSmarterSearchParams = {
  origin: string;
  destination: string;
  equipmentLabels: string[];
  equipmentCodes: string[];
  maxWeightLbs: number | null;
  dateStart: string;
  dateEnd: string;
  maxDeadhead: number;
  destDeadhead: number;
  lengthFt: number | null;
};

async function clearLocation(page: Page, which: "pickup" | "delivery") {
  const label = which === "pickup" ? "label.LoadBoardSearchForm_pickup__iipjF" : "label.LoadBoardSearchForm_delivery__l9S6z";
  const name = which === "pickup" ? "pickupLocations" : "deliveryLocations";
  const root = page.locator(label);
  const remove = root.locator('button[aria-label^="Remove"], button.LoadBoardMultiLocationCombobox_InternalUseOnly_removeTagButton__qSEvP');
  while (await remove.count()) {
    await remove.first().click({ timeout: 4000 }).catch(() => undefined);
    await waitForQuiet(page, 150);
  }
  const input = page.locator(`input[name="${name}"][role="combobox"]`);
  await input.click({ timeout: 8000 });
  await input.press("Control+A");
  await input.press("Backspace");
  const leftover = (await root.innerText().catch(() => "")).replace(/\s+/g, " ");
  if (/, [A-Z]{2}/.test(leftover) && !/Pickup|Delivery/.test(leftover.replace(/Pickup \*|Delivery/g, ""))) {
    await input.press("Backspace");
  }
  await input.fill("");
}

async function selectLocation(page: Page, which: "pickup" | "delivery", value: string) {
  if (!value) return which === "delivery";
  await clearLocation(page, which);
  const name = which === "pickup" ? "pickupLocations" : "deliveryLocations";
  const input = page.locator(`input[name="${name}"][role="combobox"]`);
  await clearAndType(input, value);
  await waitForQuiet(page, 700);
  const controls = await input.getAttribute("aria-controls");
  const safeControls = (controls || "").replace(/"/g, "");
  const list = safeControls ? page.locator(`[id="${safeControls}"]`) : page.locator('[role="listbox"]');
  const option = list.locator('div[role="option"].dallas-option-item_root__lD5Ka, [role="option"]').filter({ hasText: new RegExp(value.split(",")[0].trim(), "i") }).first();
  if (!(await option.count())) return false;
  await option.click({ timeout: 8000 });
  await waitForQuiet(page, 300);
  if ((await input.getAttribute("aria-expanded")) === "true") {
    await pressEscape(page);
    await waitForQuiet(page, 200);
  }
  const closed = (await input.getAttribute("aria-expanded")) !== "true";
  const shown = `${await page.locator(which === "pickup" ? "label.LoadBoardSearchForm_pickup__iipjF" : "label.LoadBoardSearchForm_delivery__l9S6z").innerText()} ${await input.inputValue()}`;
  const city = value.split(",")[0].trim();
  return closed && new RegExp(city, "i").test(shown);
}

async function selectTrailer(page: Page, labels: string[]) {
  const button = page.locator('button[role="combobox"][data-name="trailerTypes"]');
  if (!(await button.count())) return false;
  await button.click({ timeout: 8000 });
  await waitForQuiet(page, 300);
  for (const label of labels) {
    const option = page.locator('[role="option"], div.dallas-option-item_root__lD5Ka').filter({ hasText: label }).first();
    if (!(await option.count())) return false;
    await option.click({ timeout: 8000 });
    await waitForQuiet(page, 200);
  }
  await pressEscape(page);
  const text = (await button.innerText()).trim();
  return labels.some((label) => text.includes(label) || text.includes(label.replace(/^\([^)]+\)\s*/, "")));
}

async function setChipValue(page: Page, chip: string, value: string) {
  const chipButton = page.locator(".LoadBoardSearchForm_chips__BE7Wu .DallasFormChip_root__CoWht").filter({ hasText: new RegExp(chip, "i") }).first();
  if (!(await chipButton.count())) return false;
  await chipButton.click({ timeout: 8000 });
  await waitForQuiet(page, 300);
  const input = page.locator('input[type="number"], input[inputmode="numeric"], input[type="text"]').last();
  if (await input.count()) {
    await clearFirst(input);
    await input.fill(value);
    await input.press("Enter");
  }
  await pressEscape(page);
  return true;
}

async function setDateRange(page: Page, start: string, end: string) {
  if (!start && !end) return true;
  const clear = page.locator('button[aria-label="Clear value"]');
  if (await clear.count()) await clear.first().click({ timeout: 4000 }).catch(() => undefined);
  const input = page.locator('input[name="dateRange"]');
  if (!(await input.count())) return false;
  await input.click({ timeout: 8000 });
  await waitForQuiet(page, 300);
  return true;
}

export async function applyTruckSmarterFilters(page: Page, params: TruckSmarterSearchParams) {
  const originOk = await selectLocation(page, "pickup", params.origin);
  if (!originOk) return { ok: false, reason: "Pickup could not be set from a cleared TruckSmarter field." };
  if (params.destination) {
    const destOk = await selectLocation(page, "delivery", params.destination);
    if (!destOk) return { ok: false, reason: "Delivery could not be set from a cleared TruckSmarter field." };
  }
  const trailerLabels = params.equipmentCodes.map((code) => TRUCKSMARTER_TRAILERS[code]).filter(Boolean);
  if (trailerLabels.length) {
    const trailerOk = await selectTrailer(page, trailerLabels);
    if (!trailerOk) return { ok: false, reason: "Trailer type could not be selected on TruckSmarter." };
  }
  await setDateRange(page, params.dateStart, params.dateEnd);
  if (params.maxDeadhead) await setChipValue(page, "Radius", String(params.maxDeadhead));
  if (params.maxWeightLbs) await setChipValue(page, "Weight", String(params.maxWeightLbs));
  if (params.lengthFt) await setChipValue(page, "Trailer length", String(params.lengthFt));
  const submit = page.locator('.LoadBoardSearchForm_submitButtonContainer__uV_4M button[type="submit"]');
  if (!(await submit.count())) return { ok: false, reason: "TruckSmarter Search button was not found." };
  await submit.click({ timeout: 8000 });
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

export function normalizeTruckSmarterLoad(raw: unknown): TruckSmarterLoad | null {
  const row = asRecord(raw);
  const origin = parseCityState(textField(row, ["origin", "pickup", "originCityState"])) ;
  const dest = parseCityState(textField(row, ["destination", "drop", "destCityState"]));
  const originCity = origin.city || titleCase(textField(row, ["originCity", "pickupCity"]));
  const originState = origin.state || textField(row, ["originState", "pickupState"]).toUpperCase().slice(0, 2);
  const destCity = dest.city || titleCase(textField(row, ["destCity", "destinationCity", "deliveryCity"]));
  const destState = dest.state || textField(row, ["destState", "destinationState", "deliveryState"]).toUpperCase().slice(0, 2);
  if (!isRealCityState(originCity, originState) || !isRealCityState(destCity, destState)) return null;
  const postedRate = parseMoney(row.postedRate ?? row.rate ?? row.price ?? row.totalRate);
  const miles = parseNumber(row.loadedMiles ?? row.miles ?? row.distance);
  const id = textField(row, ["id", "loadId", "sourceId"]) || `${originCity}-${destCity}-${postedRate ?? "na"}`;
  const load: TruckSmarterLoad = {
    id: `ts-${id}`,
    source: "TruckSmarter",
    sourceId: id,
    sourceUrl: "https://app.trucksmarter.com/loadboard",
    sourceKind: "live",
    originCity,
    originState,
    destCity,
    destState,
    equipment: textField(row, ["equipment", "trailerType", "equipmentType"]) || "Van",
    loadSize: textField(row, ["loadSize", "fullPartial"]),
    weightLbs: parseNumber(row.weightLbs ?? row.weight),
    lengthFt: parseNumber(row.lengthFt ?? row.length),
    lengthLabel: textField(row, ["lengthLabel"]),
    commodity: textField(row, ["commodity", "comments"]),
    pickupDate: textField(row, ["pickupDate", "pickup"]).slice(0, 10),
    loadedMiles: miles,
    loadedMilesBasis: miles ? "posted by TruckSmarter" : "",
    postedRate,
    rateNote: postedRate ? "Posted" : "No rate posted",
    broker: textField(row, ["broker", "company", "brokerName"]) || "TruckSmarter posting",
    brokerEmail: extractEmail(row.brokerEmail, row.email),
    brokerPhone: textField(row, ["brokerPhone", "phone"]),
    brokerMc: textField(row, ["brokerMc", "mc"]),
    brokerDot: textField(row, ["brokerDot", "dot"]),
  };
  return validBoardLoad(load) ? load : null;
}

export function loadsFromTruckSmarterBodies(bodies: string[]) {
  const loads: TruckSmarterLoad[] = [];
  const seen = new Set<string>();
  const walk = (value: unknown, depth = 0) => {
    if (depth > 6 || value == null) return;
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 200)) walk(item, depth + 1);
      return;
    }
    if (typeof value !== "object") return;
    const load = normalizeTruckSmarterLoad(value);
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
      // ignore non-JSON bodies
    }
  }
  return loads.slice(0, 80);
}

export async function loadsFromTruckSmarterPage(page: Page) {
  const rows = await page.locator("table tbody tr, [class*='LoadBoard'] [class*='row']").all();
  const loads: TruckSmarterLoad[] = [];
  const seen = new Set<string>();
  for (const row of rows.slice(0, 80)) {
    const text = (await row.innerText().catch(() => "")).replace(/\s+/g, " ").trim();
    const matches = [...text.matchAll(/([A-Za-z .'-]+),\s*([A-Z]{2})/g)];
    if (matches.length < 2) continue;
    const originCity = titleCase(matches[0][1]);
    const originState = matches[0][2];
    const destCity = titleCase(matches[1][1]);
    const destState = matches[1][2];
    if (!isRealCityState(originCity, originState) || !isRealCityState(destCity, destState)) continue;
    const rateMatch = text.match(/\$\s*([0-9,]+(?:\.\d{2})?)/);
    const rpmMatch = text.match(/\$\s*([0-9]+(?:\.\d{1,2})?)\s*\/\s*mi/i);
    const milesMatch = text.match(/([0-9,]+)\s*mi\b/i);
    const postedRate = parseMoney(rateMatch?.[1] ?? null);
    const miles = parseNumber(milesMatch?.[1] ?? null);
    const load = normalizeTruckSmarterLoad({
      originCity,
      originState,
      destCity,
      destState,
      postedRate: postedRate && postedRate >= 50 ? postedRate : rpmMatch && miles ? Math.round(Number(rpmMatch[1]) * miles) : postedRate,
      loadedMiles: miles,
      broker: "TruckSmarter posting",
    });
    if (!load || seen.has(load.id)) continue;
    seen.add(load.id);
    loads.push(load);
  }
  return loads;
}

export function closedTruckSmarterLoads(applied: boolean, loads: TruckSmarterLoad[]) {
  return failClosedLoads(applied, loads.filter((load) => validBoardLoad(load)));
}
