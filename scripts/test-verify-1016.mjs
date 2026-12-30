import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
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

async function withPage(html, run) {
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(html);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const version = await fetch("http://127.0.0.1:9571/json/version").then((r) => r.json());
  const browser = await cdp(version.webSocketDebuggerUrl);
  const created = await browser.send("Target.createTarget", { url: `http://127.0.0.1:${port}/` });
  await new Promise((resolve) => setTimeout(resolve, 400));
  const tabs = await fetch("http://127.0.0.1:9571/json/list").then((r) => r.json());
  const tab = tabs.find((item) => item.id === created.result.targetId);
  const page = await cdp(tab.webSocketDebuggerUrl);
  await page.send("Runtime.enable");
  try {
    await run(page);
  } finally {
    page.ws.close();
    try { await browser.send("Target.closeTarget", { targetId: created.result.targetId }); } catch { /* tab already closed */ }
    browser.ws.close();
    server.close();
  }
}

const placeScript = readFileSync(path.join(root, "extensions/hauldesk-chrome-extension/page-place.js"), "utf8");

await withPage(await readFile(path.join(root, "scripts/fixtures/tt-radius-fixture.html")), async (page) => {
  await page.send("Runtime.evaluate", { expression: placeScript });
  const result = await page.send("Runtime.evaluate", {
    awaitPromise: true,
    returnByValue: true,
    expression: `(async () => {
      const applied = await window.__hauldeskPlace.radius({
        origin: "Chicago, IL",
        destination: "Detroit, MI",
        maxDeadhead: 150,
        destDeadhead: 150,
      });
      return {
        applied,
        hash: location.hash,
        origin: document.querySelector('[aria-label="Origin search radius"]').value,
        destination: document.querySelector('[aria-label="Destination search radius"]').value,
      };
    })()`,
  });
  const value = result.result.result.value;
  console.log(JSON.stringify(value));
  check("radius controls already show 150", value.origin === "150" && value.destination === "150", JSON.stringify(value));
  check("empty search draft does not reject applied radius", value.applied && value.applied.ok === true && value.hash === "", JSON.stringify(value.applied));
});

await withPage(await readFile(path.join(root, "scripts/fixtures/ts-selected-span-fixture.html")), async (page) => {
  await page.send("Runtime.evaluate", { expression: placeScript });
  const result = await page.send("Runtime.evaluate", {
    awaitPromise: true,
    returnByValue: true,
    expression: `(async () => {
      const origin = await window.__hauldeskPlace.fill("trucksmarter", "origin", "Chicago, IL");
      const destination = await window.__hauldeskPlace.fill("trucksmarter", "destination", "Detroit, MI");
      return {
        origin,
        destination,
        pickup: document.querySelector('input[name="pickupLocations"]').value,
        delivery: document.querySelector('input[name="deliveryLocations"]').value,
        pickupSpan: document.querySelector('label.LoadBoardSearchForm_pickup__iipjF span:not(:first-child)')?.textContent
          || [...document.querySelectorAll("label.LoadBoardSearchForm_pickup__iipjF span")].map((el) => el.textContent).join(" "),
        deliverySpan: [...document.querySelectorAll("label.LoadBoardSearchForm_delivery__l9S6z span")].map((el) => el.textContent).join(" "),
      };
    })()`,
  });
  const value = result.result.result.value;
  console.log(JSON.stringify(value));
  check("origin accepts Chicago in the sibling span with an empty input", value.origin && value.origin.ok === true && value.pickup === "", JSON.stringify(value.origin));
  check("destination accepts Detroit in the sibling span with an empty input", value.destination && value.destination.ok === true && value.delivery === "", JSON.stringify(value.destination));
  check("selected spans still show the requested cities", /Chicago, IL/.test(value.pickupSpan) && /Detroit, MI/.test(value.deliverySpan), JSON.stringify(value));
});

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("all checks passed");
process.exit(0);
