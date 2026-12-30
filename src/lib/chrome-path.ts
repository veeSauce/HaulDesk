import { access, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const STATIC_CANDIDATES = [
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/local/bin/google-chrome",
  "/usr/local/bin/chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/snap/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files\\Chromium\\Application\\chrome.exe",
];

const PLAYWRIGHT_RELATIVE = [
  path.join("chrome-linux", "chrome"),
  path.join("chrome-linux64", "chrome"),
  path.join("chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
  path.join("chrome-win", "chrome.exe"),
];

async function readable(candidate: string): Promise<boolean> {
  if (!candidate) return false;
  try {
    await access(candidate);
    return true;
  } catch {
    return false;
  }
}

async function playwrightChrome(): Promise<string> {
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH?.trim() ?? "",
    "/ms-playwright",
    path.join(os.homedir(), ".cache", "ms-playwright"),
    path.join(os.homedir(), "Library", "Caches", "ms-playwright"),
    path.join(os.homedir(), "AppData", "Local", "ms-playwright"),
  ].filter(Boolean);

  for (const root of roots) {
    const entries = await readdir(root).catch(() => []);
    for (const entry of entries.filter((name) => name.startsWith("chromium"))) {
      for (const relative of PLAYWRIGHT_RELATIVE) {
        const candidate = path.join(root, entry, relative);
        if (await readable(candidate)) return candidate;
      }
    }
  }
  return "";
}

export async function findChrome(): Promise<string> {
  const preferred = [
    process.env.CHROME_PATH?.trim() ?? "",
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim() ?? "",
    ...STATIC_CANDIDATES,
  ];
  for (const candidate of preferred) {
    if (await readable(candidate)) return candidate;
  }
  return playwrightChrome();
}
