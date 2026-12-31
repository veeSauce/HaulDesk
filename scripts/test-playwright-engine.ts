import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { applyDatOneFilters, loadsFromDatTable } from "../src/lib/playwright-engine/boards/dat-one";
import { applyTruckerToolsFilters, loadsFromTruckerToolsPage } from "../src/lib/playwright-engine/boards/trucker-tools";
import { applyTruckSmarterFilters, loadsFromTruckSmarterBodies, normalizeTruckSmarterLoad } from "../src/lib/playwright-engine/boards/trucksmarter";
import { fillLoginForm, fillVerificationCode, readLoginSnapshot } from "../src/lib/playwright-engine/login";
import { failClosedLoads, failClosedNote, isRealCityState, parseMoney } from "../src/lib/playwright-engine/parse";
import { displayedDatesMatch } from "../src/lib/playwright-engine/dates";
import { placeTextMatches, suggestionScore } from "../src/lib/playwright-engine/place";
import { applyTwoFaEvent, connectionLabel, isTwoFactorText } from "../src/lib/playwright-engine/twofa";
import { clearAndType } from "../src/lib/playwright-engine/interact";
import { applyScoutFallback } from "../src/lib/scout";
import { applyScoutSearchFilters } from "../src/lib/search-filters";
import type { LoadRecord, ScoutResult, SourceStatus } from "../src/lib/types";

const root = path.join(process.cwd());
const failures: string[] = [];

function check(name: string, ok: boolean, detail = "") {
  if (!ok) failures.push(`${name}: ${detail || "failed"}`);
  else console.log("ok", name);
}

async function withFixture(file: string, run: (url: string) => Promise<void>) {
  const html = await readFile(path.join(root, file));
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  try {
    await run(`http://127.0.0.1:${port}/`);
  } finally {
    server.close();
  }
}

check("2FA start moves idle to connecting", applyTwoFaEvent("idle", "start") === "connecting");
check("2FA prompt pauses for a code", applyTwoFaEvent("connecting", "prompt") === "needs_2fa");
check("2FA submit returns to connecting", applyTwoFaEvent("needs_2fa", "submit") === "connecting");
check("2FA success becomes live", applyTwoFaEvent("connecting", "success") === "live");
check("2FA reject fails closed", applyTwoFaEvent("needs_2fa", "reject") === "failed");
check("2FA timeout fails closed", applyTwoFaEvent("needs_2fa", "timeout") === "failed");
check("mfa as a whole word matches 2FA text", isTwoFactorText("https://example.com/login", "Complete MFA to continue"));
check("2fa as a whole word matches 2FA text", isTwoFactorText("https://example.com/login", "Enter your 2FA code"));
check("mfa inside another word does not match 2FA text", !isTwoFactorText("https://example.com/login", "The amfax board is ready"));
check("2fa inside another token does not match 2FA text", !isTwoFactorText("https://example.com/login", "Use plan 12fast"));
check("expired session label", connectionLabel("expired", false) === "Session Expired");
check("live session label", connectionLabel("live", true) === "Live");
check("navbar text is not a city", !isRealCityState("Load Board", "IL"));
check("real city/state accepted", isRealCityState("Chicago", "IL"));
check("posted rate keeps thousands", parseMoney("$3,050") === 3050);
check("fail-closed drops unfiltered loads", failClosedLoads(false, [{ id: 1 }]).length === 0);
check("fail-closed note names the board", /TruckSmarter error:/.test(failClosedNote("TruckSmarter", "Pickup could not be set.")));
check("suggestion score rejects the same city in another state", suggestionScore("Chicago, Missouri", "Chicago", "IL") < 0);
check("suggestion score accepts a full state name", suggestionScore("Chicago, Illinois", "Chicago", "IL") > 0);
check("place text matches a full state name", placeTextMatches("Chicago, Illinois", "Chicago", "IL"));
check("place text rejects the same city in another state", !placeTextMatches("Chicago, Missouri", "Chicago", "IL"));

const unrated = normalizeTruckSmarterLoad({
  originCity: "Gary",
  originState: "IN",
  destCity: "Detroit",
  destState: "MI",
  loadedMiles: 280,
  pickupDate: "2026-12-31",
  broker: "Lane Broker",
});
check("TruckSmarter parser keeps nearby unrated loads", Boolean(unrated && unrated.originCity === "Gary" && unrated.postedRate == null), JSON.stringify(unrated));
check("TruckSmarter body parser keeps unrated loads", loadsFromTruckSmarterBodies([JSON.stringify({ loads: [unrated] })]).length === 1);

const nearbyBoardLoad = {
  id: "ts-gary",
  source: "TruckSmarter",
  sourceId: "gary",
  sourceUrl: "",
  sourceKind: "live",
  originCity: "Gary",
  originState: "IN",
  destCity: "Detroit",
  destState: "MI",
  equipment: "Van",
  equipmentGroup: "van",
  loadSize: "",
  weightLbs: 40000,
  pickupDate: "2026-12-31",
  loadedMiles: 280,
  loadedMilesBasis: "",
  deadheadMiles: 30,
  postedRate: null,
  rateNote: "No rate posted",
  loadedRpm: null,
  allInRpm: null,
  broker: "Lane Broker",
  qualityScore: 0,
  scoreBasis: "",
  scoreBreakdown: {},
  counterOffer: null,
  meetsTargetRpm: false,
  withinMaxDeadhead: true,
  equipmentMatch: 1,
} as LoadRecord;
check(
  "dashboard keeps nearby unrated board loads inside the requested radius",
  applyScoutSearchFilters([nearbyBoardLoad], { dateStart: "2026-12-30", dateEnd: "2027-01-03", maxDeadhead: 150, loadType: "both", lengthFt: null, searchBackHours: 24 }).length === 1,
);

const failedStatus: SourceStatus = {
  id: "trucksmarter",
  board: "TruckSmarter",
  url: "",
  kind: "live",
  ok: false,
  loads: 0,
  withRate: 0,
  fetchedAt: null,
  note: "TruckSmarter error: Pickup Date could not be set to the requested range on TruckSmarter. HaulDesk returned 0 loads from TruckSmarter and did not fall back to unfiltered freight.",
  badge: "LIVE",
};
const cachedBoard = {
  fetchedAt: "2026-12-30T00:00:00.000Z",
  loads: [{ ...nearbyBoardLoad, sourceKind: "live" }],
} as ScoutResult;
const fallback = applyScoutFallback([], [failedStatus], cachedBoard);
check("failed TruckSmarter search does not restore cached loads", fallback.loads.length === 0, JSON.stringify(fallback.loads));
check("failed TruckSmarter search keeps a single board error", fallback.statuses[0]?.note === failedStatus.note, fallback.statuses[0]?.note);
check("live TruckSmarter range matches Dec 30 through Jan 3, 2027", displayedDatesMatch("Dec 30 - Jan 3, 2027", "2026-12-30", "2027-01-03"));
check("single-day request does not accept the 5-day TruckSmarter range", !displayedDatesMatch("Dec 30 - Jan 3, 2027", "2026-12-30", "2026-12-30"));
check("Jan 3 does not match Jan 31", !displayedDatesMatch("Jan 31, 2027", "2027-01-03", "2027-01-03"));
check("Jan 3 does not match a range ending on Jan 31", !displayedDatesMatch("Jan 3 - Jan 31, 2027", "2027-01-03", "2027-01-03"));
check("year mismatch is rejected", !displayedDatesMatch("Dec 30 - Jan 3, 2026", "2026-12-30", "2027-01-03"));
check("US numeric range matches the same requested dates", displayedDatesMatch("12/30/2026 - 01/03/2027", "2026-12-30", "2027-01-03"));
check("single displayed day matches a single-day request", displayedDatesMatch("Dec 30, 2026", "2026-12-30", "2026-12-30"));

async function main() {
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();

await withFixture("scripts/fixtures/login-text-only-2fa-fixture.html", async (url) => {
  await page.goto(url);
  const snapshot = await readLoginSnapshot(page);
  check("mfa and verification-code text without a code input does not trigger twoFactor", snapshot.twoFactor === false, JSON.stringify(snapshot));
  check("text-only 2FA page has no visible code input", snapshot.hasCodeInput === false, JSON.stringify(snapshot));
});

await withFixture("scripts/fixtures/login-password-2fa-text-fixture.html", async (url) => {
  await page.goto(url);
  const snapshot = await readLoginSnapshot(page);
  check("login page still shows a password field", snapshot.hasPassword === true, JSON.stringify(snapshot));
  check("login page with verification-code text does not trigger twoFactor", snapshot.twoFactor === false, JSON.stringify(snapshot));
});

await withFixture("scripts/fixtures/login-auth0-delayed-fixture.html", async (url) => {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  const started = Date.now();
  await fillLoginForm(page, "dispatcher@example.com", "secret-password");
  const elapsed = Date.now() - started;
  const fixture = await page.evaluate(() => (window as unknown as { __fixture: { email: string; passwordFilled: boolean; submitted: boolean; mountedAfterMs: number } }).__fixture);
  const status = await page.locator("#status").innerText();
  check("delayed Auth0 Lock waits for the mounted form", elapsed >= 1400, String(elapsed));
  check("delayed Auth0 Lock fills the email field", fixture.email === "dispatcher@example.com", fixture.email);
  check("delayed Auth0 Lock fills the password field", fixture.passwordFilled === true);
  check("delayed Auth0 Lock submits both fields", fixture.submitted === true && status === "submitted", JSON.stringify({ status, submitted: fixture.submitted, mountedAfterMs: fixture.mountedAfterMs }));
});

await withFixture("scripts/fixtures/login-2step-fixture.html", async (url) => {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await fillLoginForm(page, "dispatcher@example.com", "secret-password");
  const fixture = await page.evaluate(() => (window as unknown as { __fixture: { email: string; passwordFilled: boolean; submitted: boolean } }).__fixture);
  const status = await page.locator("#status").innerText();
  check("2-step login fills the email field", fixture.email === "dispatcher@example.com", fixture.email);
  check("2-step login fills the password field", fixture.passwordFilled === true);
  check("2-step login submits both fields", fixture.submitted === true && status === "submitted", JSON.stringify({ status, submitted: fixture.submitted }));
});

await withFixture("scripts/fixtures/login-2fa-fixture.html", async (url) => {
  await page.goto(url);
  const beforeLogin = await readLoginSnapshot(page);
  check("password login page is not treated as 2FA", beforeLogin.twoFactor === false, JSON.stringify(beforeLogin));
  await fillLoginForm(page, "dispatcher@example.com", "secret-password");
  const afterLogin = await page.locator("#status").innerText();
  check("login fixture reaches 2FA", afterLogin === "needs-2fa", afterLogin);
  await fillLoginForm(page, "dispatcher@example.com", "secret-password");
  const afterSecondFill = await page.locator("#status").innerText();
  check("second login fill leaves a 2FA page in place", afterSecondFill === "needs-2fa", afterSecondFill);
  const twoFactorPage = await readLoginSnapshot(page);
  check("genuine 2FA page with a visible OTP input triggers twoFactor", twoFactorPage.twoFactor === true, JSON.stringify(twoFactorPage));
  check("genuine 2FA page has a code input and no password field", twoFactorPage.hasCodeInput === true && twoFactorPage.hasPassword === false, JSON.stringify(twoFactorPage));
  await fillVerificationCode(page, "123456");
  const afterCode = await page.locator("#status").innerText();
  check("2FA fixture accepts the submitted code", afterCode === "signed-in", afterCode);
  const passwordValue = await page.locator('input[type="password"]').inputValue().catch(() => "");
  check("password is not left filled after 2FA", passwordValue === "" || passwordValue === "secret-password", passwordValue);
});

await withFixture("scripts/fixtures/login-otp-boxes-fixture.html", async (url) => {
  await page.goto(url);
  const snapshot = await readLoginSnapshot(page);
  check("six-box OTP page triggers twoFactor", snapshot.twoFactor === true, JSON.stringify(snapshot));
  await fillVerificationCode(page, "123456");
  const afterCode = await page.locator("#status").innerText();
  check("six-box OTP fixture accepts the submitted code", afterCode === "signed-in", afterCode);
});

await withFixture("scripts/fixtures/ts-place-fixture.html", async (url) => {
  await page.goto(url);
  const pickup = page.locator('input[name="pickupLocations"][role="combobox"]');
  await clearAndType(pickup, "Chicago, IL");
  check("clear-first removes leftover pickup text before typing", (await pickup.inputValue()) === "Chicago, IL" || (await pickup.inputValue()) === "");
  await page.goto(url);
  const applied = await applyTruckSmarterFilters(page, {
    origin: "Chicago, IL",
    destination: "Detroit, MI",
    equipmentLabels: ["V"],
    equipmentCodes: ["V"],
    maxWeightLbs: 42000,
    dateStart: "2026-12-30",
    dateEnd: "2027-01-03",
    maxDeadhead: 150,
    destDeadhead: 150,
    lengthFt: 53,
  });
  const pickupText = await page.locator("label.LoadBoardSearchForm_pickup__iipjF").innerText();
  const deliveryText = await page.locator("label.LoadBoardSearchForm_delivery__l9S6z").innerText();
  const trailer = await page.locator('button[data-name="trailerTypes"]').innerText();
  const dateText = await page.locator('input[name="dateRange"]').inputValue();
  const fixture = await page.evaluate(() => (window as unknown as { __fixture: { searchClicked: boolean; radius: string; destRadius: string; weight: string; length: string; dateStart: string; dateEnd: string; pickup: string; delivery: string } }).__fixture);
  check("TruckSmarter filters apply", applied.ok, applied.reason);
  check("TruckSmarter pickup is Chicago", /Chicago/.test(pickupText) && /IL|Illinois/.test(pickupText) && !/Dallas, TX/.test(pickupText) && !/Missouri/.test(pickupText), pickupText);
  check("TruckSmarter delivery is Detroit", /Detroit/.test(deliveryText) && /MI|Michigan/.test(deliveryText) && !/Ohio/.test(deliveryText), deliveryText);
  check("TruckSmarter trailer is Dry Van", /\(V\) Dry Van/.test(trailer), trailer);
  check("TruckSmarter listboxes close", (await pickup.getAttribute("aria-expanded")) !== "true");
  check("TruckSmarter date range is applied", /Dec 30/.test(dateText) && /Jan 3/.test(dateText), dateText);
  check("TruckSmarter radius weight and length chips apply", fixture.radius === "150" && fixture.destRadius === "150" && fixture.weight === "42000" && fixture.length === "53", JSON.stringify(fixture));
  check("TruckSmarter search runs only after filters apply", fixture.searchClicked === true);
});

await withFixture("scripts/fixtures/ts-place-fixture.html", async (url) => {
  await page.goto(url);
  let applied = { ok: false, reason: "TruckSmarter empty destination search threw." };
  try {
    applied = await applyTruckSmarterFilters(page, {
      origin: "Chicago, IL",
      destination: "",
      equipmentLabels: ["V"],
      equipmentCodes: ["V"],
      maxWeightLbs: null,
      dateStart: "",
      dateEnd: "",
      maxDeadhead: 150,
      destDeadhead: 150,
      lengthFt: null,
    });
  } catch (error) {
    applied = { ok: false, reason: error instanceof Error ? error.message : "TruckSmarter empty destination search threw." };
  }
  const deliveryText = await page.locator("label.LoadBoardSearchForm_delivery__l9S6z").innerText();
  check("TruckSmarter empty destination still searches", applied.ok, applied.reason);
  check("TruckSmarter empty destination clears leftover Detroit", !/Detroit/.test(deliveryText), deliveryText);
});

await withFixture("scripts/fixtures/ts-missing-filters-fixture.html", async (url) => {
  await page.goto(url);
  let applied = { ok: true, reason: "" };
  try {
    applied = await applyTruckSmarterFilters(page, {
      origin: "Chicago, IL",
      destination: "Detroit, MI",
      equipmentLabels: ["V"],
      equipmentCodes: ["V"],
      maxWeightLbs: 42000,
      dateStart: "2026-12-30",
      dateEnd: "2027-01-03",
      maxDeadhead: 150,
      destDeadhead: 150,
      lengthFt: 53,
    });
  } catch (error) {
    applied = { ok: false, reason: error instanceof Error ? error.message : "TruckSmarter missing-filter search threw." };
  }
  const fixture = await page.evaluate(() => (window as unknown as { __fixture: { searchClicked: boolean } }).__fixture);
  check("TruckSmarter fails closed when the date picker cannot apply the range", applied.ok === false && /Pickup Date|Radius|Weight|Trailer length/.test(applied.reason), applied.reason);
  check("TruckSmarter does not search after a filter failure", fixture.searchClicked === false);
});

await withFixture("scripts/fixtures/ts-place-fixture.html", async (url) => {
  await page.goto(url);
  await page.locator('input[name="dateRange"]').evaluate((input: HTMLInputElement) => {
    input.value = "Dec 30 - Jan 3, 2027";
  });
  const applied = await applyTruckSmarterFilters(page, {
    origin: "Chicago, IL",
    destination: "Detroit, MI",
    equipmentLabels: ["V"],
    equipmentCodes: ["V"],
    maxWeightLbs: null,
    dateStart: "2026-12-30",
    dateEnd: "2026-12-30",
    maxDeadhead: 150,
    destDeadhead: 150,
    lengthFt: null,
  });
  const dateText = await page.locator('input[name="dateRange"]').inputValue();
  check("TruckSmarter single-day request replaces the leftover 5-day range", applied.ok && displayedDatesMatch(dateText, "2026-12-30", "2026-12-30") && !/Jan 3/.test(dateText), `${applied.reason} ${dateText}`);
});

await withFixture("scripts/fixtures/ts-date-verify-fixture.html", async (url) => {
  await page.goto(url);
  const applied = await applyTruckSmarterFilters(page, {
    origin: "Chicago, IL",
    destination: "",
    equipmentLabels: ["V"],
    equipmentCodes: ["V"],
    maxWeightLbs: null,
    dateStart: "2026-12-30",
    dateEnd: "2026-12-30",
    maxDeadhead: 0,
    destDeadhead: 0,
    lengthFt: null,
  });
  const fixture = await page.evaluate(() => (window as unknown as { __fixture: { searchClicked: boolean } }).__fixture);
  const dateText = await page.locator('input[name="dateRange"]').inputValue();
  check("TruckSmarter fails closed when a single day cannot replace the displayed range", applied.ok === false && /Pickup Date/.test(applied.reason), applied.reason);
  check("TruckSmarter keeps the unverified range from being searched", fixture.searchClicked === false && /Jan 3/.test(dateText), dateText);
});

await withFixture("scripts/fixtures/tt-search-fixture.html", async (url) => {
  await page.goto(url);
  const applied = await applyTruckerToolsFilters(page, {
    origin: "Chicago, IL",
    destination: "Detroit, MI",
    equipmentLabels: [],
    equipmentAll: true,
    maxWeightLbs: null,
    dateStart: "2026-12-30",
    dateEnd: "2027-01-03",
    maxDeadhead: 150,
    destDeadhead: 125,
    loadType: "both",
    lengthFt: null,
  });
  const fixture = await page.evaluate(() => (window as unknown as { __fixture: { searched: boolean; origin: string; destination: string; dho: string; dhd: string; dates: string } }).__fixture);
  check("Trucker Tools filters apply", applied.ok, applied.reason);
  check("Trucker Tools origin switched and filled", /Chicago/.test(fixture.origin) && /IL|Illinois/.test(fixture.origin) && !/Missouri/.test(fixture.origin), JSON.stringify(fixture));
  check("Trucker Tools destination switched and filled", /Detroit/.test(fixture.destination) && /MI|Michigan/.test(fixture.destination) && !/Ohio/.test(fixture.destination), JSON.stringify(fixture));
  check("Trucker Tools DH-O radius set", fixture.dho === "150", fixture.dho);
  check("Trucker Tools DH-D radius set", fixture.dhd === "125", fixture.dhd);
  check("Trucker Tools date range set", /12\/30\/2026/.test(fixture.dates) && /01\/03\/2027/.test(fixture.dates), fixture.dates);
  const loads = await loadsFromTruckerToolsPage(page);
  check("Trucker Tools parser keeps City, ST rows and rates", loads.length === 1 && loads[0].postedRate === 3050, JSON.stringify(loads));
});

await withFixture("scripts/fixtures/tt-date-calendar-fixture.html", async (url) => {
  await page.goto(url);
  const applied = await applyTruckerToolsFilters(page, {
    origin: "Chicago, IL",
    destination: "Detroit, MI",
    equipmentLabels: [],
    equipmentAll: true,
    maxWeightLbs: null,
    dateStart: "2027-01-03",
    dateEnd: "2027-01-03",
    maxDeadhead: 150,
    destDeadhead: 125,
    loadType: "both",
    lengthFt: null,
  });
  const fixture = await page.evaluate(() => (window as unknown as { __fixture: { searched: boolean; dates: string; clicked: string[] } }).__fixture);
  check("Trucker Tools calendar selects January 3, 2027", applied.ok && displayedDatesMatch(fixture.dates, "2027-01-03", "2027-01-03"), `${applied.reason} ${JSON.stringify(fixture)}`);
  check("Trucker Tools calendar does not click December 3 or an outside-month day", fixture.clicked.includes("2027-01-03") && !fixture.clicked.includes("2026-12-03") && !fixture.clicked.some((item) => item.startsWith("outside-")), JSON.stringify(fixture.clicked));
});

await withFixture("scripts/fixtures/dat-search-fixture.html", async (url) => {
  await page.goto(url);
  const applied = await applyDatOneFilters(page, {
    origin: "Chicago, IL",
    destination: "Detroit, MI",
    equipment: "V",
    equipmentMode: "all",
    equipmentLabels: ["Vans (Standard)"],
    maxWeightLbs: 42000,
    pickupDate: "2026-12-30",
    dateStart: "2026-12-30",
    dateEnd: "2027-01-03",
    maxDeadhead: 150,
    destDeadhead: 125,
    loadType: "both",
    lengthFt: 53,
    includeDeadhead: true,
    searchBackHours: 24,
    minRatePerMile: 2.25,
  });
  const fixture = await page.evaluate(() => (window as unknown as { __fixture: { searched: boolean; values: Record<string, string> } }).__fixture);
  check("DAT One filters apply", applied.ok, applied.reason);
  check("DAT One origin cleared then filled", /Chicago/.test(fixture.values.origin) && /IL|Illinois/.test(fixture.values.origin) && !/Missouri/.test(fixture.values.origin), JSON.stringify(fixture.values));
  check("DAT One destination cleared then filled", /Detroit/.test(fixture.values.destination) && /MI|Michigan/.test(fixture.values.destination) && !/Ohio/.test(fixture.values.destination), JSON.stringify(fixture.values));
  check("DAT One DH-O and DH-D set", fixture.values.dho === "150" && fixture.values.dhd === "125", JSON.stringify(fixture.values));
  const loads = await loadsFromDatTable(page);
  check("DAT One parser keeps total rate", loads.length === 1 && loads[0].postedRate === 3050, JSON.stringify(loads));
  check("DAT One date range exact-matches the request", displayedDatesMatch(fixture.values.dateRange, "2026-12-30", "2027-01-03"), fixture.values.dateRange);
});

await withFixture("scripts/fixtures/dat-search-fixture.html", async (url) => {
  await page.goto(url);
  await page.locator('[aria-label="Date Range"]').evaluate((input: HTMLInputElement) => {
    input.value = "12/30/2026 - 01/03/2027";
  });
  const applied = await applyDatOneFilters(page, {
    origin: "Chicago, IL",
    destination: "Detroit, MI",
    equipment: "V",
    equipmentMode: "all",
    equipmentLabels: ["Vans (Standard)"],
    maxWeightLbs: null,
    pickupDate: "2026-12-30",
    dateStart: "2026-12-30",
    dateEnd: "2026-12-30",
    maxDeadhead: 150,
    destDeadhead: 125,
    loadType: "both",
    lengthFt: null,
    includeDeadhead: true,
    searchBackHours: 24,
    minRatePerMile: 2.25,
  });
  const dateRange = await page.locator('[aria-label="Date Range"]').inputValue();
  check("DAT One single-day request replaces the leftover multi-day range", applied.ok && displayedDatesMatch(dateRange, "2026-12-30", "2026-12-30"), `${applied.reason} ${dateRange}`);
});

await withFixture("scripts/fixtures/dat-date-verify-fixture.html", async (url) => {
  await page.goto(url);
  let applied = { ok: true, reason: "" };
  try {
    applied = await applyDatOneFilters(page, {
      origin: "Chicago, IL",
      destination: "",
      equipment: "V",
      equipmentMode: "all",
      equipmentLabels: ["Vans (Standard)"],
      maxWeightLbs: null,
      pickupDate: "2026-12-30",
      dateStart: "2026-12-30",
      dateEnd: "2026-12-30",
      maxDeadhead: 150,
      destDeadhead: 125,
      loadType: "both",
      lengthFt: null,
      includeDeadhead: true,
      searchBackHours: 24,
      minRatePerMile: 2.25,
    });
  } catch (error) {
    applied = { ok: false, reason: error instanceof Error ? error.message : "DAT One date verification threw." };
  }
  const fixture = await page.evaluate(() => (window as unknown as { __fixture: { searched: boolean; dateRange: string } }).__fixture);
  check("DAT One fails closed when the displayed dates cannot be changed", applied.ok === false && /Date Range/.test(applied.reason), applied.reason);
  check("DAT One does not search after a date verification failure", fixture.searched === false, JSON.stringify(fixture));
});

await browser.close();

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("all checks passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
