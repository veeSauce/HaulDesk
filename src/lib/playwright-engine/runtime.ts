import { access, rm } from "node:fs/promises";
import type { BrowserContext, Page } from "playwright";
import { currentViewer } from "@/lib/viewer";
import { playwrightChromiumPath } from "@/lib/playwright-engine/detect";
import { ensureDir, profileDir, sessionDir, storageStatePath, type PlaywrightBoardId } from "@/lib/playwright-engine/paths";

export type BoardHandle = {
  context: BrowserContext;
  page: Page;
  board: PlaywrightBoardId;
  owner: string;
};

const memory = globalThis as unknown as { hauldeskPlaywrightHandles?: Map<string, BoardHandle> };

function handleKey(owner: string, board: PlaywrightBoardId) {
  return `${owner}\n${board}`;
}

function handles() {
  memory.hauldeskPlaywrightHandles ??= new Map();
  return memory.hauldeskPlaywrightHandles;
}

export function currentHandle(board: PlaywrightBoardId) {
  return handles().get(handleKey(currentViewer(), board)) ?? null;
}

export async function savedSessionExists(board: PlaywrightBoardId) {
  const owner = currentViewer();
  try {
    await access(storageStatePath(owner, board));
    return true;
  } catch {
    try {
      await access(profileDir(owner, board));
      return true;
    } catch {
      return false;
    }
  }
}

export async function launchBoard(board: PlaywrightBoardId): Promise<BoardHandle> {
  const owner = currentViewer();
  const existing = handles().get(handleKey(owner, board));
  if (existing) return existing;
  const executablePath = await playwrightChromiumPath();
  if (!executablePath) throw new Error("NO_BROWSER");
  const { chromium } = await import("playwright");
  await ensureDir(profileDir(owner, board));
  const headed = Boolean(process.env.DISPLAY) && process.env.HAULDESK_HEADED === "1";
  const context = await chromium.launchPersistentContext(profileDir(owner, board), {
    headless: !headed,
    executablePath,
    viewport: { width: 1280, height: 900 },
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
    ignoreHTTPSErrors: false,
  });
  const page = context.pages()[0] ?? (await context.newPage());
  page.setDefaultTimeout(15000);
  const handle = { context, page, board, owner };
  handles().set(handleKey(owner, board), handle);
  return handle;
}

export async function saveBoardSession(board: PlaywrightBoardId) {
  const handle = currentHandle(board);
  if (!handle) return;
  await ensureDir(sessionDir(handle.owner, board));
  await handle.context.storageState({ path: storageStatePath(handle.owner, board) });
}

export async function closeBoard(board: PlaywrightBoardId, wipe = false) {
  const owner = currentViewer();
  const key = handleKey(owner, board);
  const handle = handles().get(key);
  handles().delete(key);
  if (handle) {
    await handle.context.close().catch(() => undefined);
  }
  if (wipe) {
    await rm(sessionDir(owner, board), { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function pageLooksBlocked(page: Page) {
  const title = await page.title().catch(() => "");
  const text = ((await page.locator("body").innerText().catch(() => "")) || "").slice(0, 2500);
  const href = page.url();
  return {
    href,
    title,
    text,
    challenge: /just a moment|security verification|verify you are human|cf-turnstile|attention required|captcha/i.test(`${title} ${text}`),
  };
}

export function hostOf(href: string) {
  try {
    return new URL(href).hostname;
  } catch {
    return "";
  }
}
