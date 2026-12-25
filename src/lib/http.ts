import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
export const APP_UA = "HaulDesk/1.0 (trucking operations dashboard; public data scout)";

const ALLOWED_HOSTS = new Set([
  "www.trulos.com",
  "lmservicesext.tql.com",
  "www.123loadboard.com",
  "safer.fmcsa.dot.gov",
  "api.weather.gov",
  "api.x.ai",
  "api.openai.com",
]);

export function assertAllowedUrl(url: string): URL {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") throw new Error("Only https upstreams are allowed");
  if (!ALLOWED_HOSTS.has(parsed.hostname)) throw new Error("Upstream host is not allowlisted");
  return parsed;
}

function isCloudflareBlock(status: number, body: string): boolean {
  return status === 403 || body.includes("Just a moment...") || body.includes("cf-browser-verification");
}

async function curlFetch(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number },
): Promise<{ status: number; body: string }> {
  assertAllowedUrl(url);
  const timeoutSec = Math.max(5, Math.ceil((init.timeoutMs ?? 25000) / 1000));
  const args = [
    "-sS",
    "--tlsv1.2",
    "--tls-max",
    "1.2",
    "--max-time",
    String(timeoutSec),
    "-A",
    init.headers?.["User-Agent"] ?? BROWSER_UA,
    "-w",
    "\n__HTTPSTATUS__:%{http_code}",
    "-X",
    init.method ?? "GET",
  ];
  for (const [key, value] of Object.entries(init.headers ?? {})) {
    if (key.toLowerCase() === "user-agent") continue;
    args.push("-H", `${key}: ${value}`);
  }
  if (init.body) {
    args.push("--data-binary", init.body);
  }
  args.push(url);
  const { stdout } = await execFileAsync("curl", args, { maxBuffer: 12_000_000 });
  const marker = "\n__HTTPSTATUS__:";
  const idx = stdout.lastIndexOf(marker);
  if (idx < 0) return { status: 0, body: stdout };
  return {
    status: Number(stdout.slice(idx + marker.length).trim()) || 0,
    body: stdout.slice(0, idx),
  };
}

export async function publicFetch(
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    preferCurl?: boolean;
  } = {},
): Promise<{ status: number; body: string; via: "fetch" | "curl" }> {
  assertAllowedUrl(url);
  const timeoutMs = init.timeoutMs ?? 25000;
  const headers = { "User-Agent": BROWSER_UA, ...(init.headers ?? {}) };

  const tryCurl = async () => {
    const result = await curlFetch(url, { ...init, headers, timeoutMs });
    return { ...result, via: "curl" as const };
  };

  if (init.preferCurl) {
    try {
      return await tryCurl();
    } catch {
      // fall through to fetch
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const response = await fetch(url, {
      method: init.method ?? "GET",
      headers,
      body: init.body,
      signal: controller.signal,
      redirect: "follow",
      cache: "no-store",
    });
    clearTimeout(timer);
    const body = await response.text();
    if (!isCloudflareBlock(response.status, body)) {
      return { status: response.status, body, via: "fetch" };
    }
  } catch {
    // try curl fallback
  }

  try {
    return await tryCurl();
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "Upstream fetch failed");
  }
}

export async function publicJson<T>(
  url: string,
  init?: Parameters<typeof publicFetch>[1],
): Promise<T> {
  const result = await publicFetch(url, init);
  if (result.status < 200 || result.status >= 300) {
    throw new Error(`Upstream ${result.status}`);
  }
  return JSON.parse(result.body) as T;
}
