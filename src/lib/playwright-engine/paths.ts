import { mkdir } from "node:fs/promises";
import path from "node:path";

export type PlaywrightBoardId = "dat" | "truckertools" | "trucksmarter";

export function dataRoot() {
  return process.env.HAULDESK_DATA_DIR?.trim() || path.join(process.cwd(), ".hauldesk-data");
}

export function safeOwner(owner: string) {
  return owner.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80) || "viewer";
}

export function sessionDir(owner: string, board: PlaywrightBoardId) {
  return path.join(dataRoot(), "sessions", safeOwner(owner), board);
}

export function profileDir(owner: string, board: PlaywrightBoardId) {
  return path.join(sessionDir(owner, board), "profile");
}

export function storageStatePath(owner: string, board: PlaywrightBoardId) {
  return path.join(sessionDir(owner, board), "storage-state.json");
}

export function screenshotDir() {
  return path.join(dataRoot(), "screenshots");
}

export function screenshotPath(owner: string, board: PlaywrightBoardId) {
  return path.join(screenshotDir(), `${safeOwner(owner)}-${board}.png`);
}

export function screenshotMetaPath(owner: string, board: PlaywrightBoardId) {
  return path.join(screenshotDir(), `${safeOwner(owner)}-${board}.json`);
}

export async function ensureDir(dir: string) {
  await mkdir(dir, { recursive: true });
}
