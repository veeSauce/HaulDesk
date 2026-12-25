import { APP_UA, publicFetch } from "@/lib/http";
import type { WeatherAlert } from "@/lib/types";

const cache = globalThis as unknown as {
  nws?: Record<string, { at: number; alerts: WeatherAlert[]; kind: WeatherAlert["sourceKind"] }>;
};

function areaFromAlert(feature: Record<string, unknown>): { area: string; states: string[] } {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const geocode = (props.geocode ?? {}) as { UGC?: string[] };
  const states = new Set<string>();
  for (const ugc of geocode.UGC ?? []) {
    if (ugc.length >= 2) states.add(ugc.slice(0, 2).toUpperCase());
  }
  return { area: String(props.areaDesc ?? ""), states: [...states] };
}

export async function alertsForState(state: string): Promise<{ alerts: WeatherAlert[]; kind: WeatherAlert["sourceKind"] }> {
  const code = state.toUpperCase();
  cache.nws ??= {};
  const hit = cache.nws[code];
  if (hit && Date.now() - hit.at < 3 * 60_000) return { alerts: hit.alerts, kind: hit.kind };
  try {
    const response = await publicFetch(`https://api.weather.gov/alerts/active?area=${encodeURIComponent(code)}`, {
      headers: { Accept: "application/geo+json", "User-Agent": APP_UA },
      timeoutMs: 15000,
    });
    if (response.status !== 200) throw new Error(`NWS HTTP ${response.status}`);
    const data = JSON.parse(response.body) as { features?: Array<Record<string, unknown>> };
    const alerts: WeatherAlert[] = (data.features ?? []).slice(0, 25).map((feature) => {
      const props = (feature.properties ?? {}) as Record<string, unknown>;
      const loc = areaFromAlert(feature);
      return {
        id: String(feature.id ?? props.id ?? `${code}-${props.event}`),
        event: String(props.event ?? "Alert"),
        severity: String(props.severity ?? "Unknown"),
        headline: String(props.headline ?? props.event ?? "Weather alert"),
        area: loc.area,
        onset: (props.onset as string) ?? null,
        ends: (props.ends as string) ?? (props.expires as string) ?? null,
        states: loc.states.length ? loc.states : [code],
        sourceKind: "live",
      };
    });
    cache.nws[code] = { at: Date.now(), alerts, kind: "live" };
    return { alerts, kind: "live" };
  } catch {
    if (hit) return { alerts: hit.alerts.map((a) => ({ ...a, sourceKind: "cached" })), kind: "cached" };
    return { alerts: [], kind: "unavailable" };
  }
}

export async function alertsForStates(states: string[]): Promise<WeatherAlert[]> {
  const unique = [...new Set(states.map((s) => s.toUpperCase()).filter(Boolean))];
  const groups = await Promise.all(unique.map((state) => alertsForState(state)));
  const seen = new Set<string>();
  const out: WeatherAlert[] = [];
  for (const group of groups) {
    for (const alert of group.alerts) {
      if (seen.has(alert.id)) continue;
      seen.add(alert.id);
      out.push(alert);
    }
  }
  const ranked = out.sort((a, b) => severityRank(b.severity) - severityRank(a.severity));
  const operational = ranked.filter(
    (alert) =>
      alert.severity === "Extreme" ||
      alert.severity === "Severe" ||
      /winter|snow|ice|flood|wind|fog|tornado|hurricane|blizzard|freeze|storm|road/i.test(
        `${alert.event} ${alert.headline}`,
      ),
  );
  return (operational.length ? operational : ranked).slice(0, 8);
}

function severityRank(severity: string): number {
  return { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1 }[severity] ?? 0;
}

export function weatherDelayMinutes(alerts: WeatherAlert[]): number {
  let delay = 0;
  for (const alert of alerts) {
    if (alert.severity === "Extreme") delay += 90;
    else if (alert.severity === "Severe") delay += 45;
    else if (alert.severity === "Moderate") delay += 20;
    else delay += 8;
  }
  return Math.min(delay, 240);
}
