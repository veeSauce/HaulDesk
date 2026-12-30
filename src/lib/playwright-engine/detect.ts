import { access } from "node:fs/promises";
import { findChrome } from "@/lib/chrome-path";

let cached: { at: number; available: boolean; executablePath: string } | null = null;

async function readable(candidate: string) {
  if (!candidate) return false;
  try {
    await access(candidate);
    return true;
  } catch {
    return false;
  }
}

export async function playwrightChromiumPath(): Promise<string> {
  try {
    const { chromium } = await import("playwright");
    const bundled = chromium.executablePath();
    if (await readable(bundled)) return bundled;
  } catch {
    // Playwright is not installed or Chromium is missing.
  }
  return findChrome();
}

export async function playwrightAvailable(): Promise<boolean> {
  const now = Date.now();
  if (cached && now - cached.at < 15_000) return cached.available;
  const executablePath = await playwrightChromiumPath();
  cached = { at: now, available: Boolean(executablePath), executablePath };
  return cached.available;
}

export async function playwrightStatus() {
  const executablePath = await playwrightChromiumPath();
  return {
    available: Boolean(executablePath),
    executablePath: executablePath ? "chromium" : "",
    primary: Boolean(executablePath),
  };
}
