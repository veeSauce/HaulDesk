import { currentViewer } from "@/lib/viewer";
import { playwrightAvailable } from "@/lib/playwright-engine/detect";
import { captureFailureScreenshot, failureScreenshotAvailable } from "@/lib/playwright-engine/diagnostics";
import { fillLoginForm, fillVerificationCode, readLoginSnapshot, waitForCode, waitForLoginTransition } from "@/lib/playwright-engine/login";
import { closeBoard, hostOf, launchBoard, saveBoardSession, savedSessionExists, currentHandle } from "@/lib/playwright-engine/runtime";
import { connectionLabel, type BoardPhase } from "@/lib/playwright-engine/twofa";
import {
  applyTruckerToolsFilters,
  closedTruckerToolsLoads,
  loadsFromTruckerToolsBodies,
  loadsFromTruckerToolsPage,
  type TruckerToolsLoad,
  type TruckerToolsSearchParams,
} from "@/lib/playwright-engine/boards/trucker-tools";

export type { TruckerToolsLoad, TruckerToolsSearchParams };

export type TruckerToolsPhase = BoardPhase;

export type TruckerToolsPublic = {
  phase: TruckerToolsPhase;
  pill: string;
  note: string;
  loadCount: number;
  needsCode: boolean;
  connected: boolean;
  busy: boolean;
  browserAvailable: boolean;
  connectionLabel: "Live" | "Session Expired" | "Not Connected";
  screenshotAvailable: boolean;
  updatedAt: string;
};

type SessionState = {
  phase: TruckerToolsPhase;
  note: string;
  loads: TruckerToolsLoad[];
  needsCode: boolean;
  updatedAt: string;
  pendingCode: string;
  codeWaiters: Array<(code: string) => void>;
  job: Promise<void> | null;
  jobId: number;
  attempts: number[];
  bodies: string[];
};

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
    pendingCode: "",
    codeWaiters: [],
    job: null,
    jobId: 0,
    attempts: [],
    bodies: [],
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
  if (phase === "needs_2fa") return "Trucker Tools: Enter 2FA Code";
  if (phase === "live") return "Trucker Tools: Live";
  if (phase === "expired") return "Trucker Tools: Session Expired";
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
  const connected = current.phase === "live" || current.phase === "syncing";
  return {
    phase: current.phase,
    pill: pillFor(current.phase),
    note: current.note,
    loadCount: current.phase === "live" ? current.loads.length : 0,
    needsCode: current.needsCode,
    connected,
    busy: current.phase === "connecting" || current.phase === "syncing",
    browserAvailable: false,
    connectionLabel: connectionLabel(current.phase, connected),
    screenshotAvailable: false,
    updatedAt: current.updatedAt,
  };
}

function attachNetwork(page: import("playwright").Page) {
  const current = state();
  current.bodies = [];
  page.on("response", async (response) => {
    const status = response.status();
    const url = response.url();
    if ((status === 403 || status === 429) && /truckertools\.com/i.test(url)) {
      setPhase("blocked", status === 429
        ? "Trucker Tools returned a rate limit (HTTP 429). HaulDesk stopped and did not retry. No Trucker Tools loads were added."
        : "Trucker Tools blocked the request (HTTP 403). HaulDesk stopped and did not retry. No Trucker Tools loads were added.");
    }
    if (!/\/loads\/search/i.test(url) && !(response.headers()["content-type"] || "").includes("json")) return;
    try {
      const body = await response.text();
      if (body && body.length < 2_000_000) {
        current.bodies.push(body);
        if (current.bodies.length > 40) current.bodies.shift();
      }
    } catch {
      // body may already be gone
    }
  });
}

async function restoreIfNeeded() {
  const current = state();
  if (current.phase !== "idle") return;
  if (!(await savedSessionExists("truckertools"))) return;
  if (!(await playwrightAvailable())) return;
  try {
    const handle = await launchBoard("truckertools");
    attachNetwork(handle.page);
    await handle.page.goto(LOADS_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
    const snapshot = await readLoginSnapshot(handle.page);
    if (snapshot.challenge) {
      setPhase("blocked", "Trucker Tools showed an anti-bot challenge. HaulDesk stopped and did not try to bypass it.");
      await captureFailureScreenshot(handle.page, "truckertools", state().note);
      return;
    }
    const token = await handle.page.evaluate(() => Boolean(localStorage.getItem("token"))).catch(() => false);
    if (!token || snapshot.hasPassword || /login/i.test(snapshot.href)) {
      setPhase("expired", "Trucker Tools session expired. Connect again to sign in.");
      return;
    }
    setPhase("live", "Connected to Trucker Tools. The saved session is on standby until Scout Live Loads.");
  } catch {
    setPhase("expired", "Trucker Tools session expired. Connect again to sign in.");
  }
}

export async function truckerToolsSessionStatus(): Promise<TruckerToolsPublic> {
  await restoreIfNeeded();
  const status = truckerToolsSessionPublic();
  status.browserAvailable = await playwrightAvailable();
  status.screenshotAvailable = await failureScreenshotAvailable("truckertools");
  return status;
}

async function truckerToolsSignedIn(page: import("playwright").Page, snapshot: { href: string; challenge: boolean }) {
  const token = await page.evaluate(() => Boolean(localStorage.getItem("token"))).catch(() => false);
  return hostOf(snapshot.href) === "bookaload.truckertools.com" && token && !snapshot.challenge;
}

async function finishLogin(page: import("playwright").Page) {
  let snapshot = await waitForLoginTransition(page, {
    timeoutMs: 8000,
    isSignedIn: (current) => truckerToolsSignedIn(page, current),
  });
  if (snapshot.challenge) {
    setPhase("blocked", "Trucker Tools showed an anti-bot challenge. HaulDesk stopped and did not try to bypass it. No Trucker Tools loads were added.");
    await captureFailureScreenshot(page, "truckertools", state().note);
    await closeBoard("truckertools");
    return;
  }
  if (await truckerToolsSignedIn(page, snapshot)) {
    await saveBoardSession("truckertools");
    state().loads = [];
    setPhase("live", "Connected to Trucker Tools. The session is on standby until Scout Live Loads.");
    return;
  }
  if (snapshot.loginFailure) {
    setPhase("failed", "Trucker Tools rejected the email or password. No Trucker Tools loads were added.");
    await captureFailureScreenshot(page, "truckertools", state().note);
    await closeBoard("truckertools");
    return;
  }
  if (snapshot.twoFactor) {
    setPhase("needs_2fa", "Trucker Tools needs a verification code to finish signing in.", true);
    await captureFailureScreenshot(page, "truckertools", state().note);
    const code = await waitForCode(state());
    if (!code) {
      setPhase("failed", "Trucker Tools verification timed out. No Trucker Tools loads were added.");
      await captureFailureScreenshot(page, "truckertools", state().note);
      await closeBoard("truckertools");
      return;
    }
    setPhase("connecting", "Submitting the Trucker Tools verification code.");
    await fillVerificationCode(page, code);
    snapshot = await waitForLoginTransition(page, {
      timeoutMs: 15000,
      isSignedIn: (current) => truckerToolsSignedIn(page, current),
    });
    if (snapshot.twoFactor && !(await truckerToolsSignedIn(page, snapshot))) {
      setPhase("failed", "Trucker Tools did not accept that verification code. Connect again to retry.");
      await captureFailureScreenshot(page, "truckertools", state().note);
      await closeBoard("truckertools");
      return;
    }
  }
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    snapshot = await readLoginSnapshot(page);
    if (await truckerToolsSignedIn(page, snapshot)) break;
    if (snapshot.loginFailure) break;
    await page.waitForTimeout(500);
  }
  snapshot = await readLoginSnapshot(page);
  if (snapshot.loginFailure) {
    setPhase("failed", "Trucker Tools rejected the email or password. No Trucker Tools loads were added.");
    await captureFailureScreenshot(page, "truckertools", state().note);
    await closeBoard("truckertools");
    return;
  }
  if (!(await truckerToolsSignedIn(page, snapshot))) {
    setPhase("failed", "Trucker Tools login did not finish. No Trucker Tools loads were added.");
    await captureFailureScreenshot(page, "truckertools", state().note);
    await closeBoard("truckertools");
    return;
  }
  await saveBoardSession("truckertools");
  state().loads = [];
  setPhase("live", "Connected to Trucker Tools. The session is on standby until Scout Live Loads.");
}

async function runLogin(email: string, password: string, jobId: number) {
  if (state().jobId !== jobId) return;
  setPhase("connecting", "Signing in to Trucker Tools.");
  let secretEmail = email;
  let secretPassword = password;
  try {
    if (!(await playwrightAvailable())) {
      setPhase("blocked", "No browser is available in this runtime, so HaulDesk cannot open the Trucker Tools login. No Trucker Tools loads were added.");
      return;
    }
    const handle = await launchBoard("truckertools");
    attachNetwork(handle.page);
    await handle.page.goto(LOGIN_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
    const ready = await readLoginSnapshot(handle.page);
    if (ready.challenge) {
      setPhase("blocked", "Trucker Tools showed an anti-bot challenge. HaulDesk stopped and did not try to bypass it. No Trucker Tools loads were added.");
      await captureFailureScreenshot(handle.page, "truckertools", state().note);
      await closeBoard("truckertools");
      return;
    }
    await fillLoginForm(handle.page, secretEmail, secretPassword);
    secretPassword = "";
    secretEmail = "";
    await finishLogin(handle.page);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Trucker Tools login failed";
    if (state().phase === "blocked" || state().phase === "live" || state().phase === "needs_2fa") return;
    setPhase(message === "NO_BROWSER" ? "blocked" : "failed", message === "NO_BROWSER"
      ? "No browser is available in this runtime, so HaulDesk cannot open the Trucker Tools login. No Trucker Tools loads were added."
      : "Trucker Tools login failed before any loads were added.");
    await captureFailureScreenshot(currentHandle("truckertools")?.page ?? null, "truckertools", state().note);
    await closeBoard("truckertools");
  } finally {
    secretPassword = "";
    secretEmail = "";
  }
}

async function runRefresh(jobId: number, params: TruckerToolsSearchParams) {
  if (state().jobId !== jobId) return;
  try {
    const handle = await launchBoard("truckertools");
    attachNetwork(handle.page);
    await handle.page.goto(LOADS_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
    const snapshot = await readLoginSnapshot(handle.page);
    if (snapshot.challenge) {
      state().loads = [];
      setPhase("blocked", "Trucker Tools showed an anti-bot challenge. HaulDesk stopped and did not try to bypass it. No Trucker Tools loads were added.");
      await captureFailureScreenshot(handle.page, "truckertools", state().note);
      return;
    }
    const token = await handle.page.evaluate(() => Boolean(localStorage.getItem("token"))).catch(() => false);
    if (!token || snapshot.hasPassword) {
      state().loads = [];
      setPhase("expired", "Trucker Tools session expired. Connect again to sign in. HaulDesk returned 0 Trucker Tools loads.");
      await captureFailureScreenshot(handle.page, "truckertools", state().note);
      return;
    }
    setPhase("syncing", "Searching Trucker Tools with the current HaulDesk filters.");
    state().bodies = [];
    const applied = await applyTruckerToolsFilters(handle.page, params, () => {
      state().bodies = [];
    });
    if (!applied.ok) {
      state().loads = [];
      setPhase("live", `Trucker Tools error: ${applied.reason} HaulDesk returned 0 loads from Trucker Tools and did not fall back to unfiltered freight.`);
      await captureFailureScreenshot(handle.page, "truckertools", state().note);
      return;
    }
    await handle.page.waitForTimeout(2500);
    const parsed = loadsFromTruckerToolsBodies(state().bodies);
    const pageLoads = parsed.length ? parsed : await loadsFromTruckerToolsPage(handle.page);
    state().loads = closedTruckerToolsLoads(true, pageLoads);
    const extra = params.loadType !== "both" ? " Trucker Tools has no Full/Partial search field, so HaulDesk kept that filter local." : "";
    setPhase("live", state().loads.length ? `Trucker Tools search returned ${state().loads.length} loads.${extra}` : `Trucker Tools search returned no readable loads.${extra}`);
    await saveBoardSession("truckertools");
  } catch {
    state().loads = [];
    setPhase("live", "Trucker Tools error: search failed. HaulDesk returned 0 loads from Trucker Tools and did not fall back to unfiltered freight.");
    await captureFailureScreenshot(currentHandle("truckertools")?.page ?? null, "truckertools", state().note);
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
  current.codeWaiters.splice(0).forEach((resolve) => resolve(""));
  await closeBoard("truckertools", true);
  setPhase("idle", "Trucker Tools is disconnected.");
  return truckerToolsSessionStatus();
}
