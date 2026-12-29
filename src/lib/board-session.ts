import { loadBoardById, type LoadBoard } from "@/lib/load-boards";
import { currentViewer } from "@/lib/viewer";

export type BoardConnectStatus = {
  id: string;
  connected: boolean;
  note: string;
  updatedAt: string;
};

type BoardMemory = {
  username: string;
  password: string;
  status: BoardConnectStatus;
};

const sessions = new Map<string, BoardMemory>();

function sessionKey(id: string) {
  return `${currentViewer()}\n${id}`;
}
const attempts: number[] = [];

function nowIso() {
  return new Date().toISOString();
}

function publicStatus(id: string, connected: boolean, note: string): BoardConnectStatus {
  return { id, connected, note, updatedAt: nowIso() };
}

function rateLimited(): boolean {
  const cutoff = Date.now() - 15 * 60 * 1000;
  while (attempts.length && attempts[0] < cutoff) attempts.shift();
  return attempts.length >= 8;
}

function challenge(status: number, body: string, url: string): string | null {
  if (status === 429) return "The board returned a rate limit (HTTP 429). HaulDesk stopped and did not retry. No loads were added.";
  if (status === 403) return "The board blocked the request (HTTP 403). HaulDesk stopped and did not retry. No loads were added.";
  if (/just a moment|security verification|verify you are human|captcha|cf-browser-verification/i.test(body)) {
    return "The board showed an anti-bot challenge. HaulDesk stopped and did not try to bypass it. No loads were added.";
  }
  if (/accounts\.google|login\.microsoftonline|oauth|sign in with apple|amazon\.com\/ap\/signin/i.test(`${url} ${body.slice(0, 1500)}`)) {
    return "This board uses browser sign-in or carrier approval. HaulDesk cannot complete that login from the server. No loads were added.";
  }
  return null;
}

async function probe(url: string): Promise<{ status: number; body: string; finalUrl: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, {
      method: "GET",
      redirect: "follow",
      cache: "no-store",
      signal: controller.signal,
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
      },
    });
    const body = await response.text();
    return { status: response.status, body: body.slice(0, 20000), finalUrl: response.url || url };
  } finally {
    clearTimeout(timer);
  }
}

export function boardSessionPublic(id: string): BoardConnectStatus {
  const current = sessions.get(sessionKey(id));
  if (current) return current.status;
  return publicStatus(id, false, "Not connected.");
}

export function allBoardSessions(): BoardConnectStatus[] {
  const prefix = `${currentViewer()}\n`;
  return [...sessions.entries()].filter(([key]) => key.startsWith(prefix)).map(([, item]) => item.status);
}

export function disconnectBoard(id: string): BoardConnectStatus {
  const key = sessionKey(id);
  const current = sessions.get(key);
  if (current) current.password = "";
  sessions.delete(key);
  return publicStatus(id, false, "Disconnected. The in-memory login was cleared.");
}

export async function connectBoard(id: string, username: string, password: string): Promise<BoardConnectStatus> {
  const board = loadBoardById(id);
  if (!board || board.access !== "login") {
    return publicStatus(id, false, "That load board does not use this sign-in form.");
  }
  if (rateLimited()) {
    return publicStatus(id, false, "Too many load-board sign-in attempts. Wait a few minutes and try again.");
  }
  attempts.push(Date.now());

  const memory: BoardMemory = {
    username,
    password,
    status: publicStatus(id, false, `Checking ${board.name} sign-in.`),
  };
  sessions.set(sessionKey(id), memory);

  try {
    if (board.id === "amazonrelay" || board.id === "uberfreight") {
      memory.password = "";
      memory.status = publicStatus(
        id,
        false,
        `${board.name} requires carrier approval and its own browser sign-in. HaulDesk did not mark it connected and added no loads.`,
      );
      return memory.status;
    }

    const page = await probe(board.loginUrl);
    const blocked = challenge(page.status, page.body, page.finalUrl);
    if (blocked) {
      memory.password = "";
      memory.status = publicStatus(id, false, `${board.name}: ${blocked}`);
      return memory.status;
    }

    const hasPasswordForm = /type=["']password["']/i.test(page.body);
    memory.password = "";
    memory.status = publicStatus(
      id,
      false,
      hasPasswordForm
        ? `${board.name} showed a sign-in form, but HaulDesk could not confirm a signed-in session from this server. The board stays Not Connected and no loads were added.`
        : `${board.name} did not expose a server-side password login. It may need the official site, an app, or carrier approval. The board stays Not Connected and no loads were added.`,
    );
    return memory.status;
  } catch (error) {
    memory.password = "";
    memory.status = publicStatus(
      id,
      false,
      `${board.name} sign-in could not be completed: ${error instanceof Error ? error.message : "request failed"}. No loads were added.`,
    );
    return memory.status;
  }
}

let freightFinderNote = "";

export async function freightFinderStatus(): Promise<{ live: boolean; note: string }> {
  if (freightFinderNote) {
    return { live: false, note: freightFinderNote };
  }
  try {
    const page = await probe("https://www.freightfinder.com/database/search/city-radius");
    const blocked = challenge(page.status, page.body, page.finalUrl);
    if (blocked || page.status !== 200) {
      freightFinderNote = blocked
        ? `FreightFinder: ${blocked}`
        : `FreightFinder public search returned HTTP ${page.status}. HaulDesk added no FreightFinder loads.`;
      return { live: false, note: freightFinderNote };
    }
    freightFinderNote = "FreightFinder public search responded, but HaulDesk does not yet parse that board. No FreightFinder loads were added.";
    return { live: false, note: freightFinderNote };
  } catch (error) {
    freightFinderNote = `FreightFinder public search failed: ${error instanceof Error ? error.message : "request failed"}. No FreightFinder loads were added.`;
    return { live: false, note: freightFinderNote };
  }
}

export type { LoadBoard };
