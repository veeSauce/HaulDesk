import { currentViewer } from "@/lib/viewer";
import type { DatRawLoad } from "@/lib/dat";
import { playwrightAvailable } from "@/lib/playwright-engine/detect";
import { captureFailureScreenshot, failureScreenshotAvailable } from "@/lib/playwright-engine/diagnostics";
import { fillLoginForm, fillVerificationCode, readLoginSnapshot, waitForCode, waitForLoginTransition } from "@/lib/playwright-engine/login";
import { closeBoard, currentHandle, hostOf, launchBoard, saveBoardSession, savedSessionExists } from "@/lib/playwright-engine/runtime";
import { connectionLabel, type BoardPhase } from "@/lib/playwright-engine/twofa";
import {
  applyDatOneFilters,
  closedDatLoads,
  loadsFromDatBodies,
  loadsFromDatTable,
  type DatSearchParams,
} from "@/lib/playwright-engine/boards/dat-one";

export type { DatSearchParams };

export type DatSessionPhase = BoardPhase;

export type DatSessionPublic = {
  phase: DatSessionPhase;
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
  phase: DatSessionPhase;
  note: string;
  loads: DatRawLoad[];
  needsCode: boolean;
  updatedAt: string;
  pendingCode: string;
  codeWaiters: Array<(code: string) => void>;
  job: Promise<void> | null;
  jobId: number;
  attempts: number[];
  bodies: string[];
};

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

function pillFor(phase: DatSessionPhase): string {
  if (phase === "connecting") return "DAT One: Connecting…";
  if (phase === "syncing") return "DAT One: Searching…";
  if (phase === "needs_2fa") return "DAT One: Enter 2FA Code";
  if (phase === "live") return "DAT One: Live";
  if (phase === "expired") return "DAT One: Session Expired";
  if (phase === "blocked") return "DAT One: Login blocked";
  if (phase === "failed") return "DAT One: Auth Failed";
  return "DAT One: Not Connected";
}

export function datSessionLoads(): DatRawLoad[] {
  const phase = state().phase;
  return phase === "live" || phase === "syncing" ? state().loads.map((load) => ({ ...load })) : [];
}

export function datSessionPublic(): DatSessionPublic {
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
    if ((status === 403 || status === 429) && /dat\.com|cloudflare/i.test(url)) {
      setPhase("blocked", status === 429
        ? "DAT One returned a rate limit (HTTP 429). HaulDesk stopped and did not retry. Live DAT loads were not added."
        : "DAT One blocked the request (HTTP 403). HaulDesk stopped and did not retry. Live DAT loads were not added.");
    }
    const type = response.headers()["content-type"] || "";
    if (!type.includes("json") && !/load|search|freight|shipment/i.test(url)) return;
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
  if (!(await savedSessionExists("dat"))) return;
  if (!(await playwrightAvailable())) return;
  try {
    const handle = await launchBoard("dat");
    attachNetwork(handle.page);
    await handle.page.goto("https://one.dat.com/search-loads", { waitUntil: "domcontentloaded", timeout: 30000 });
    const snapshot = await readLoginSnapshot(handle.page);
    if (snapshot.challenge) {
      setPhase("blocked", "DAT One showed an anti-bot challenge. HaulDesk stopped and did not try to bypass it.");
      await captureFailureScreenshot(handle.page, "dat", state().note);
      return;
    }
    if (hostOf(snapshot.href) === "login.dat.com" || snapshot.hasPassword || /sign in|log in/i.test(snapshot.text)) {
      setPhase("expired", "DAT One session expired. Connect again to sign in.");
      return;
    }
    setPhase("live", "Connected to DAT One. The saved session is on standby until Scout Live Loads.");
  } catch {
    setPhase("expired", "DAT One session expired. Connect again to sign in.");
  }
}

export async function datSessionStatus(): Promise<DatSessionPublic> {
  await restoreIfNeeded();
  const status = datSessionPublic();
  status.browserAvailable = await playwrightAvailable();
  status.screenshotAvailable = await failureScreenshotAvailable("dat");
  return status;
}

function datSignedIn(snapshot: { href: string; challenge: boolean; hasPassword: boolean }) {
  return hostOf(snapshot.href) === "one.dat.com" && !snapshot.challenge && !snapshot.hasPassword;
}

async function finishLogin(page: import("playwright").Page) {
  let snapshot = await waitForLoginTransition(page, {
    timeoutMs: 8000,
    isSignedIn: datSignedIn,
  });
  if (snapshot.challenge) {
    setPhase("blocked", "DAT One showed an anti-bot challenge. HaulDesk stopped and did not try to bypass it. Live DAT loads were not added.");
    await captureFailureScreenshot(page, "dat", state().note);
    await closeBoard("dat");
    return;
  }
  if (datSignedIn(snapshot)) {
    await saveBoardSession("dat");
    state().loads = [];
    setPhase("live", "Connected to DAT One. The session is on standby until Scout Live Loads.");
    return;
  }
  if (snapshot.loginFailure) {
    setPhase("failed", "DAT One rejected the email or password. Live DAT loads were not added.");
    await captureFailureScreenshot(page, "dat", state().note);
    await closeBoard("dat");
    return;
  }
  if (snapshot.twoFactor) {
    setPhase("needs_2fa", "DAT One needs a verification code to finish signing in.", true);
    await captureFailureScreenshot(page, "dat", state().note);
    const code = await waitForCode(state());
    if (!code) {
      setPhase("failed", "DAT One verification timed out. Live DAT loads were not added.");
      await captureFailureScreenshot(page, "dat", state().note);
      await closeBoard("dat");
      return;
    }
    setPhase("connecting", "Submitting the DAT One verification code.");
    await fillVerificationCode(page, code);
    snapshot = await waitForLoginTransition(page, {
      timeoutMs: 8000,
      isSignedIn: datSignedIn,
    });
    if (snapshot.twoFactor && !datSignedIn(snapshot)) {
      setPhase("failed", "DAT One did not accept that verification code. Connect again to retry.");
      await captureFailureScreenshot(page, "dat", state().note);
      await closeBoard("dat");
      return;
    }
  }
  snapshot = await readLoginSnapshot(page);
  if (snapshot.loginFailure) {
    setPhase("failed", "DAT One rejected the email or password. Live DAT loads were not added.");
    await captureFailureScreenshot(page, "dat", state().note);
    await closeBoard("dat");
    return;
  }
  if (!datSignedIn(snapshot)) {
    setPhase("failed", "DAT One login did not finish. Live DAT loads were not added.");
    await captureFailureScreenshot(page, "dat", state().note);
    await closeBoard("dat");
    return;
  }
  await saveBoardSession("dat");
  state().loads = [];
  setPhase("live", "Connected to DAT One. The session is on standby until Scout Live Loads.");
}

async function runLogin(email: string, password: string, jobId: number) {
  if (state().jobId !== jobId) return;
  setPhase("connecting", "Signing in to DAT One.");
  let secretEmail = email;
  let secretPassword = password;
  try {
    if (!(await playwrightAvailable())) {
      setPhase("blocked", "No browser is available in this runtime, so HaulDesk cannot open the DAT One login. Live DAT loads were not added.");
      return;
    }
    const handle = await launchBoard("dat");
    attachNetwork(handle.page);
    await handle.page.goto("https://one.dat.com/", { waitUntil: "domcontentloaded", timeout: 30000 });
    let snapshot = await readLoginSnapshot(handle.page);
    if (snapshot.challenge) {
      setPhase("blocked", "DAT One showed an anti-bot challenge. HaulDesk stopped and did not try to bypass it. Live DAT loads were not added.");
      await captureFailureScreenshot(handle.page, "dat", state().note);
      await closeBoard("dat");
      return;
    }
    await fillLoginForm(handle.page, secretEmail, secretPassword);
    snapshot = await readLoginSnapshot(handle.page);
    if (snapshot.loginFailure) {
      setPhase("failed", "DAT One rejected the email or password. Live DAT loads were not added.");
      await captureFailureScreenshot(handle.page, "dat", state().note);
      await closeBoard("dat");
      secretPassword = "";
      secretEmail = "";
      return;
    }
    if (!(await handle.page.locator('input[type="password"]').count()) && hostOf(handle.page.url()) !== "one.dat.com") {
      await fillLoginForm(handle.page, secretEmail, secretPassword);
    } else if (await handle.page.locator('input[type="password"]').first().isVisible().catch(() => false)) {
      await fillLoginForm(handle.page, secretEmail, secretPassword);
    }
    secretPassword = "";
    secretEmail = "";
    await finishLogin(handle.page);
  } catch (error) {
    const message = error instanceof Error ? error.message : "DAT One login failed";
    if (state().phase === "blocked" || state().phase === "live" || state().phase === "needs_2fa") return;
    setPhase(message === "NO_BROWSER" ? "blocked" : "failed", message === "NO_BROWSER"
      ? "No browser is available in this runtime, so HaulDesk cannot open the DAT One login. Live DAT loads were not added."
      : "DAT One login failed before any live loads were added.");
    await captureFailureScreenshot(currentHandle("dat")?.page ?? null, "dat", state().note);
    await closeBoard("dat");
  } finally {
    secretPassword = "";
    secretEmail = "";
  }
}

async function runRefresh(jobId: number, params: DatSearchParams) {
  if (state().jobId !== jobId) return;
  try {
    const handle = await launchBoard("dat");
    attachNetwork(handle.page);
    await handle.page.goto("https://one.dat.com/search-loads", { waitUntil: "domcontentloaded", timeout: 30000 });
    const snapshot = await readLoginSnapshot(handle.page);
    if (snapshot.challenge) {
      state().loads = [];
      setPhase("blocked", "DAT One showed an anti-bot challenge. HaulDesk stopped and did not try to bypass it. Live DAT loads were not added.");
      await captureFailureScreenshot(handle.page, "dat", state().note);
      return;
    }
    if (hostOf(snapshot.href) === "login.dat.com" || snapshot.hasPassword) {
      state().loads = [];
      setPhase("expired", "DAT One session expired. Connect again to sign in. HaulDesk returned 0 DAT One loads.");
      await captureFailureScreenshot(handle.page, "dat", state().note);
      return;
    }
    setPhase("syncing", "Searching DAT One with the current HaulDesk filters.");
    state().bodies = [];
    const applied = await applyDatOneFilters(handle.page, params, () => {
      state().bodies = [];
    });
    if (!applied.ok) {
      state().loads = [];
      setPhase("live", `DAT One error: ${applied.reason} HaulDesk returned 0 loads from DAT One and did not fall back to unfiltered freight.`);
      await captureFailureScreenshot(handle.page, "dat", state().note);
      return;
    }
    await handle.page.waitForTimeout(2500);
    const tableLoads = await loadsFromDatTable(handle.page);
    const parsed = tableLoads.length ? tableLoads : loadsFromDatBodies(state().bodies);
    state().loads = closedDatLoads(true, parsed);
    setPhase("live", state().loads.length ? `DAT One search returned ${state().loads.length} loads.` : "DAT One search returned no readable loads.");
    await saveBoardSession("dat");
  } catch {
    state().loads = [];
    setPhase("live", "DAT One error: search failed. HaulDesk returned 0 loads from DAT One and did not fall back to unfiltered freight.");
    await captureFailureScreenshot(currentHandle("dat")?.page ?? null, "dat", state().note);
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
  current.codeWaiters.splice(0).forEach((resolve) => resolve(""));
  await closeBoard("dat", true);
  setPhase("idle", "DAT One is disconnected.");
  return datSessionStatus();
}
