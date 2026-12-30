import { readFile, writeFile, access } from "node:fs/promises";
import type { Page } from "playwright";
import { currentViewer } from "@/lib/viewer";
import { ensureDir, screenshotDir, screenshotMetaPath, screenshotPath, type PlaywrightBoardId } from "@/lib/playwright-engine/paths";

export type FailureScreenshotMeta = {
  board: PlaywrightBoardId;
  reason: string;
  capturedAt: string;
};

export async function captureFailureScreenshot(page: Page | null, board: PlaywrightBoardId, reason: string) {
  const owner = currentViewer();
  await ensureDir(screenshotDir());
  const file = screenshotPath(owner, board);
  const meta: FailureScreenshotMeta = {
    board,
    reason: reason.slice(0, 400),
    capturedAt: new Date().toISOString(),
  };
  try {
    if (page) await page.screenshot({ path: file, fullPage: true });
  } catch {
    // The page may already be closed; keep the reason even without an image.
  }
  await writeFile(screenshotMetaPath(owner, board), JSON.stringify(meta), "utf8").catch(() => undefined);
  return file;
}

export async function failureScreenshotAvailable(board: PlaywrightBoardId) {
  try {
    await access(screenshotPath(currentViewer(), board));
    return true;
  } catch {
    return false;
  }
}

export async function readFailureScreenshot(board: PlaywrightBoardId) {
  const owner = currentViewer();
  const file = screenshotPath(owner, board);
  const bytes = await readFile(file);
  let meta: FailureScreenshotMeta | null = null;
  try {
    meta = JSON.parse(await readFile(screenshotMetaPath(owner, board), "utf8")) as FailureScreenshotMeta;
  } catch {
    meta = null;
  }
  return { bytes, meta };
}
