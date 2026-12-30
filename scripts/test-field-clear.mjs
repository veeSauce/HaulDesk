import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = await readFile(path.join(root, "scripts/fixtures/ts-place-fixture.html"));
const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(fixture);
});
await new Promise((resolve) => server.listen(8777, "127.0.0.1", resolve));

const failures = [];
function check(name, ok, detail) {
  if (!ok) failures.push(`${name}: ${detail || "failed"}`);
  else console.log("ok", name);
}

async function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id).resolve(msg);
      pending.delete(msg.id);
    }
  });
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const msgId = ++id;
    pending.set(msgId, { resolve, reject });
    ws.send(JSON.stringify({ id: msgId, method, params }));
    setTimeout(() => reject(new Error("timeout " + method)), 20000);
  });
  return { ws, send };
}

const version = await fetch("http://127.0.0.1:9571/json/version").then((res) => res.json());
const browser = await cdp(version.webSocketDebuggerUrl);
const created = await browser.send("Target.createTarget", { url: "http://127.0.0.1:8777/" });
const targetId = created.result.targetId;
await new Promise((resolve) => setTimeout(resolve, 500));
const tabs = await fetch("http://127.0.0.1:9571/json/list").then((res) => res.json());
const tab = tabs.find((item) => item.id === targetId) || tabs.find((item) => (item.url || "").includes("127.0.0.1:8777"));
const page = await cdp(tab.webSocketDebuggerUrl);
await page.send("Runtime.enable");
await page.send("Page.enable");
await page.send("Page.navigate", { url: "http://127.0.0.1:8777/" });
await new Promise((resolve) => setTimeout(resolve, 400));

const source = readFileSync(path.join(root, "extensions/hauldesk-chrome-extension/page-place.js"), "utf8");
await page.send("Runtime.evaluate", { expression: source });

const before = await page.send("Runtime.evaluate", {
  returnByValue: true,
  expression: `({
    pickup: document.querySelector('input[name="pickupLocations"]').value,
    delivery: document.querySelector('input[name="deliveryLocations"]').value,
    pickupChip: document.querySelector("#pickup [data-selected]") && document.querySelector("#pickup [data-selected]").dataset.selected,
    deliveryChip: document.querySelector("#delivery [data-selected]") && document.querySelector("#delivery [data-selected]").dataset.selected,
    menuOpen: document.querySelector('input[name="deliveryLocations"]').getAttribute("aria-expanded") === "true",
  })`,
});
  check("fixture starts with stale chips and leftover text", before.result.result.value.pickup === "Dallas, TX" && before.result.result.value.pickupChip === "Dallas, TX" && before.result.result.value.delivery === "Detroit, MI" && before.result.result.value.menuOpen, JSON.stringify(before.result.result.value));

const filled = await page.send("Runtime.evaluate", {
  awaitPromise: true,
  returnByValue: true,
  expression: `(async () => {
    const place = window.__hauldeskPlace;
    const origin = await place.fill("trucksmarter", "origin", "Chicago, IL");
    const destination = await place.fill("trucksmarter", "destination", "Detroit, MI");
    const closed = await place.close("trucksmarter");
    const trailer = await place.trailer(["(V) Dry Van"]);
    const dated = await place.dateRange("2026-12-30", "2027-01-03");
    return {
      origin,
      destination,
      closed,
      trailer,
      dated,
      pickupValue: document.querySelector('input[name="pickupLocations"]').value,
      deliveryValue: document.querySelector('input[name="deliveryLocations"]').value,
      pickupExpanded: document.querySelector('input[name="pickupLocations"]').getAttribute("aria-expanded"),
      deliveryExpanded: document.querySelector('input[name="deliveryLocations"]').getAttribute("aria-expanded"),
      pickupText: document.querySelector("#pickup").innerText.replace(/\\s+/g, " ").trim(),
      deliveryText: document.querySelector("#delivery").innerText.replace(/\\s+/g, " ").trim(),
      pickupChips: document.querySelectorAll("#pickup [data-selected]").length,
      deliveryChips: document.querySelectorAll("#delivery [data-selected]").length,
      deliveryMenuOpen: document.querySelector('input[name="deliveryLocations"]').getAttribute("aria-expanded") === "true",
      trailerText: document.querySelector('button[data-name="trailerTypes"]').textContent.trim(),
      dateValue: document.querySelector('input[name="dateRange"]').value,
      clearedChips: window.__fixture.clearedChips,
      trailerOpenedWhileListboxOpen: window.__fixture.trailerOpenedWhileListboxOpen,
      searchClicked: window.__fixture.searchClicked,
    };
  })()`,
});
if (filled.result?.exceptionDetails) {
  failures.push(filled.result.exceptionDetails.exception?.description || filled.result.exceptionDetails.text);
} else {
  const result = filled.result.result.value;
  console.log(JSON.stringify(result, null, 2));
  check("origin fill succeeded", result.origin && result.origin.ok, JSON.stringify(result.origin));
  check("destination fill succeeded", result.destination && result.destination.ok, JSON.stringify(result.destination));
  check("stale pickup chip was cleared before retyping", result.clearedChips >= 1, String(result.clearedChips));
  check("pickup input has no leftover text", result.pickupValue === "", result.pickupValue);
  check("delivery input has no leftover text", result.deliveryValue === "", result.deliveryValue);
  check("one pickup chip remains", result.pickupChips === 1 && /Chicago, IL/.test(result.pickupText), result.pickupText);
  check("one delivery chip remains", result.deliveryChips === 1 && /Detroit, MI/.test(result.deliveryText), result.deliveryText);
  check("pickup text is not duplicated beside the chip", (result.pickupText.match(/Chicago, IL/g) || []).length === 1, result.pickupText);
  check("delivery text is not duplicated beside the chip", (result.deliveryText.match(/Detroit, MI/g) || []).length === 1, result.deliveryText);
  check("delivery dropdown closed", result.deliveryMenuOpen === false && result.deliveryExpanded === "false" && result.pickupExpanded === "false" && result.closed && result.closed.ok, JSON.stringify({ open: result.deliveryMenuOpen, pickup: result.pickupExpanded, delivery: result.deliveryExpanded, closed: result.closed }));
  check("trailer updates after the delivery listbox closes", result.trailer && result.trailer.ok && result.trailerText === "(V) Dry Van" && result.trailerOpenedWhileListboxOpen === false, JSON.stringify({ trailer: result.trailer, text: result.trailerText, blocked: result.trailerOpenedWhileListboxOpen }));
  check("matching pickup date is left in place", result.dated && result.dated.ok && result.dateValue === "Dec 30 - Jan 3, 2027", JSON.stringify({ dated: result.dated, value: result.dateValue }));
  check("search stays unclicked until trailer is selected", result.searchClicked === false, String(result.searchClicked));
}

page.ws.close();
try { await browser.send("Target.closeTarget", { targetId }); } catch { /* the fixture tab may already be gone */ }
browser.ws.close();
server.close();

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("all checks passed");
process.exit(0);
