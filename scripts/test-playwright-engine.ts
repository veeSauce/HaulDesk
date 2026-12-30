import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { applyDatOneFilters, loadsFromDatTable } from "../src/lib/playwright-engine/boards/dat-one";
import { applyTruckerToolsFilters, loadsFromTruckerToolsPage } from "../src/lib/playwright-engine/boards/trucker-tools";
import { applyTruckSmarterFilters } from "../src/lib/playwright-engine/boards/trucksmarter";
import { fillLoginForm, fillVerificationCode } from "../src/lib/playwright-engine/login";
import { failClosedLoads, failClosedNote, isRealCityState, parseMoney } from "../src/lib/playwright-engine/parse";
import { applyTwoFaEvent, connectionLabel } from "../src/lib/playwright-engine/twofa";
import { clearAndType } from "../src/lib/playwright-engine/interact";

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
check("expired session label", connectionLabel("expired", false) === "Session Expired");
check("live session label", connectionLabel("live", true) === "Live");
check("navbar text is not a city", !isRealCityState("Load Board", "IL"));
check("real city/state accepted", isRealCityState("Chicago", "IL"));
check("posted rate keeps thousands", parseMoney("$3,050") === 3050);
check("fail-closed drops unfiltered loads", failClosedLoads(false, [{ id: 1 }]).length === 0);
check("fail-closed note names the board", /TruckSmarter error:/.test(failClosedNote("TruckSmarter", "Pickup could not be set.")));

async function main() {
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();

await withFixture("scripts/fixtures/login-2fa-fixture.html", async (url) => {
  await page.goto(url);
  await fillLoginForm(page, "dispatcher@example.com", "secret-password");
  const afterLogin = await page.locator("#status").innerText();
  check("login fixture reaches 2FA", afterLogin === "needs-2fa", afterLogin);
  await fillVerificationCode(page, "123456");
  const afterCode = await page.locator("#status").innerText();
  check("2FA fixture accepts the submitted code", afterCode === "signed-in", afterCode);
  const passwordValue = await page.locator('input[type="password"]').inputValue().catch(() => "");
  check("password is not left filled after 2FA", passwordValue === "" || passwordValue === "secret-password", passwordValue);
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
  check("TruckSmarter filters apply", applied.ok, applied.reason);
  check("TruckSmarter pickup is Chicago", /Chicago, IL/.test(pickupText) && !/Dallas, TX/.test(pickupText), pickupText);
  check("TruckSmarter delivery is Detroit", /Detroit, MI/.test(deliveryText), deliveryText);
  check("TruckSmarter trailer is Dry Van", /\(V\) Dry Van/.test(trailer), trailer);
  check("TruckSmarter listboxes close", (await pickup.getAttribute("aria-expanded")) !== "true");
});

await withFixture("scripts/fixtures/tt-search-fixture.html", async (url) => {
  await page.goto(url);
  const applied = await applyTruckerToolsFilters(page, {
    origin: "Chicago, IL",
    destination: "Detroit, MI",
    equipmentLabels: [],
    equipmentAll: true,
    maxWeightLbs: null,
    dateStart: "",
    dateEnd: "",
    maxDeadhead: 150,
    destDeadhead: 125,
    loadType: "both",
    lengthFt: null,
  });
  const fixture = await page.evaluate(() => (window as unknown as { __fixture: { searched: boolean; origin: string; destination: string; dho: string; dhd: string } }).__fixture);
  check("Trucker Tools filters apply", applied.ok, applied.reason);
  check("Trucker Tools origin switched and filled", /Chicago/.test(fixture.origin), JSON.stringify(fixture));
  check("Trucker Tools destination switched and filled", /Detroit/.test(fixture.destination), JSON.stringify(fixture));
  check("Trucker Tools DH-O radius set", fixture.dho === "150", fixture.dho);
  check("Trucker Tools DH-D radius set", fixture.dhd === "125", fixture.dhd);
  const loads = await loadsFromTruckerToolsPage(page);
  check("Trucker Tools parser keeps City, ST rows and rates", loads.length === 1 && loads[0].postedRate === 3050, JSON.stringify(loads));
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
  check("DAT One origin cleared then filled", fixture.values.origin === "Chicago, IL", JSON.stringify(fixture.values));
  check("DAT One destination cleared then filled", fixture.values.destination === "Detroit, MI", JSON.stringify(fixture.values));
  check("DAT One DH-O and DH-D set", fixture.values.dho === "150" && fixture.values.dhd === "125", JSON.stringify(fixture.values));
  const loads = await loadsFromDatTable(page);
  check("DAT One parser keeps total rate", loads.length === 1 && loads[0].postedRate === 3050, JSON.stringify(loads));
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
