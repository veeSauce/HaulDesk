import { currentViewer } from "@/lib/viewer";
import { playwrightAvailable } from "@/lib/playwright-engine/detect";
import { captureFailureScreenshot, failureScreenshotAvailable } from "@/lib/playwright-engine/diagnostics";
import { fillLoginForm, fillVerificationCode, readLoginSnapshot, waitForCode, waitForLoginTransition } from "@/lib/playwright-engine/login";
import { closeBoard, hostOf, launchBoard, saveBoardSession, savedSessionExists } from "@/lib/playwright-engine/runtime";
import { connectionLabel, type BoardPhase } from "@/lib/playwright-engine/twofa";
import {
  applyTruckSmarterFilters,
  closedTruckSmarterLoads,
  loadsFromTruckSmarterBodies,
  loadsFromTruckSmarterPage,
  type TruckSmarterLoad,
  type TruckSmarterSearchParams,
} from "@/lib/playwright-engine/boards/trucksmarter";

export type { TruckSmarterLoad, TruckSmarterSearchParams };

export type TruckSmarterPublic = {
  phase: BoardPhase;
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
  phase: BoardPhase;
  note: string;
  loads: TruckSmarterLoad[];
  needsCode: boolean;
  updatedAt: string;
  pendingCode: string;
  codeWaiters: Array<(code: string) => void>;
  job: Promise<void> | null;
  jobId: number;
  attempts: number[];
  bodies: string[];
};

const memory = globalThis as unknown as { truckSmarterSessions?: Map<string, SessionState> };
const LOGIN_URL = "https://app.trucksmarter.com/login";
const BOARD_URL = "https://app.trucksmarter.com/";

function nowIso() {
  return new Date().toISOString();
}

function emptyState(): SessionState {
  return {
    phase: "idle",
    note: "TruckSmarter is not connected.",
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
  memory.truckSmarterSessions ??= new Map();
  const existing = memory.truckSmarterSessions.get(owner);
  if (existing) return existing;
  const created = emptyState();
  memory.truckSmarterSessions.set(owner, created);
  return created;
}

function setPhase(phase: BoardPhase, note: string, needsCode = false) {
  const current = state();
  current.phase = phase;
  current.note = note;
  current.needsCode = needsCode;
  current.updatedAt = nowIso();
}

function pillFor(phase: BoardPhase) {
  if (phase === "connecting") return "TruckSmarter: Connecting…";
  if (phase === "syncing") return "TruckSmarter: Searching…";
  if (phase === "needs_2fa") return "TruckSmarter: Enter 2FA Code";
  if (phase === "live") return "TruckSmarter: Live";
  if (phase === "expired") return "TruckSmarter: Session Expired";
  if (phase === "blocked") return "TruckSmarter: Login blocked";
  if (phase === "failed") return "TruckSmarter: Auth Failed";
  return "TruckSmarter: Not Connected";
}

export function truckSmarterSessionLoads() {
  const phase = state().phase;
  return phase === "live" || phase === "syncing" ? state().loads.map((load) => ({ ...load })) : [];
}

export function truckSmarterSessionPublic(): TruckSmarterPublic {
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

async function restoreIfNeeded() {
  const current = state();
  if (current.phase !== "idle") return;
  if (!(await savedSessionExists("trucksmarter"))) return;
  if (!(await playwrightAvailable())) return;
  try {
    const handle = await launchBoard("trucksmarter");
    await handle.page.goto(BOARD_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
    const snapshot = await readLoginSnapshot(handle.page);
    if (snapshot.challenge) {
      setPhase("blocked", "TruckSmarter showed an anti-bot challenge. HaulDesk stopped and did not try to bypass it.");
      await captureFailureScreenshot(handle.page, "trucksmarter", state().note);
      return;
    }
    if (/login|signup/i.test(snapshot.href) || snapshot.hasPassword) {
      setPhase("expired", "TruckSmarter session expired. Connect again to sign in.");
      return;
    }
    setPhase("live", "Connected to TruckSmarter. The saved session is on standby until Scout Live Loads.");
  } catch {
    setPhase("expired", "TruckSmarter session expired. Connect again to sign in.");
  }
}

export async function truckSmarterSessionStatus(): Promise<TruckSmarterPublic> {
  await restoreIfNeeded();
  const status = truckSmarterSessionPublic();
  status.browserAvailable = await playwrightAvailable();
  status.screenshotAvailable = await failureScreenshotAvailable("trucksmarter");
  return status;
}

function attachNetwork(page: import("playwright").Page) {
  const current = state();
  current.bodies = [];
  page.on("response", async (response) => {
    const status = response.status();
    const url = response.url();
    if ((status === 403 || status === 429) && /trucksmarter\.com/i.test(url)) {
      setPhase("blocked", status === 429
        ? "TruckSmarter returned a rate limit (HTTP 429). HaulDesk stopped and did not retry. No TruckSmarter loads were added."
        : "TruckSmarter blocked the request (HTTP 403). HaulDesk stopped and did not retry. No TruckSmarter loads were added.");
    }
    const type = response.headers()["content-type"] || "";
    if (!type.includes("json") && !/load|search/i.test(url)) return;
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

function truckSmarterSignedIn(snapshot: { href: string; hasPassword: boolean }) {
  return /(^|\.)app\.trucksmarter\.com$/.test(hostOf(snapshot.href)) && !snapshot.hasPassword && !/\/login/i.test(snapshot.href);
}

async function finishLogin(page: import("playwright").Page) {
  let snapshot = await waitForLoginTransition(page, {
    timeoutMs: 8000,
    isSignedIn: truckSmarterSignedIn,
  });
  if (snapshot.challenge) {
    setPhase("blocked", "TruckSmarter showed an anti-bot challenge. HaulDesk stopped and did not try to bypass it. No TruckSmarter loads were added.");
    await captureFailureScreenshot(page, "trucksmarter", state().note);
    await closeBoard("trucksmarter");
    return;
  }
  if (truckSmarterSignedIn(snapshot)) {
    await saveBoardSession("trucksmarter");
    state().loads = [];
    setPhase("live", "Connected to TruckSmarter. The session is on standby until Scout Live Loads.");
    return;
  }
  if (snapshot.loginFailure) {
    setPhase("failed", "TruckSmarter rejected the email or password. No TruckSmarter loads were added.");
    await captureFailureScreenshot(page, "trucksmarter", state().note);
    await closeBoard("trucksmarter");
    return;
  }
  if (snapshot.twoFactor) {
    setPhase("needs_2fa", "TruckSmarter needs a verification code to finish signing in.", true);
    await captureFailureScreenshot(page, "trucksmarter", state().note);
    const code = await waitForCode(state());
    if (!code) {
      setPhase("failed", "TruckSmarter verification timed out. No TruckSmarter loads were added.");
      await captureFailureScreenshot(page, "trucksmarter", state().note);
      await closeBoard("trucksmarter");
      return;
    }
    setPhase("connecting", "Submitting the TruckSmarter verification code.");
    await fillVerificationCode(page, code);
    snapshot = await waitForLoginTransition(page, {
      timeoutMs: 8000,
      isSignedIn: truckSmarterSignedIn,
    });
    if (snapshot.twoFactor && !truckSmarterSignedIn(snapshot)) {
      setPhase("failed", "TruckSmarter did not accept that verification code. Connect again to retry.");
      await captureFailureScreenshot(page, "trucksmarter", state().note);
      await closeBoard("trucksmarter");
      return;
    }
  }
  snapshot = await readLoginSnapshot(page);
  if (snapshot.loginFailure) {
    setPhase("failed", "TruckSmarter rejected the email or password. No TruckSmarter loads were added.");
    await captureFailureScreenshot(page, "trucksmarter", state().note);
    await closeBoard("trucksmarter");
    return;
  }
  if (!truckSmarterSignedIn(snapshot)) {
    setPhase("failed", "TruckSmarter login did not finish. No TruckSmarter loads were added.");
    await captureFailureScreenshot(page, "trucksmarter", state().note);
    await closeBoard("trucksmarter");
    return;
  }
  await saveBoardSession("trucksmarter");
  state().loads = [];
  setPhase("live", "Connected to TruckSmarter. The session is on standby until Scout Live Loads.");
}

async function runLogin(email: string, password: string, jobId: number) {
  if (state().jobId !== jobId) return;
  setPhase("connecting", "Signing in to TruckSmarter.");
  let secretEmail = email;
  let secretPassword = password;
  try {
    if (!(await playwrightAvailable())) {
      setPhase("blocked", "No browser is available in this runtime, so HaulDesk cannot open the TruckSmarter login. No TruckSmarter loads were added.");
      return;
    }
    const handle = await launchBoard("trucksmarter");
    attachNetwork(handle.page);
    await handle.page.goto(LOGIN_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
    const ready = await readLoginSnapshot(handle.page);
    if (ready.challenge) {
      setPhase("blocked", "TruckSmarter showed an anti-bot challenge. HaulDesk stopped and did not try to bypass it. No TruckSmarter loads were added.");
      await captureFailureScreenshot(handle.page, "trucksmarter", state().note);
      await closeBoard("trucksmarter");
      return;
    }
    await fillLoginForm(handle.page, secretEmail, secretPassword);
    secretPassword = "";
    secretEmail = "";
    await finishLogin(handle.page);
  } catch (error) {
    const message = error instanceof Error ? error.message : "TruckSmarter login failed";
    if (state().phase === "blocked" || state().phase === "live" || state().phase === "needs_2fa") return;
    setPhase(message === "NO_BROWSER" ? "blocked" : "failed", message === "NO_BROWSER"
      ? "No browser is available in this runtime, so HaulDesk cannot open the TruckSmarter login. No TruckSmarter loads were added."
      : "TruckSmarter login failed before any loads were added.");
    const handlePage = (await import("@/lib/playwright-engine/runtime")).currentHandle("trucksmarter")?.page ?? null;
    await captureFailureScreenshot(handlePage, "trucksmarter", state().note);
    await closeBoard("trucksmarter");
  } finally {
    secretPassword = "";
    secretEmail = "";
  }
}

async function runRefresh(jobId: number, params: TruckSmarterSearchParams) {
  if (state().jobId !== jobId) return;
  try {
    const handle = await launchBoard("trucksmarter");
    attachNetwork(handle.page);
    await handle.page.goto(BOARD_URL, { waitUntil: "domcontentloaded", timeout: 30000 });
    const snapshot = await readLoginSnapshot(handle.page);
    if (snapshot.challenge) {
      state().loads = [];
      setPhase("blocked", "TruckSmarter showed an anti-bot challenge. HaulDesk stopped and did not try to bypass it. No TruckSmarter loads were added.");
      await captureFailureScreenshot(handle.page, "trucksmarter", state().note);
      return;
    }
    if (/login|signup/i.test(snapshot.href) || snapshot.hasPassword) {
      state().loads = [];
      setPhase("expired", "TruckSmarter session expired. Connect again to sign in. HaulDesk returned 0 TruckSmarter loads.");
      await captureFailureScreenshot(handle.page, "trucksmarter", state().note);
      return;
    }
    setPhase("syncing", "Searching TruckSmarter with the current HaulDesk filters.");
    state().bodies = [];
    const applied = await applyTruckSmarterFilters(handle.page, params, () => {
      state().bodies = [];
    });
    if (!applied.ok) {
      state().loads = [];
      setPhase("live", `TruckSmarter error: ${applied.reason} HaulDesk returned 0 loads from TruckSmarter and did not fall back to unfiltered freight.`);
      await captureFailureScreenshot(handle.page, "trucksmarter", state().note);
      return;
    }
    await handle.page.waitForTimeout(2500);
    const parsed = loadsFromTruckSmarterBodies(state().bodies);
    const pageLoads = parsed.length ? parsed : await loadsFromTruckSmarterPage(handle.page);
    state().loads = closedTruckSmarterLoads(true, pageLoads);
    setPhase("live", state().loads.length ? `TruckSmarter search returned ${state().loads.length} loads.` : "TruckSmarter search returned no readable loads.");
    await saveBoardSession("trucksmarter");
  } catch {
    state().loads = [];
    setPhase("live", "TruckSmarter error: search failed. HaulDesk returned 0 loads from TruckSmarter and did not fall back to unfiltered freight.");
    const page = (await import("@/lib/playwright-engine/runtime")).currentHandle("trucksmarter")?.page ?? null;
    await captureFailureScreenshot(page, "trucksmarter", state().note);
  }
}

function recentAttempts() {
  const current = state();
  const cutoff = Date.now() - 15 * 60_000;
  current.attempts = current.attempts.filter((at) => at > cutoff);
  return current.attempts;
}

export async function startTruckSmarterLogin(email: string, password: string) {
  const current = state();
  if (current.phase === "connecting" || current.phase === "syncing" || current.phase === "needs_2fa") {
    return truckSmarterSessionStatus();
  }
  if (recentAttempts().length >= 8) {
    setPhase("failed", "Too many TruckSmarter login attempts. Wait a few minutes and try again.");
    return truckSmarterSessionStatus();
  }
  current.attempts.push(Date.now());
  current.loads = [];
  current.jobId += 1;
  const jobId = current.jobId;
  setPhase("connecting", "Signing in to TruckSmarter.");
  current.job = runLogin(email, password, jobId).finally(() => {
    if (state().jobId === jobId) state().job = null;
  });
  return truckSmarterSessionStatus();
}

export async function submitTruckSmarterCode(code: string) {
  const current = state();
  if (current.phase !== "needs_2fa") return truckSmarterSessionStatus();
  const waiter = current.codeWaiters.shift();
  if (waiter) waiter(code);
  else current.pendingCode = code;
  setPhase("connecting", "Submitting the TruckSmarter verification code.");
  return truckSmarterSessionStatus();
}

export async function refreshTruckSmarterSession(params: TruckSmarterSearchParams) {
  const current = state();
  if (current.phase === "connecting" || current.phase === "syncing" || current.phase === "needs_2fa") {
    return truckSmarterSessionStatus();
  }
  if (current.phase !== "live") return truckSmarterSessionStatus();
  setPhase("syncing", "Searching TruckSmarter with the current HaulDesk filters.");
  current.jobId += 1;
  const jobId = current.jobId;
  current.job = runRefresh(jobId, params).finally(() => {
    if (state().jobId === jobId) state().job = null;
  });
  return truckSmarterSessionStatus();
}

export async function disconnectTruckSmarterSession() {
  const current = state();
  current.loads = [];
  current.job = null;
  current.jobId += 1;
  current.codeWaiters.splice(0).forEach((resolve) => resolve(""));
  await closeBoard("trucksmarter", true);
  setPhase("idle", "TruckSmarter is disconnected.");
  return truckSmarterSessionStatus();
}
