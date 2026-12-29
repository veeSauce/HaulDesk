import { spawn, type ChildProcess } from "node:child_process";
import { access, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { normalizeDatMatch, type DatRawLoad } from "@/lib/dat";
import { extractEmail } from "@/lib/pick-email";
import { formatUsDate } from "@/lib/pickup";
import { money, num, titleCase } from "@/lib/score";
import { parseAgeMinutes, type LoadTypeFilter } from "@/lib/search-filters";
import { currentViewer } from "@/lib/viewer";

export type DatSessionPhase =
  | "idle"
  | "connecting"
  | "needs_2fa"
  | "syncing"
  | "live"
  | "blocked"
  | "failed";

export type DatSessionPublic = {
  phase: DatSessionPhase;
  pill: string;
  note: string;
  loadCount: number;
  needsCode: boolean;
  connected: boolean;
  busy: boolean;
  browserAvailable: boolean;
  updatedAt: string;
};

type BrowserHandle = {
  child: ChildProcess;
  port: number;
  profileDir: string;
};

type SessionState = {
  phase: DatSessionPhase;
  note: string;
  loads: DatRawLoad[];
  needsCode: boolean;
  updatedAt: string;
  browser: BrowserHandle | null;
  socket: WebSocket | null;
  cdp: Cdp | null;
  sessionId: string;
  blockedStatus: number;
  pendingCode: string;
  codeWaiters: Array<(code: string) => void>;
  job: Promise<void> | null;
  jobId: number;
  attempts: number[];
};

const CHROME_CANDIDATES = [
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/local/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

const ALLOWED_PAGE_HOSTS = new Set(["one.dat.com", "login.dat.com"]);

const memory = globalThis as unknown as { datLoginSessions?: Map<string, SessionState> };

function nowIso() {
  return new Date().toISOString();
}

function emptyState(): SessionState {
  return {
    phase: "idle",
    note: "DAT One is not connected.",
    loads: [],
    needsCode: false,
    updatedAt: nowIso(),
    browser: null,
    socket: null,
    cdp: null,
    sessionId: "",
    blockedStatus: 0,
    pendingCode: "",
    codeWaiters: [],
    job: null,
    jobId: 0,
    attempts: [],
  };
}

function state(): SessionState {
  const owner = currentViewer();
  memory.datLoginSessions ??= new Map();
  const existing = memory.datLoginSessions.get(owner);
  if (existing) return existing;
  const created = emptyState();
  memory.datLoginSessions.set(owner, created);
  return created;
}

function setPhase(phase: DatSessionPhase, note: string, needsCode = false) {
  const current = state();
  current.phase = phase;
  current.note = note;
  current.needsCode = needsCode;
  current.updatedAt = nowIso();
}

function pillFor(phase: DatSessionPhase, loadCount: number): string {
  if (phase === "connecting") return "DAT One: Connecting…";
  if (phase === "syncing") return "DAT One: Syncing DAT One…";
  if (phase === "needs_2fa") return "DAT One: Enter 2FA Code";
  if (phase === "live") return "DAT One: Connected";
  if (phase === "blocked") return "DAT One: Login blocked";
  if (phase === "failed") return "DAT One: Auth Failed";
  return loadCount > 0 ? "DAT One: Connected" : "DAT One: Not Connected";
}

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

export function datSessionLoads(): DatRawLoad[] {
  const phase = state().phase;
  return phase === "live" || phase === "syncing" ? state().loads.map((load) => ({ ...load })) : [];
}

export function datSessionPublic(): DatSessionPublic {
  const current = state();
  return {
    phase: current.phase,
    pill: pillFor(current.phase, current.loads.length),
    note: current.note,
    loadCount: current.phase === "live" ? current.loads.length : 0,
    needsCode: current.needsCode,
    connected: current.phase === "live",
    busy: current.phase === "connecting" || current.phase === "syncing",
    browserAvailable: false,
    updatedAt: current.updatedAt,
  };
}

export async function datSessionStatus(): Promise<DatSessionPublic> {
  const status = datSessionPublic();
  status.browserAvailable = Boolean(await findChrome());
  return status;
}

async function findChrome(): Promise<string> {
  for (const candidate of CHROME_CANDIDATES) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // try the next known browser path
    }
  }
  return "";
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
    server.on("error", reject);
  });
}

async function stopBrowser() {
  const current = state();
  const socket = current.socket;
  const browser = current.browser;
  current.socket = null;
  current.cdp = null;
  current.sessionId = "";
  current.browser = null;
  current.blockedStatus = 0;
  current.pendingCode = "";
  current.codeWaiters.splice(0).forEach((resolve) => resolve(""));
  try {
    socket?.close();
  } catch {
    // browser socket already closed
  }
  if (browser?.child.pid) {
    try {
      browser.child.kill("SIGTERM");
    } catch {
      // process already exited
    }
  }
  if (browser?.profileDir) {
    await rm(browser.profileDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

class Cdp {
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  readonly bodies: string[] = [];

  constructor(private socket: WebSocket) {
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as {
        id?: number;
        error?: { message?: string };
        result?: unknown;
        method?: string;
        params?: { requestId?: string; response?: { mimeType?: string; url?: string; status?: number } };
        sessionId?: string;
      };
      if (message.id && this.pending.has(message.id)) {
        const waiter = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (!waiter) return;
        if (message.error) waiter.reject(new Error(message.error.message || "DAT browser command failed"));
        else waiter.resolve(message.result);
        return;
      }
      if (message.method === "Network.responseReceived" && message.params?.requestId) {
        const mime = message.params.response?.mimeType ?? "";
        const url = message.params.response?.url ?? "";
        const status = message.params.response?.status ?? 0;
        if ((status === 403 || status === 429) && /dat\.com|cloudflare/i.test(url)) {
          state().blockedStatus = status;
        }
        if (mime.includes("json") || /load|search|freight|shipment/i.test(url)) {
          void this.readBody(message.params.requestId, message.sessionId);
        }
      }
    });
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string) {
    const id = this.nextId++;
    this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new Error("DAT browser command timed out"));
      }, 20000);
    });
  }

  private async readBody(requestId: string, sessionId?: string) {
    try {
      const result = (await this.send("Network.getResponseBody", { requestId }, sessionId)) as { body?: string; base64Encoded?: boolean };
      const body = result.base64Encoded ? Buffer.from(result.body ?? "", "base64").toString("utf8") : (result.body ?? "");
      if (body && body.length < 2_000_000) this.bodies.push(body);
      if (this.bodies.length > 40) this.bodies.shift();
    } catch {
      // response body may already be gone
    }
  }
}

async function waitForDebugger(port: number) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, { cache: "no-store" });
      if (response.ok) return (await response.json()) as { webSocketDebuggerUrl: string };
    } catch {
      // chrome is still starting
    }
    await sleep(250);
  }
  throw new Error("The DAT One browser did not start.");
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function politeDelay() {
  return sleep(1500 + Math.floor(Math.random() * 1500));
}

function blockNote(status: number) {
  if (status === 429) return "DAT One returned a rate limit (HTTP 429). HaulDesk stopped and did not retry. Live DAT loads were not added.";
  if (status === 403) return "DAT One blocked the request (HTTP 403). HaulDesk stopped and did not retry. Live DAT loads were not added.";
  return "DAT One showed an anti-bot challenge. HaulDesk stopped and did not try to bypass it. Live DAT loads were not added.";
}

async function stopIfBlocked(cdp: Cdp, sessionId: string) {
  const snapshot = await pageSnapshot(cdp, sessionId);
  const status = state().blockedStatus;
  if (status === 403 || status === 429 || isChallenge(snapshot)) {
    setPhase("blocked", isChallenge(snapshot) ? blockNote(0) : blockNote(status));
    await stopBrowser();
    return true;
  }
  return false;
}

async function launchBrowser(): Promise<{ cdp: Cdp; sessionId: string }> {
  const chrome = await findChrome();
  if (!chrome) throw new Error("NO_BROWSER");
  await stopBrowser();
  const port = await freePort();
  const profileDir = await mkdtemp(path.join(tmpdir(), "hauldesk-dat-"));
  const headed = Boolean(process.env.DISPLAY);
  const args = [
    `--remote-debugging-port=${port}`,
    "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-dev-shm-usage",
    "--no-sandbox",
    "--window-size=1280,900",
    "about:blank",
  ];
  if (!headed) args.unshift("--headless=new", "--disable-gpu");
  const child = spawn(chrome, args, {
    stdio: "ignore",
    env: { ...process.env, DISPLAY: process.env.DISPLAY || "" },
  });
  state().browser = { child, port, profileDir };
  const version = await waitForDebugger(port);
  const socket = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve());
    socket.addEventListener("error", () => reject(new Error("Could not open the DAT One browser session.")));
  });
  state().socket = socket;
  const cdp = new Cdp(socket);
  state().cdp = cdp;
  const created = (await cdp.send("Target.createTarget", { url: "about:blank" })) as { targetId: string };
  const attached = (await cdp.send("Target.attachToTarget", { targetId: created.targetId, flatten: true })) as { sessionId: string };
  state().sessionId = attached.sessionId;
  await cdp.send("Network.enable", {}, attached.sessionId);
  await cdp.send("Page.enable", {}, attached.sessionId);
  await cdp.send("Runtime.enable", {}, attached.sessionId);
  await cdp.send("Network.setExtraHTTPHeaders", {
    headers: {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7",
      "Accept-Language": "en-US,en;q=0.9",
    },
  }, attached.sessionId);
  return { cdp, sessionId: attached.sessionId };
}

async function evaluate<T>(cdp: Cdp, sessionId: string, expression: string): Promise<T> {
  const result = (await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId)) as {
    result?: { value?: T };
  };
  return result.result?.value as T;
}

async function pageSnapshot(cdp: Cdp, sessionId: string) {
  return evaluate<{ href: string; title: string; text: string; challenge: boolean }>(
    cdp,
    sessionId,
    `({ href: location.href, title: document.title, text: (document.body && document.body.innerText || "").slice(0, 2500), challenge: /just a moment|security verification|verify you are human/i.test((document.title || "") + " " + (document.body && document.body.innerText || "")) && ![...document.querySelectorAll("input")].some((el) => el.offsetParent !== null && (el.id === "username" || el.name === "username" || el.type === "password")) })`,
  );
}

function pageHost(href: string) {
  try {
    return new URL(href).hostname;
  } catch {
    return "";
  }
}

function isChallenge(snapshot: { title: string; text: string; challenge?: boolean }) {
  return Boolean(snapshot.challenge) || /just a moment|security verification|verify you are human|cf-turnstile|attention required/i.test(`${snapshot.title} ${snapshot.text}`);
}

function isTwoFactor(snapshot: { href: string; text: string }) {
  return /verification code|authenticator|two-factor|2fa|one-time|enter the code|security code/i.test(`${snapshot.href} ${snapshot.text}`);
}

function isLoginFailure(text: string) {
  return /wrong email or password|invalid email or password|incorrect password|couldn't find your account|access denied|wrong username or password/i.test(text);
}

async function loginFormReady(cdp: Cdp, sessionId: string) {
  return evaluate<boolean>(
    cdp,
    sessionId,
    `([...document.querySelectorAll("input")].some((el) => el.offsetParent !== null && (el.id === "username" || el.name === "username" || el.type === "password" || el.autocomplete === "email")))`,
  );
}

async function fillLogin(cdp: Cdp, sessionId: string, email: string, password: string) {
  const payload = JSON.stringify({ email, password });
  return evaluate<string>(
    cdp,
    sessionId,
    `(() => {
      const data = ${payload};
      const visible = (el) => el && el.offsetParent !== null;
      const emailInput = [...document.querySelectorAll("input")].find((el) => visible(el) && (el.type === "email" || el.type === "text" || el.name === "username" || el.id === "username" || el.autocomplete === "username" || el.autocomplete === "email"));
      const passwordInput = [...document.querySelectorAll("input")].find((el) => visible(el) && el.type === "password");
      const setValue = (el, value) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        el.focus();
        if (setter) setter.call(el, value);
        else el.value = value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      };
      if (emailInput && !emailInput.value) setValue(emailInput, data.email);
      if (passwordInput) setValue(passwordInput, data.password);
      const button = [...document.querySelectorAll("button, input[type=submit]")].find((el) => visible(el) && /continue|sign in|log in|submit|next/i.test(el.innerText || el.value || "submit"));
      if (button) button.click();
      else if (passwordInput && passwordInput.form) passwordInput.form.requestSubmit();
      else if (emailInput && emailInput.form) emailInput.form.requestSubmit();
      return passwordInput ? "password" : emailInput ? "email" : "none";
    })()`,
  );
}

async function fillCode(cdp: Cdp, sessionId: string, code: string) {
  const payload = JSON.stringify({ code });
  await evaluate(
    cdp,
    sessionId,
    `(() => {
      const data = ${payload};
      const visible = (el) => el && el.offsetParent !== null;
      const input = [...document.querySelectorAll("input")].find((el) => visible(el) && (el.autocomplete === "one-time-code" || el.inputMode === "numeric" || /code|otp|token/i.test(el.name + el.id + el.placeholder)));
      if (!input) return false;
      input.focus();
      input.value = data.code;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      const button = [...document.querySelectorAll("button, input[type=submit]")].find((el) => visible(el) && /continue|verify|submit|confirm/i.test(el.innerText || el.value || "submit"));
      if (button) button.click();
      else if (input.form) input.form.requestSubmit();
      return true;
    })()`,
  );
}

function waitForCode(): Promise<string> {
  const current = state();
  if (current.pendingCode) {
    const code = current.pendingCode;
    current.pendingCode = "";
    return Promise.resolve(code);
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(""), 10 * 60_000);
    current.codeWaiters.push((code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

function safeDatUrl(value: string) {
  try {
    const url = new URL(value, "https://one.dat.com/");
    if (url.protocol !== "https:") return "";
    if (url.hostname !== "one.dat.com" && !url.hostname.endsWith(".dat.com")) return "";
    return url.toString();
  } catch {
    return "";
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function walk(value: unknown, visit: (row: Record<string, unknown>) => void, depth = 0) {
  if (depth > 6 || value == null) return;
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 200)) walk(item, visit, depth + 1);
    return;
  }
  if (typeof value !== "object") return;
  const row = value as Record<string, unknown>;
  visit(row);
  for (const nested of Object.values(row)) walk(nested, visit, depth + 1);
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
    if (typeof value === "string" && value.includes(",")) {
      const [city, state] = value.split(",");
      return { city: titleCase(city ?? ""), state: (state ?? "").trim().toUpperCase().slice(0, 2) };
    }
    const nested = asRecord(value);
    const city = textField(nested, ["city", "originCity", "destinationCity", "name"]);
    const state = textField(nested, ["state", "stateProv", "stateProvince", "originState", "destinationState"]).toUpperCase();
    if (city) return { city: titleCase(city), state: state.slice(0, 2) };
  }
  return { city: "", state: "" };
}

function normalizeDashboardLoad(raw: unknown): DatRawLoad | null {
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
  if (!base.originCity || !base.destCity) return null;
  const id = base.sourceId || textField(row, ["id", "matchId", "postingId", "loadId"]) || `${base.originCity}-${base.destCity}-${base.postedRate ?? "na"}`;
  const direct = safeDatUrl(textField(row, ["sourceUrl", "url", "loadUrl", "detailsUrl", "href"]));
  const poster = asRecord(row.posterInfo ?? row.poster ?? row.contact);
  return {
    ...base,
    id: `dat-${id}`,
    sourceId: id,
    sourceUrl: direct || base.sourceUrl || "https://one.dat.com/",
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
}

function loadsFromBodies(bodies: string[]): DatRawLoad[] {
  const loads: DatRawLoad[] = [];
  const seen = new Set<string>();
  for (const body of bodies) {
    let payload: unknown = null;
    try {
      payload = JSON.parse(body);
    } catch {
      continue;
    }
    walk(payload, (row) => {
      const load = normalizeDashboardLoad(row);
      if (!load || seen.has(load.id)) return;
      seen.add(load.id);
      loads.push(load);
    });
  }
  return loads.slice(0, 150);
}

function placeParts(value: string) {
  const match = value.replace(/\s+/g, " ").trim().match(/^(.+?),\s*([A-Za-z]{2})\b/);
  if (!match) return { city: "", state: "" };
  return { city: titleCase(match[1]), state: match[2].toUpperCase() };
}

function cellNumber(value: string) {
  const match = value.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function headerKey(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function tableValue(row: Record<string, string>, keys: string[]) {
  for (const key of keys) {
    const found = Object.entries(row).find(([name]) => headerKey(name) === headerKey(key) || headerKey(name).includes(headerKey(key)));
    if (found?.[1]) return found[1];
  }
  return "";
}

async function loadsFromTable(cdp: Cdp, sessionId: string): Promise<DatRawLoad[]> {
  const rows = await evaluate<Array<Record<string, string>>>(
    cdp,
    sessionId,
    `(() => {
      const tables = [...document.querySelectorAll("table")];
      const table = tables.find((item) => /origin/i.test(item.innerText || "") && /dest/i.test(item.innerText || "")) || tables[0];
      if (!table) return [];
      const headers = [...table.querySelectorAll("thead th, tr th")].map((cell) => (cell.innerText || "").trim()).filter(Boolean);
      const bodyRows = [...table.querySelectorAll("tbody tr")];
      const sourceRows = bodyRows.length ? bodyRows : [...table.querySelectorAll("tr")].slice(headers.length ? 1 : 0);
      return sourceRows.map((tr) => {
        const cells = [...tr.querySelectorAll("td")].map((cell) => (cell.innerText || "").replace(/\\s+/g, " ").trim());
        const record = {};
        headers.forEach((header, index) => { record[header] = cells[index] || ""; });
        if (!headers.length) {
          record.Origin = cells[3] || cells[0] || "";
          record.Destination = cells[5] || cells[1] || "";
        }
        record.href = (tr.querySelector("a[href]") && tr.querySelector("a[href]").href) || location.href;
        return record;
      }).filter((record) => Object.values(record).some((value) => value));
    })()`,
  );
  const loads: DatRawLoad[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const origin = placeParts(tableValue(row, ["Origin", "Pickup"]));
    const dest = placeParts(tableValue(row, ["Destination", "Dest"]));
    if (!origin.city || !dest.city) continue;
    const rateText = tableValue(row, ["Rate"]);
    const postedRate = money(rateText);
    const trip = cellNumber(tableValue(row, ["Trip", "Trip Miles", "Miles"]));
    const ageLabel = tableValue(row, ["Age"]);
    const pickup = tableValue(row, ["Pick Up", "Pickup", "PickUp"]);
    const equipment = tableValue(row, ["EQ", "Equipment"]) || "V";
    const lengthText = tableValue(row, ["Length"]);
    const weightText = tableValue(row, ["Weight"]);
    const company = tableValue(row, ["Company"]) || "DAT One posting";
    const contact = tableValue(row, ["Contact"]);
    const id = `${origin.city}-${origin.state}-${dest.city}-${dest.state}-${postedRate ?? "na"}-${trip ?? "na"}`;
    if (seen.has(id)) continue;
    seen.add(id);
    loads.push({
      id: `dat-${id}`,
      source: "DAT One",
      sourceId: id,
      sourceUrl: safeDatUrl(row.href) || "https://one.dat.com/search-loads",
      sourceKind: "live",
      originCity: origin.city,
      originState: origin.state,
      destCity: dest.city,
      destState: dest.state,
      equipment,
      loadSize: "",
      weightLbs: cellNumber(weightText),
      lengthFt: cellNumber(lengthText),
      lengthLabel: lengthText,
      commodity: "",
      pickupDate: pickup,
      loadedMiles: trip,
      loadedMilesBasis: trip ? "posted by DAT One" : "",
      postedRate,
      rateNote: postedRate ? "Posted" : "No rate posted",
      broker: company,
      brokerPhone: contact,
      destDeadheadMiles: cellNumber(tableValue(row, ["DH-D", "DHD"])),
      ageLabel,
      ageMinutes: parseAgeMinutes(ageLabel),
      capacity: tableValue(row, ["Capacity"]),
      contact,
      csDtp: tableValue(row, ["CS/DTP", "CSDTP", "CS DTP"]),
    });
  }
  return loads.slice(0, 150);
}

async function loadsFromPage(cdp: Cdp, sessionId: string): Promise<DatRawLoad[]> {
  const tableLoads = await loadsFromTable(cdp, sessionId);
  if (tableLoads.length) return tableLoads;
  const rows = await evaluate<Array<Record<string, string>>>(
    cdp,
    sessionId,
    `(() => {
      const text = document.body ? document.body.innerText : "";
      const links = [...document.querySelectorAll("a[href]")].map((el) => ({ href: el.href, text: (el.innerText || "").slice(0, 180) }));
      return [{ text: text.slice(0, 20000), href: location.href, links: JSON.stringify(links.slice(0, 80)) }];
    })()`,
  );
  const page = rows[0];
  if (!page) return [];
  const loads: DatRawLoad[] = [];
  const pattern = /([A-Za-z .'-]+),\s*([A-Z]{2})\s*(?:→|->|to)\s*([A-Za-z .'-]+),\s*([A-Z]{2})/g;
  let match: RegExpExecArray | null;
  const seen = new Set<string>();
  while ((match = pattern.exec(page.text))) {
    const originCity = titleCase(match[1]);
    const destCity = titleCase(match[3]);
    const id = `${originCity}-${match[2]}-${destCity}-${match[4]}`;
    if (seen.has(id)) continue;
    seen.add(id);
    loads.push({
      id: `dat-${id}`,
      source: "DAT One",
      sourceId: id,
      sourceUrl: safeDatUrl(page.href) || "https://one.dat.com/search-loads",
      sourceKind: "live",
      originCity,
      originState: match[2],
      destCity,
      destState: match[4],
      equipment: "V",
      loadSize: "",
      weightLbs: null,
      lengthFt: null,
      lengthLabel: "",
      commodity: "",
      pickupDate: "",
      loadedMiles: null,
      loadedMilesBasis: "",
      postedRate: null,
      rateNote: "No rate posted",
      broker: "DAT One posting",
    });
  }
  return loads.slice(0, 150);
}

async function setSearchField(cdp: Cdp, sessionId: string, field: string, value: string) {
  const payload = JSON.stringify({ field, value });
  return evaluate<boolean>(
    cdp,
    sessionId,
    `(() => {
      const { field, value } = ${payload};
      if (value == null || value === "") return false;
      const visible = (el) => el && el.offsetParent !== null;
      const labelText = (el) => {
        const id = el.id ? document.querySelector('label[for="' + CSS.escape(el.id) + '"]') : null;
        const wrap = el.closest("label");
        return ((id && id.textContent) || (wrap && wrap.textContent) || el.getAttribute("aria-label") || el.placeholder || el.name || el.id || "").toLowerCase();
      };
      const fields = [...document.querySelectorAll("input, select, textarea, [role=combobox], [role=switch], button")].filter(visible);
      const setValue = (el, next) => {
        if (!el) return false;
        if (el.tagName === "BUTTON" || el.getAttribute("role") === "switch" || el.getAttribute("role") === "combobox") {
          el.click();
          return true;
        }
        const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        el.focus();
        if (el.tagName === "SELECT") {
          const option = [...el.options].find((item) => (item.textContent || item.value || "").toLowerCase().includes(String(next).toLowerCase()) || String(item.value).toLowerCase() === String(next).toLowerCase());
          if (option) el.value = option.value;
          else if (setter) setter.call(el, String(next));
          else el.value = String(next);
        } else if (setter) setter.call(el, String(next));
        else el.value = String(next);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      };
      const matchers = {
        origin: (text) => /\\borigin\\b/.test(text) && !/dh-?o|deadhead|radius/.test(text),
        dho: (text) => /dh-?o|origin deadhead|origin radius/.test(text),
        destination: (text) => /\\bdestination\\b|\\bdest\\b/.test(text) && !/dh-?d|deadhead|radius/.test(text),
        dhd: (text) => /dh-?d|destination deadhead|dest(?:ination)? radius/.test(text),
        equipment: (text) => /equipment/.test(text),
        loadType: (text) => /load type|full\\s*&\\s*partial|full.?partial/.test(text),
        length: (text) => /length/.test(text),
        weight: (text) => /weight|lbs/.test(text),
        dateRange: (text) => /date range|pickup date|available/.test(text),
        dateStart: (text) => /start date|from date|date from/.test(text),
        dateEnd: (text) => /end date|to date|date to/.test(text),
        searchBack: (text) => /search back|max age|posted within/.test(text),
        includeDeadhead: (text) => /include deadhead/.test(text),
      };
      const matcher = matchers[field];
      const target = matcher ? fields.find((el) => matcher(labelText(el))) : null;
      if (!target) return false;
      if (field === "includeDeadhead") {
        const on = String(value) === "1" || String(value).toLowerCase() === "true";
        const checked = target.checked === true || target.getAttribute("aria-checked") === "true";
        if (checked !== on) target.click();
        return true;
      }
      if (field === "equipment") {
        target.click();
        const labels = String(value).split("|").map((item) => item.trim()).filter(Boolean);
        const options = [...document.querySelectorAll("[role=option], label, li, button")].filter(visible);
        for (const label of labels) {
          const option = options.find((el) => (el.innerText || "").toLowerCase().includes(label.toLowerCase()));
          if (option) option.click();
        }
        return true;
      }
      return setValue(target, value);
    })()`,
  );
}

async function clickDatSearch(cdp: Cdp, sessionId: string) {
  return evaluate<boolean>(
    cdp,
    sessionId,
    `(() => {
      const visible = (el) => el && el.offsetParent !== null;
      const search = [...document.querySelectorAll("button, input[type=submit]")].find((el) => visible(el) && /^\\s*search\\s*$/i.test(el.innerText || el.value || ""));
      if (search) search.click();
      return Boolean(search);
    })()`,
  );
}

function loadTypeLabel(loadType: LoadTypeFilter) {
  if (loadType === "full") return "Full";
  if (loadType === "partial") return "Partial";
  return "Full & Partial";
}

function searchBackLabel(hours: number) {
  return hours === 1 ? "1 HR" : `${hours} HRS`;
}

async function syncDashboard(cdp: Cdp, sessionId: string, params: DatSearchParams) {
  setPhase("syncing", "Searching DAT One with the current HaulDesk filters.");
  await cdp.send("Page.navigate", { url: "https://one.dat.com/search-loads" }, sessionId);
  await politeDelay();
  if (await stopIfBlocked(cdp, sessionId)) return;
  const originFilled = await setSearchField(cdp, sessionId, "origin", params.origin);
  await politeDelay();
  if (await stopIfBlocked(cdp, sessionId)) return;
  await setSearchField(cdp, sessionId, "dho", String(params.maxDeadhead));
  await politeDelay();
  if (await stopIfBlocked(cdp, sessionId)) return;
  if (params.destination) {
    await setSearchField(cdp, sessionId, "destination", params.destination);
    await politeDelay();
    if (await stopIfBlocked(cdp, sessionId)) return;
  }
  await setSearchField(cdp, sessionId, "dhd", String(params.destDeadhead));
  await politeDelay();
  if (await stopIfBlocked(cdp, sessionId)) return;
  const equipmentValue = [...params.equipmentLabels, params.equipmentMode === "only" ? "ONLY" : "ALL"].join("|");
  await setSearchField(cdp, sessionId, "equipment", equipmentValue);
  await politeDelay();
  if (await stopIfBlocked(cdp, sessionId)) return;
  await setSearchField(cdp, sessionId, "loadType", loadTypeLabel(params.loadType));
  await politeDelay();
  if (await stopIfBlocked(cdp, sessionId)) return;
  if (params.lengthFt) {
    await setSearchField(cdp, sessionId, "length", String(params.lengthFt));
    await politeDelay();
    if (await stopIfBlocked(cdp, sessionId)) return;
  }
  if (params.maxWeightLbs) {
    await setSearchField(cdp, sessionId, "weight", String(params.maxWeightLbs));
    await politeDelay();
    if (await stopIfBlocked(cdp, sessionId)) return;
  }
  if (params.dateStart || params.dateEnd) {
    const range = `${formatUsDate(params.dateStart || params.dateEnd)} - ${formatUsDate(params.dateEnd || params.dateStart)}`;
    const ranged = await setSearchField(cdp, sessionId, "dateRange", range);
    if (!ranged) {
      await setSearchField(cdp, sessionId, "dateStart", formatUsDate(params.dateStart || params.dateEnd));
      await politeDelay();
      if (await stopIfBlocked(cdp, sessionId)) return;
      await setSearchField(cdp, sessionId, "dateEnd", formatUsDate(params.dateEnd || params.dateStart));
    }
    await politeDelay();
    if (await stopIfBlocked(cdp, sessionId)) return;
  }
  await setSearchField(cdp, sessionId, "includeDeadhead", params.includeDeadhead ? "1" : "0");
  await politeDelay();
  if (await stopIfBlocked(cdp, sessionId)) return;
  await setSearchField(cdp, sessionId, "searchBack", searchBackLabel(params.searchBackHours));
  await politeDelay();
  if (await stopIfBlocked(cdp, sessionId)) return;
  const searched = await clickDatSearch(cdp, sessionId);
  await politeDelay();
  if (await stopIfBlocked(cdp, sessionId)) return;
  if (!originFilled && !searched) {
    setPhase("live", "Connected to DAT One, but the Search Loads form was not found. No new DAT loads were added.");
    return;
  }
  const tableLoads = await loadsFromTable(cdp, sessionId);
  const parsed = tableLoads.length ? tableLoads : loadsFromBodies(cdp.bodies);
  const scraped = parsed.length ? [] : await loadsFromPage(cdp, sessionId);
  const loads = parsed.length ? parsed : scraped;
  state().loads = loads;
  setPhase("live", loads.length ? `DAT One search returned ${loads.length} loads.` : "DAT One search returned no readable loads.");
}

async function finishLogin(cdp: Cdp, sessionId: string, submittedPassword: boolean) {
  let snapshot = await pageSnapshot(cdp, sessionId);
  if (await stopIfBlocked(cdp, sessionId)) return;
  if (isTwoFactor(snapshot) || /mfa|\/u\/mfa/i.test(snapshot.href)) {
    setPhase("needs_2fa", "DAT One needs a verification code to finish signing in.", true);
    const code = await waitForCode();
    if (!code) {
      setPhase("failed", "DAT One verification timed out. Live DAT loads were not added.");
      await stopBrowser();
      return;
    }
    setPhase("connecting", "Submitting the DAT One verification code.");
    await fillCode(cdp, sessionId, code);
    await politeDelay();
    if (await stopIfBlocked(cdp, sessionId)) return;
    snapshot = await pageSnapshot(cdp, sessionId);
    if (isTwoFactor(snapshot)) {
      setPhase("failed", "DAT One did not accept that verification code. Connect again to retry.");
      await stopBrowser();
      return;
    }
  }

  snapshot = await pageSnapshot(cdp, sessionId);
  if (await stopIfBlocked(cdp, sessionId)) return;
  const signedIn = pageHost(snapshot.href) === "one.dat.com" && !isChallenge(snapshot) && !/sign in|log in/i.test(snapshot.text);
  if (!signedIn) {
    const blocked = !submittedPassword || pageHost(snapshot.href) === "login.dat.com";
    setPhase(
      blocked ? "blocked" : "failed",
      blocked
        ? "DAT One login could not be completed from this server. Live DAT loads were not added."
        : "DAT One login did not finish. Live DAT loads were not added.",
    );
    await stopBrowser();
    return;
  }
  state().loads = [];
  setPhase("live", "Connected to DAT One. The session is on standby until Scout Live Loads.");
}

function jobCurrent(jobId: number) {
  return state().jobId === jobId;
}

async function runLogin(email: string, password: string, jobId: number) {
  if (!jobCurrent(jobId)) {
    setPhase("failed", "DAT One login did not start. Connect again.");
    return;
  }
  setPhase("connecting", "Signing in to DAT One.");
  let secretEmail = email;
  let secretPassword = password;
  try {
    const chrome = await findChrome();
    if (!chrome) {
      setPhase("blocked", "No browser is available in this runtime, so HaulDesk cannot open the DAT One login. Live DAT loads were not added.");
      return;
    }
    const { cdp, sessionId } = await launchBrowser();
    if (!jobCurrent(jobId)) return;
    setPhase("connecting", "Signing in to DAT One.");
    await cdp.send("Page.navigate", { url: "https://one.dat.com/" }, sessionId);
    await politeDelay();
    if (!jobCurrent(jobId)) return;
    if (await stopIfBlocked(cdp, sessionId)) return;
    if (!(await loginFormReady(cdp, sessionId))) {
      await politeDelay();
      if (!jobCurrent(jobId)) return;
      if (await stopIfBlocked(cdp, sessionId)) return;
    }
    if (!(await loginFormReady(cdp, sessionId))) {
      setPhase("blocked", "The DAT One login form did not appear. Live DAT loads were not added.");
      await stopBrowser();
      return;
    }

    let snapshot = await pageSnapshot(cdp, sessionId);
    if (!ALLOWED_PAGE_HOSTS.has(pageHost(snapshot.href))) {
      setPhase("blocked", "DAT One redirected the login away from the expected sign-in pages. Live DAT loads were not added.");
      await stopBrowser();
      return;
    }

    let submittedPassword = false;
    const first = await fillLogin(cdp, sessionId, secretEmail, secretPassword);
    if (first === "password") submittedPassword = true;
    await politeDelay();
    if (!jobCurrent(jobId)) return;
    if (await stopIfBlocked(cdp, sessionId)) return;

    snapshot = await pageSnapshot(cdp, sessionId);
    if (isLoginFailure(snapshot.text)) {
      setPhase("failed", "DAT One rejected the email or password. Live DAT loads were not added.");
      await stopBrowser();
      return;
    }
    if (!submittedPassword && !isTwoFactor(snapshot) && pageHost(snapshot.href) !== "one.dat.com") {
      const second = await fillLogin(cdp, sessionId, secretEmail, secretPassword);
      if (second === "password") submittedPassword = true;
      await politeDelay();
      if (!jobCurrent(jobId)) return;
      if (await stopIfBlocked(cdp, sessionId)) return;
    }
    secretPassword = "";
    secretEmail = "";
    if (!jobCurrent(jobId)) return;
    await finishLogin(cdp, sessionId, submittedPassword);
  } catch (error) {
    if (!jobCurrent(jobId)) return;
    const message = error instanceof Error ? error.message : "DAT One login failed";
    if (state().phase === "blocked" || state().phase === "live" || state().phase === "needs_2fa") return;
    if (message === "NO_BROWSER") {
      setPhase("blocked", "No browser is available in this runtime, so HaulDesk cannot open the DAT One login. Live DAT loads were not added.");
    } else {
      setPhase("failed", "DAT One login failed before any live loads were added.");
    }
    await stopBrowser();
  } finally {
    secretPassword = "";
    secretEmail = "";
  }
}

async function runRefresh(jobId: number, params: DatSearchParams) {
  if (!jobCurrent(jobId)) return;
  const current = state();
  const cdp = current.cdp;
  const sessionId = current.sessionId;
  if (!cdp || !sessionId || !current.browser) {
    setPhase("failed", "The DAT One session is no longer in memory. Connect again to sign in.");
    current.loads = [];
    return;
  }
  try {
    const snapshot = await pageSnapshot(cdp, sessionId);
    if (pageHost(snapshot.href) === "login.dat.com" || /sign in|log in/i.test(snapshot.text)) {
      setPhase("failed", "The DAT One session expired. Connect again to sign in. HaulDesk did not log in a second time.");
      current.loads = [];
      await stopBrowser();
      return;
    }
    await syncDashboard(cdp, sessionId, params);
  } catch {
    if (state().browser) setPhase("live", "DAT One search failed. The signed-in session is still on standby and no new loads were added.");
    else setPhase("failed", "DAT One search failed. Connect again to sign in.");
  }
}

function recentAttempts() {
  const current = state();
  const cutoff = Date.now() - 15 * 60_000;
  current.attempts = current.attempts.filter((at) => at > cutoff);
  return current.attempts;
}

export async function startDatLogin(email: string, password: string) {
  const current = state();
  if (current.phase === "connecting" || current.phase === "syncing" || current.phase === "needs_2fa") {
    return datSessionStatus();
  }
  if (recentAttempts().length >= 8) {
    setPhase("failed", "Too many DAT One login attempts. Wait a few minutes and try again.");
    return datSessionStatus();
  }
  current.attempts.push(Date.now());
  current.loads = [];
  current.jobId += 1;
  const jobId = current.jobId;
  setPhase("connecting", "Signing in to DAT One.");
  current.job = runLogin(email, password, jobId).finally(() => {
    if (state().jobId === jobId) state().job = null;
  });
  return datSessionStatus();
}

export async function submitDatCode(code: string) {
  const current = state();
  if (current.phase !== "needs_2fa") return datSessionStatus();
  const waiter = current.codeWaiters.shift();
  if (waiter) waiter(code);
  else current.pendingCode = code;
  setPhase("connecting", "Submitting the DAT One verification code.");
  return datSessionStatus();
}

export async function refreshDatSession(params: DatSearchParams) {
  const current = state();
  if (current.phase === "connecting" || current.phase === "syncing" || current.phase === "needs_2fa") {
    return datSessionStatus();
  }
  if (current.phase !== "live") return datSessionStatus();
  setPhase("syncing", "Searching DAT One with the current HaulDesk filters.");
  current.jobId += 1;
  const jobId = current.jobId;
  current.job = runRefresh(jobId, params).finally(() => {
    if (state().jobId === jobId) state().job = null;
  });
  return datSessionStatus();
}

export async function disconnectDatSession() {
  const current = state();
  current.loads = [];
  current.job = null;
  current.jobId += 1;
  await stopBrowser();
  setPhase("idle", "DAT One is disconnected.");
  return datSessionStatus();
}
