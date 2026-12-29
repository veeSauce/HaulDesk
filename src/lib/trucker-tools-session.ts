import { spawn, type ChildProcess } from "node:child_process";
import { access, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { extractEmail } from "@/lib/pick-email";
import { money, num, titleCase } from "@/lib/score";
import type { LoadTypeFilter } from "@/lib/search-filters";
import { currentViewer } from "@/lib/viewer";

export type TruckerToolsPhase =
  | "idle"
  | "connecting"
  | "needs_2fa"
  | "syncing"
  | "live"
  | "blocked"
  | "failed";

export type TruckerToolsPublic = {
  phase: TruckerToolsPhase;
  pill: string;
  note: string;
  loadCount: number;
  needsCode: boolean;
  connected: boolean;
  busy: boolean;
  browserAvailable: boolean;
  updatedAt: string;
};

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

type BrowserHandle = {
  child: ChildProcess;
  port: number;
  profileDir: string;
};

type SessionState = {
  phase: TruckerToolsPhase;
  note: string;
  loads: TruckerToolsLoad[];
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

const ALLOWED_HOSTS = new Set(["bookaload.truckertools.com", "auth.truckertools.com"]);
const LOGIN_URL = "https://bookaload.truckertools.com/login";
const LOADS_URL = "https://bookaload.truckertools.com/loads";

const memory = globalThis as unknown as { truckerToolsSessions?: Map<string, SessionState> };

function nowIso() {
  return new Date().toISOString();
}

function emptyState(): SessionState {
  return {
    phase: "idle",
    note: "Trucker Tools is not connected.",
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
  memory.truckerToolsSessions ??= new Map();
  const existing = memory.truckerToolsSessions.get(owner);
  if (existing) return existing;
  const created = emptyState();
  memory.truckerToolsSessions.set(owner, created);
  return created;
}

function setPhase(phase: TruckerToolsPhase, note: string, needsCode = false) {
  const current = state();
  current.phase = phase;
  current.note = note;
  current.needsCode = needsCode;
  current.updatedAt = nowIso();
}

function pillFor(phase: TruckerToolsPhase): string {
  if (phase === "connecting") return "Trucker Tools: Connecting…";
  if (phase === "syncing") return "Trucker Tools: Searching…";
  if (phase === "needs_2fa") return "Trucker Tools: Enter verification code";
  if (phase === "live") return "Trucker Tools: Connected";
  if (phase === "blocked") return "Trucker Tools: Login blocked";
  if (phase === "failed") return "Trucker Tools: Auth Failed";
  return "Trucker Tools: Not Connected";
}

export function truckerToolsSessionLoads(): TruckerToolsLoad[] {
  const phase = state().phase;
  return phase === "live" || phase === "syncing" ? state().loads.map((load) => ({ ...load })) : [];
}

export function truckerToolsSessionPublic(): TruckerToolsPublic {
  const current = state();
  return {
    phase: current.phase,
    pill: pillFor(current.phase),
    note: current.note,
    loadCount: current.phase === "live" ? current.loads.length : 0,
    needsCode: current.needsCode,
    connected: current.phase === "live",
    busy: current.phase === "connecting" || current.phase === "syncing",
    browserAvailable: false,
    updatedAt: current.updatedAt,
  };
}

export async function truckerToolsSessionStatus(): Promise<TruckerToolsPublic> {
  const status = truckerToolsSessionPublic();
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
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline && browser.child.exitCode == null && !browser.child.killed) {
      await sleep(150);
    }
    if (browser.child.exitCode == null) {
      try {
        browser.child.kill("SIGKILL");
      } catch {
        // process already exited
      }
    }
  }
  if (browser?.profileDir) {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await rm(browser.profileDir, { recursive: true, force: true }).catch(() => undefined);
      try {
        await access(browser.profileDir);
        await sleep(200);
      } catch {
        break;
      }
    }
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
        if (message.error) waiter.reject(new Error(message.error.message || "Trucker Tools browser command failed"));
        else waiter.resolve(message.result);
        return;
      }
      if (message.method === "Network.responseReceived" && message.params?.requestId) {
        const url = message.params.response?.url ?? "";
        const status = message.params.response?.status ?? 0;
        if ((status === 403 || status === 429) && /truckertools\.com/i.test(url)) {
          state().blockedStatus = status;
        }
        if (/\/loads\/search/i.test(url) && status > 0 && status < 400) {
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
        reject(new Error("Trucker Tools browser command timed out"));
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
  throw new Error("The Trucker Tools browser did not start.");
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function politeDelay() {
  return sleep(1500 + Math.floor(Math.random() * 1500));
}

function blockNote(status: number) {
  if (status === 429) return "Trucker Tools returned a rate limit (HTTP 429). HaulDesk stopped and did not retry. No Trucker Tools loads were added.";
  if (status === 403) return "Trucker Tools blocked the request (HTTP 403). HaulDesk stopped and did not retry. No Trucker Tools loads were added.";
  return "Trucker Tools showed an anti-bot challenge. HaulDesk stopped and did not try to bypass it. No Trucker Tools loads were added.";
}

async function launchBrowser(): Promise<{ cdp: Cdp; sessionId: string }> {
  const chrome = await findChrome();
  if (!chrome) throw new Error("NO_BROWSER");
  await stopBrowser();
  const port = await freePort();
  const profileDir = await mkdtemp(path.join(tmpdir(), "hauldesk-truckertools-"));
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
    socket.addEventListener("error", () => reject(new Error("Could not open the Trucker Tools browser session.")));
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
  return evaluate<{ href: string; title: string; text: string; challenge: boolean; hasPassword: boolean; hasToken: boolean }>(
    cdp,
    sessionId,
    `({
      href: location.href,
      title: document.title,
      text: (document.body && document.body.innerText || "").slice(0, 2500),
      challenge: /just a moment|security verification|verify you are human|cf-turnstile|attention required/i.test((document.title || "") + " " + (document.body && document.body.innerText || "")),
      hasPassword: [...document.querySelectorAll("input")].some((el) => el.offsetParent !== null && el.type === "password"),
      hasToken: Boolean(localStorage.getItem("token"))
    })`,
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
  return /verification code|authenticator|two-factor|2fa|one-time|enter the code|security code|mfa/i.test(`${snapshot.href} ${snapshot.text}`);
}

function loginFailureText(text: string) {
  const match = text.match(/wrong email or password\.?|invalid email or password\.?|incorrect password\.?|wrong username or password\.?/i);
  return match ? match[0].replace(/\s+/g, " ").trim() : "";
}

function isLoginFailure(text: string) {
  return Boolean(loginFailureText(text));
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

async function loginFormReady(cdp: Cdp, sessionId: string) {
  return evaluate<boolean>(
    cdp,
    sessionId,
    `([...document.querySelectorAll("input")].some((el) => el.offsetParent !== null && (el.type === "password" || el.type === "email" || el.name === "email")))`,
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
      const emailInput = [...document.querySelectorAll("input")].find((el) => visible(el) && (el.type === "email" || el.name === "email" || el.autocomplete === "email" || el.autocomplete === "username"));
      const passwordInput = [...document.querySelectorAll("input")].find((el) => visible(el) && el.type === "password");
      const setValue = (el, value) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        el.focus();
        if (setter) setter.call(el, value);
        else el.value = value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      };
      if (emailInput) setValue(emailInput, data.email);
      if (passwordInput) setValue(passwordInput, data.password);
      const button = [...document.querySelectorAll("button, input[type=submit]")].find((el) => visible(el) && /log in|sign in|continue|submit/i.test(el.innerText || el.value || ""));
      if (button) button.click();
      else if (passwordInput && passwordInput.form) passwordInput.form.requestSubmit();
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
      const input = [...document.querySelectorAll("input")].find((el) => visible(el) && (el.autocomplete === "one-time-code" || el.inputMode === "numeric" || /code|otp|token/i.test(el.name + el.id + el.placeholder + (el.getAttribute("aria-label") || ""))));
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      input.focus();
      if (setter) setter.call(input, data.code);
      else input.value = data.code;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      const button = [...document.querySelectorAll("button, input[type=submit]")].find((el) => visible(el) && /continue|verify|submit|confirm|log in/i.test(el.innerText || el.value || ""));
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

function normalizeSearchLoad(raw: unknown): TruckerToolsLoad | null {
  const row = asRecord(raw);
  const stops = Array.isArray(row.stops) ? row.stops : [];
  const origin = stopPlace(stops[0]);
  const dest = stopPlace(stops[stops.length - 1]);
  if (!origin.city || !dest.city || !origin.state || !dest.state) return null;
  const broker = asRecord(row.broker);
  const id = textField(row, ["loadId", "id", "loadNumber"]) || `${origin.city}-${dest.city}`;
  const pickup = (origin.when || textField(row, ["pickupTimeUTC"])).slice(0, 10);
  const rate = money(row.bookItNowRate) ?? money(row.rate) ?? money(row.postedRate) ?? money(asRecord(row.fullLoadDetails).bookItNowRate);
  const weight = num(row.weight) ?? num(row.weightLbs) ?? num(asRecord(row.fullLoadDetails).weight);
  const miles = num(row.miles) ?? num(row.loadedMiles) ?? num(asRecord(row.fullLoadDetails).miles);
  const length = num(row.length) ?? num(row.lengthFt);
  return {
    id: `tt-${id}`,
    source: "Trucker Tools",
    sourceId: id,
    sourceUrl: `${LOADS_URL}?loadId=${encodeURIComponent(id)}`,
    sourceKind: "live",
    originCity: origin.city,
    originState: origin.state,
    destCity: dest.city,
    destState: dest.state,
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
}

function loadsFromBodies(bodies: string[]): TruckerToolsLoad[] {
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
    const rows = Array.isArray(root.data) ? root.data : [];
    for (const row of rows) {
      const record = asRecord(row);
      if (!record.loadId && !record.loadNumber) continue;
      const load = normalizeSearchLoad(row);
      if (!load || seen.has(load.id)) continue;
      seen.add(load.id);
      loads.push(load);
    }
  }
  return loads.slice(0, 80);
}

async function setPlaceMode(cdp: Cdp, sessionId: string, which: "origin" | "destination") {
  const index = which === "origin" ? 0 : 1;
  const opened = await evaluate<boolean>(
    cdp,
    sessionId,
    `(() => {
      const select = [...document.querySelectorAll(".MuiSelect-select")][${index}];
      if (!select) return false;
      select.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
      return true;
    })()`,
  );
  if (!opened) return false;
  await sleep(400);
  return evaluate<boolean>(
    cdp,
    sessionId,
    `(() => {
      const option = [...document.querySelectorAll("[role=option], .MuiMenuItem-root")].find((el) => (el.innerText || "").trim() === "Address");
      if (!option) return false;
      option.click();
      return true;
    })()`,
  );
}

async function typePlace(cdp: Cdp, sessionId: string, which: "origin" | "destination", value: string) {
  const payload = JSON.stringify({ which, value });
  return evaluate<boolean>(
    cdp,
    sessionId,
    `(() => {
      const { which, value } = ${payload};
      const inputs = [...document.querySelectorAll("input")].filter((el) => el.offsetParent !== null && !el.disabled && el.type === "text" && el.getBoundingClientRect().width > 180 && !/MM\\/DD/.test(el.placeholder || "") && !/equipment/i.test((el.parentElement && el.parentElement.innerText) || ""));
      const input = which === "origin" ? inputs[0] : inputs[inputs.length - 1];
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      input.focus();
      if (setter) setter.call(input, value.split(",")[0] || value);
      else input.value = value.split(",")[0] || value;
      input.dispatchEvent(new InputEvent("input", { bubbles: true, data: input.value, inputType: "insertText" }));
      return true;
    })()`,
  );
}

async function choosePlace(cdp: Cdp, sessionId: string, value: string) {
  const payload = JSON.stringify({ value });
  return evaluate<boolean>(
    cdp,
    sessionId,
    `(() => {
      const { value } = ${payload};
      const city = String(value).split(",")[0].trim().toLowerCase();
      const state = (String(value).split(",")[1] || "").trim().toLowerCase();
      const options = [...document.querySelectorAll("[role=option], .MuiAutocomplete-option")].filter((el) => el.offsetParent !== null || el.getClientRects().length);
      const match = options.find((el) => {
        const text = (el.innerText || "").toLowerCase();
        return text.includes(city) && (!state || text.includes(state)) && !/airport|pizza|road|avenue|street/i.test(text);
      }) || options.find((el) => (el.innerText || "").toLowerCase().includes(city));
      if (!match) return false;
      match.click();
      return true;
    })()`,
  );
}

async function setNumberField(cdp: Cdp, sessionId: string, label: string, value: string) {
  const payload = JSON.stringify({ label, value });
  return evaluate<boolean>(
    cdp,
    sessionId,
    `(() => {
      const { label, value } = ${payload};
      const input = [...document.querySelectorAll("input")].find((el) => el.offsetParent !== null && !el.disabled && new RegExp(label, "i").test((el.closest("div") && el.closest("div").innerText) || ""));
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      input.focus();
      if (setter) setter.call(input, value);
      else input.value = value;
      input.dispatchEvent(new InputEvent("input", { bubbles: true, data: value, inputType: "insertText" }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      input.blur();
      return true;
    })()`,
  );
}

async function chooseEquipment(cdp: Cdp, sessionId: string, label: string) {
  const payload = JSON.stringify({ label });
  const typed = await evaluate<boolean>(
    cdp,
    sessionId,
    `(() => {
      const { label } = ${payload};
      const input = [...document.querySelectorAll("input")].find((el) => el.offsetParent !== null && !el.disabled && /equipment/i.test((el.parentElement && el.parentElement.innerText) || ""));
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      input.focus();
      input.click();
      if (setter) setter.call(input, label);
      else input.value = label;
      input.dispatchEvent(new InputEvent("input", { bubbles: true, data: label, inputType: "insertText" }));
      return true;
    })()`,
  );
  if (!typed) return false;
  await sleep(700);
  return evaluate<boolean>(
    cdp,
    sessionId,
    `(() => {
      const { label } = ${payload};
      const options = [...document.querySelectorAll("[role=option], .MuiAutocomplete-option")];
      const match = options.find((el) => (el.innerText || "").trim().toLowerCase() === String(label).toLowerCase())
        || options.find((el) => (el.innerText || "").toLowerCase().includes(String(label).toLowerCase()));
      if (!match) return false;
      match.click();
      return true;
    })()`,
  );
}

async function clickNamed(cdp: Cdp, sessionId: string, label: string) {
  const payload = JSON.stringify({ label });
  return evaluate<boolean>(
    cdp,
    sessionId,
    `(() => {
      const { label } = ${payload};
      const visible = (el) => el && el.offsetParent !== null;
      const button = [...document.querySelectorAll("button")].find((el) => visible(el) && new RegExp(label, "i").test(el.innerText || ""));
      if (!button) return false;
      button.click();
      return true;
    })()`,
  );
}

async function fillPlace(cdp: Cdp, sessionId: string, which: "origin" | "destination", value: string) {
  if (!value) return false;
  if (!(await setPlaceMode(cdp, sessionId, which))) return false;
  await sleep(500);
  if (!(await typePlace(cdp, sessionId, which, value))) return false;
  await sleep(1600);
  return choosePlace(cdp, sessionId, value);
}

async function setDateRange(cdp: Cdp, sessionId: string, start: string, end: string) {
  if (!start && !end) return false;
  const opened = await evaluate<boolean>(
    cdp,
    sessionId,
    `(() => {
      const input = [...document.querySelectorAll("input")].find((el) => /MM\\/DD\\/YYYY/.test(el.placeholder || ""));
      if (!input) return false;
      input.click();
      input.focus();
      return true;
    })()`,
  );
  if (!opened) return false;
  await sleep(500);
  const payload = JSON.stringify({ start: start || end, end: end || start });
  return evaluate<boolean>(
    cdp,
    sessionId,
    `(() => {
      const { start, end } = ${payload};
      const months = ["January","February","March","April","May","June","July","August","September","October","November","December"];
      const clickDay = (iso) => {
        const [year, month, day] = iso.split("-").map(Number);
        const label = months[month - 1] + " " + year;
        for (let step = 0; step < 14; step += 1) {
          const heading = [...document.querySelectorAll("div, span, p")].map((el) => (el.innerText || "").trim()).find((text) => months.some((name) => text === name + " " + year) || text === label);
          if (heading === label || (heading && heading.includes(label))) break;
          const current = [...document.querySelectorAll("div, span, p")].map((el) => (el.innerText || "").trim()).find((text) => months.some((name) => text.startsWith(name + " ")));
          const currentIndex = current ? months.findIndex((name) => current.startsWith(name)) + Number(current.slice(-4)) * 12 : 0;
          const targetIndex = month - 1 + year * 12;
          const buttons = [...document.querySelectorAll("button")];
          const next = buttons.find((el) => /next month/i.test(el.getAttribute("aria-label") || ""));
          const prev = buttons.find((el) => /previous month/i.test(el.getAttribute("aria-label") || ""));
          if (targetIndex > currentIndex && next) next.click();
          else if (targetIndex < currentIndex && prev) prev.click();
          else break;
        }
        const dayButton = [...document.querySelectorAll("button")].find((el) => (el.innerText || "").trim() === String(day) && !el.disabled && el.offsetParent !== null);
        if (!dayButton) return false;
        dayButton.click();
        return true;
      };
      const startOk = clickDay(start);
      const endOk = clickDay(end);
      const ok = [...document.querySelectorAll("button")].find((el) => /^\\s*ok\\s*$/i.test(el.innerText || ""));
      if (ok) ok.click();
      return Boolean(startOk && endOk);
    })()`,
  );
}

async function syncLoads(cdp: Cdp, sessionId: string, params: TruckerToolsSearchParams) {
  setPhase("syncing", "Searching Trucker Tools with the current HaulDesk filters.");
  state().cdp?.bodies.splice(0);
  await cdp.send("Page.navigate", { url: LOADS_URL }, sessionId);
  await politeDelay();
  if (await stopIfBlocked(cdp, sessionId)) return;
  const snapshot = await pageSnapshot(cdp, sessionId);
  if (!snapshot.hasToken) {
    setPhase("failed", "The Trucker Tools session expired. Connect again to sign in. HaulDesk did not log in a second time.");
    state().loads = [];
    await stopBrowser();
    return;
  }

  const notes: string[] = [];
  if (!(await fillPlace(cdp, sessionId, "origin", params.origin))) {
    state().loads = [];
    setPhase("live", "Connected to Trucker Tools, but the Origin field could not be filled. No new Trucker Tools loads were added.");
    return;
  }
  await politeDelay();
  if (await stopIfBlocked(cdp, sessionId)) return;
  if (params.destination) {
    if (!(await fillPlace(cdp, sessionId, "destination", params.destination))) {
      notes.push("Destination could not be filled on Trucker Tools.");
    }
    await politeDelay();
    if (await stopIfBlocked(cdp, sessionId)) return;
  }
  if (params.dateStart || params.dateEnd) {
    const dated = await setDateRange(cdp, sessionId, params.dateStart || params.dateEnd, params.dateEnd || params.dateStart);
    if (!dated) notes.push("Trucker Tools date range stayed at the board default, and HaulDesk still applied the Date Range filter locally.");
    await politeDelay();
    if (await stopIfBlocked(cdp, sessionId)) return;
  }
  if (!params.equipmentAll && params.equipmentLabels.length) {
    for (const label of params.equipmentLabels) {
      if (!(await chooseEquipment(cdp, sessionId, label))) notes.push(`Trucker Tools equipment ${label} was not selected.`);
      await sleep(400);
    }
    await politeDelay();
    if (await stopIfBlocked(cdp, sessionId)) return;
  }
  await clickNamed(cdp, sessionId, "show advanced search");
  await politeDelay();
  if (await stopIfBlocked(cdp, sessionId)) return;
  if (params.origin) {
    await setNumberField(cdp, sessionId, "origin search radius", String(params.maxDeadhead));
    await politeDelay();
    if (await stopIfBlocked(cdp, sessionId)) return;
  }
  if (params.destination) {
    await setNumberField(cdp, sessionId, "destination search radius", String(params.destDeadhead));
    await politeDelay();
    if (await stopIfBlocked(cdp, sessionId)) return;
  }
  if (params.maxWeightLbs) {
    await setNumberField(cdp, sessionId, "max weight", String(params.maxWeightLbs));
    await politeDelay();
    if (await stopIfBlocked(cdp, sessionId)) return;
  }
  if (params.lengthFt) {
    await setNumberField(cdp, sessionId, "max length", String(params.lengthFt));
    await politeDelay();
    if (await stopIfBlocked(cdp, sessionId)) return;
  }
  if (params.equipmentLabels.some((label) => /hazmat/i.test(label))) {
    await evaluate(
      cdp,
      sessionId,
      `(() => {
        const input = [...document.querySelectorAll("input")].find((el) => el.offsetParent !== null && el.type === "checkbox" && /hazmat/i.test(el.value || el.parentElement && el.parentElement.innerText || ""));
        if (input && !input.checked) input.click();
        return Boolean(input);
      })()`,
    );
    await politeDelay();
    if (await stopIfBlocked(cdp, sessionId)) return;
  }

  state().cdp?.bodies.splice(0);
  const searched = await clickNamed(cdp, sessionId, "^\\s*search\\s*$");
  await politeDelay();
  if (await stopIfBlocked(cdp, sessionId)) return;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && !(state().cdp?.bodies.length)) await sleep(400);
  const loads = loadsFromBodies(state().cdp?.bodies ?? []);
  state().loads = loads;
  if (params.loadType !== "both") notes.push("Trucker Tools has no Full/Partial search field, so HaulDesk kept that filter local.");
  const extra = notes.length ? ` ${notes.join(" ")}` : "";
  if (!searched) {
    state().loads = [];
    setPhase("live", "Connected to Trucker Tools, but the Find Loads search form was not found. No new Trucker Tools loads were added.");
    return;
  }
  setPhase("live", loads.length ? `Trucker Tools search returned ${loads.length} loads.${extra}` : `Trucker Tools search returned no readable loads.${extra}`);
}

async function finishLogin(cdp: Cdp, sessionId: string) {
  let snapshot = await pageSnapshot(cdp, sessionId);
  if (await stopIfBlocked(cdp, sessionId)) return;
  if (isTwoFactor(snapshot)) {
    setPhase("needs_2fa", "Trucker Tools needs a verification code to finish signing in.", true);
    const code = await waitForCode();
    if (!code) {
      setPhase("failed", "Trucker Tools verification timed out. No Trucker Tools loads were added.");
      await stopBrowser();
      return;
    }
    setPhase("connecting", "Submitting the Trucker Tools verification code.");
    await fillCode(cdp, sessionId, code);
    await politeDelay();
    if (await stopIfBlocked(cdp, sessionId)) return;
    snapshot = await pageSnapshot(cdp, sessionId);
    if (isTwoFactor(snapshot) && !snapshot.hasToken) {
      setPhase("failed", "Trucker Tools did not accept that verification code. Connect again to retry.");
      await stopBrowser();
      return;
    }
  }

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    snapshot = await pageSnapshot(cdp, sessionId);
    if (pageHost(snapshot.href) === "bookaload.truckertools.com" && snapshot.hasToken) break;
    if (isLoginFailure(snapshot.text)) break;
    await sleep(500);
  }
  if (await stopIfBlocked(cdp, sessionId)) return;
  snapshot = await pageSnapshot(cdp, sessionId);
  if (isLoginFailure(snapshot.text)) {
    setPhase("failed", `${loginFailureText(snapshot.text)} No Trucker Tools loads were added.`);
    await stopBrowser();
    return;
  }
  const signedIn = pageHost(snapshot.href) === "bookaload.truckertools.com" && snapshot.hasToken && !isChallenge(snapshot);
  if (!signedIn) {
    setPhase("failed", "Trucker Tools login did not finish. No Trucker Tools loads were added.");
    await stopBrowser();
    return;
  }
  state().loads = [];
  setPhase("live", "Connected to Trucker Tools. The session is on standby until Scout Live Loads.");
}

function jobCurrent(jobId: number) {
  return state().jobId === jobId;
}

async function runLogin(email: string, password: string, jobId: number) {
  if (!jobCurrent(jobId)) {
    setPhase("failed", "Trucker Tools login did not start. Connect again.");
    return;
  }
  setPhase("connecting", "Signing in to Trucker Tools.");
  let secretEmail = email;
  let secretPassword = password;
  try {
    const chrome = await findChrome();
    if (!chrome) {
      setPhase("blocked", "No browser is available in this runtime, so HaulDesk cannot open the Trucker Tools login. No Trucker Tools loads were added.");
      return;
    }
    const { cdp, sessionId } = await launchBrowser();
    if (!jobCurrent(jobId)) return;
    await cdp.send("Page.navigate", { url: LOGIN_URL }, sessionId);
    await politeDelay();
    if (!jobCurrent(jobId)) return;
    if (await stopIfBlocked(cdp, sessionId)) return;
    if (!(await loginFormReady(cdp, sessionId))) {
      await politeDelay();
      if (!jobCurrent(jobId)) return;
      if (await stopIfBlocked(cdp, sessionId)) return;
    }
    if (!(await loginFormReady(cdp, sessionId))) {
      setPhase("blocked", "The Trucker Tools login form did not appear. No Trucker Tools loads were added.");
      await stopBrowser();
      return;
    }
    let snapshot = await pageSnapshot(cdp, sessionId);
    if (!ALLOWED_HOSTS.has(pageHost(snapshot.href))) {
      setPhase("blocked", "Trucker Tools redirected the login away from the expected sign-in pages. No Trucker Tools loads were added.");
      await stopBrowser();
      return;
    }
    await fillLogin(cdp, sessionId, secretEmail, secretPassword);
    secretPassword = "";
    secretEmail = "";
    await politeDelay();
    if (!jobCurrent(jobId)) return;
    if (await stopIfBlocked(cdp, sessionId)) return;
    snapshot = await pageSnapshot(cdp, sessionId);
    if (isLoginFailure(snapshot.text)) {
      setPhase("failed", `${loginFailureText(snapshot.text)} No Trucker Tools loads were added.`);
      await stopBrowser();
      return;
    }
    if (!jobCurrent(jobId)) return;
    await finishLogin(cdp, sessionId);
  } catch (error) {
    if (!jobCurrent(jobId)) return;
    const message = error instanceof Error ? error.message : "Trucker Tools login failed";
    if (state().phase === "blocked" || state().phase === "live" || state().phase === "needs_2fa") return;
    if (message === "NO_BROWSER") {
      setPhase("blocked", "No browser is available in this runtime, so HaulDesk cannot open the Trucker Tools login. No Trucker Tools loads were added.");
    } else {
      setPhase("failed", "Trucker Tools login failed before any loads were added.");
    }
    await stopBrowser();
  } finally {
    secretPassword = "";
    secretEmail = "";
  }
}

async function runRefresh(jobId: number, params: TruckerToolsSearchParams) {
  if (!jobCurrent(jobId)) return;
  const current = state();
  if (!current.cdp || !current.sessionId || !current.browser) {
    setPhase("failed", "The Trucker Tools session is no longer in memory. Connect again to sign in.");
    current.loads = [];
    return;
  }
  try {
    await syncLoads(current.cdp, current.sessionId, params);
  } catch {
    if (state().browser) setPhase("live", "Trucker Tools search failed. The signed-in session is still on standby and no new loads were added.");
    else setPhase("failed", "Trucker Tools search failed. Connect again to sign in.");
  }
}

function recentAttempts() {
  const current = state();
  const cutoff = Date.now() - 15 * 60_000;
  current.attempts = current.attempts.filter((at) => at > cutoff);
  return current.attempts;
}

export async function startTruckerToolsLogin(email: string, password: string) {
  const current = state();
  if (current.phase === "connecting" || current.phase === "syncing" || current.phase === "needs_2fa") {
    return truckerToolsSessionStatus();
  }
  if (recentAttempts().length >= 8) {
    setPhase("failed", "Too many Trucker Tools login attempts. Wait a few minutes and try again.");
    return truckerToolsSessionStatus();
  }
  current.attempts.push(Date.now());
  current.loads = [];
  current.jobId += 1;
  const jobId = current.jobId;
  setPhase("connecting", "Signing in to Trucker Tools.");
  current.job = runLogin(email, password, jobId).finally(() => {
    if (state().jobId === jobId) state().job = null;
  });
  return truckerToolsSessionStatus();
}

export async function submitTruckerToolsCode(code: string) {
  const current = state();
  if (current.phase !== "needs_2fa") return truckerToolsSessionStatus();
  const waiter = current.codeWaiters.shift();
  if (waiter) waiter(code);
  else current.pendingCode = code;
  setPhase("connecting", "Submitting the Trucker Tools verification code.");
  return truckerToolsSessionStatus();
}

export async function refreshTruckerToolsSession(params: TruckerToolsSearchParams) {
  const current = state();
  if (current.phase === "connecting" || current.phase === "syncing" || current.phase === "needs_2fa") {
    return truckerToolsSessionStatus();
  }
  if (current.phase !== "live") return truckerToolsSessionStatus();
  setPhase("syncing", "Searching Trucker Tools with the current HaulDesk filters.");
  current.jobId += 1;
  const jobId = current.jobId;
  current.job = runRefresh(jobId, params).finally(() => {
    if (state().jobId === jobId) state().job = null;
  });
  return truckerToolsSessionStatus();
}

export async function disconnectTruckerToolsSession() {
  const current = state();
  current.loads = [];
  current.job = null;
  current.jobId += 1;
  await stopBrowser();
  setPhase("idle", "Trucker Tools is disconnected.");
  return truckerToolsSessionStatus();
}
