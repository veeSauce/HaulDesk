import { lookupCarrier, parseCarrierQuery } from "@/lib/fmcsa";
import { liveFleet, logEvent, recentEvents } from "@/lib/ops";
import { latestScout, scoutLoads } from "@/lib/scout";
import { currentViewer } from "@/lib/viewer";
import type { LiveDriver, LoadRecord, ScoutResult } from "@/lib/types";

type AgentAnswer = {
  answer: string;
  usedLlm: boolean;
  data: Record<string, unknown>;
};

function money(n: number | null | undefined): string {
  return n == null ? "—" : `$${n.toFixed(2)}`;
}

function describeLoad(load: LoadRecord): string {
  const rpm = load.allInRpm != null ? `$${load.allInRpm.toFixed(2)}/mi all-in` : load.rateNote;
  const also = load.alsoOn?.length ? ` · also on ${load.alsoOn.join(", ")}` : "";
  return `${load.originCity}, ${load.originState} → ${load.destCity}, ${load.destState} · ${load.equipment} · ${rpm} · DH ${load.deadheadMiles ?? "?"} mi · ${load.source} (${load.sourceKind})${also} · score ${load.qualityScore}`;
}

async function ensureScout(): Promise<ScoutResult> {
  const owner = currentViewer();
  return (await latestScout(owner)) ?? scoutLoads({ origin: "Chicago, IL", equipment: "V", targetRpm: 2.25, maxDeadhead: 100, owner });
}

function filterLoads(loads: LoadRecord[], query: string): LoadRecord[] {
  const q = query.toLowerCase();
  let out = [...loads];
  const city = q.match(/\b(?:out of|from|in)\s+([a-z .]+?)(?:\s+over|\s+under|\s+above|,|$)/i);
  if (city) {
    const needle = city[1].trim();
    out = out.filter((l) => `${l.originCity} ${l.originState}`.toLowerCase().includes(needle));
  }
  if (/\bdry van\b|\bvan\b/.test(q) && !/\breefer\b/.test(q)) {
    out = out.filter((l) => l.equipmentGroup === "van" || l.equipmentGroup === "van_or_reefer");
  }
  if (/\breefer\b/.test(q)) out = out.filter((l) => l.equipmentGroup === "reefer" || l.equipmentGroup === "van_or_reefer");
  if (/\bflatbed\b/.test(q)) out = out.filter((l) => l.equipmentGroup === "flatbed");
  const rpm = q.match(/\$?\s*(\d+(?:\.\d+)?)\s*\/\s*mi/);
  if (rpm) out = out.filter((l) => (l.allInRpm ?? 0) >= Number(rpm[1]));
  return out.sort((a, b) => (b.allInRpm ?? 0) - (a.allInRpm ?? 0) || b.qualityScore - a.qualityScore);
}

async function heuristicAnswer(query: string): Promise<AgentAnswer> {
  const q = query.trim();
  const lower = q.toLowerCase();
  const carrier = parseCarrierQuery(q);
  if (carrier || /\b(usdot|mc number|safer|fmcsa)\b/.test(lower)) {
    const lookup = carrier ?? parseCarrierQuery(q.replace(/[^\d]/g, " "));
    if (!lookup) {
      return { answer: "Give me a USDOT or MC number, for example “Check USDOT 44110”.", usedLlm: false, data: {} };
    }
    const record = await lookupCarrier(lookup.value, lookup.type);
    await logEvent(
      "fmcsa",
      record.found
        ? `FMCSA ${record.queryType.toUpperCase()} ${record.query}: ${record.legalName} · ${record.usdotStatus}`
        : `FMCSA lookup found no record for ${record.query}`,
      record.redFlags.length ? "warning" : "info",
      { query: record.query },
    );
    if (!record.found) {
      return { answer: `No live SAFER snapshot for ${lookup.type.toUpperCase()} ${lookup.value}.`, usedLlm: false, data: { record } };
    }
    const flags = record.redFlags.length ? ` Red flags: ${record.redFlags.join(" ")}` : " No red flags on status, authority, or out-of-service.";
    return {
      answer: `${record.legalName}${record.dbaName ? ` (DBA ${record.dbaName})` : ""}. USDOT ${record.usdot || "—"} · status ${record.usdotStatus}. Authority: ${record.operatingAuthority || "not listed"}. Out of service: ${record.outOfServiceDate}.${flags} Source: live FMCSA SAFER.`,
      usedLlm: false,
      data: { record },
    };
  }

  const fleet = await liveFleet();
  if (/\b(late|at risk|delayed|eta|on time)\b/.test(lower)) {
    const risky = fleet.filter((d) => d.etaStatus === "At Risk" || d.etaStatus === "Delayed");
    await logEvent("eta", `Agent reviewed ETA risk for ${fleet.length} drivers; ${risky.length} at risk or delayed.`, risky.length ? "warning" : "info");
    if (!risky.length) {
      return { answer: "No active drivers are currently At Risk or Delayed on the simulated ETA model.", usedLlm: false, data: { fleet } };
    }
    return {
      answer: risky
        .map((d) => `${d.name} (${d.truckNumber}) is ${d.etaStatus} on ${d.corridor.highways}, ${d.remainingMiles ?? "?"} mi remaining.`)
        .join(" "),
      usedLlm: false,
      data: { risky },
    };
  }

  if (/\b(weather|hazard|alert|reroute|road)\b/.test(lower)) {
    const flagged = fleet.filter((d) => d.weatherAlerts.length);
    const lines = flagged.slice(0, 6).map((d) => {
      const top = d.weatherAlerts[0];
      return `${d.name} on ${d.corridor.highways}: ${top.event} (${top.severity}) — ${top.headline}`;
    });
    await logEvent("weather", `Agent checked NWS alerts across active corridors; ${flagged.length} drivers have active alerts.`, flagged.length ? "warning" : "info");
    return {
      answer: lines.length
        ? `Live NWS corridor alerts: ${lines.join(" | ")}`
        : "No active NWS alerts are currently posted for the states on the active corridors.",
      usedLlm: false,
      data: { flagged },
    };
  }

  if (/\b(hos|safety|compliance|cdl|medical)\b/.test(lower)) {
    const concerns = fleet.flatMap((d) => d.concerns.filter((c) => c.severity !== "info").map((c) => `${d.name}: ${c.title}`));
    return {
      answer: concerns.length ? `Open safety concerns: ${concerns.join("; ")}.` : "No HOS, compliance, or weather warnings are open.",
      usedLlm: false,
      data: { concerns },
    };
  }

  const scout = await ensureScout();
  const matches = filterLoads(scout.loads, q).slice(0, 5);
  const top = matches.length ? matches : scout.loads.slice(0, 5);
  await logEvent(
    "scout",
    `Agent ranked ${scout.loads.length} scouted loads; top pick ${top[0] ? describeLoad(top[0]) : "none"}.`,
    "info",
  );
  const liveNote = `${scout.summary.liveLoads} live / ${scout.summary.sampleLoads} sample of ${scout.summary.total} loads, ${scout.summary.duplicatesMerged ?? 0} cross-platform duplicates merged, scouted ${scout.fetchedAt}.`;
  if (/\b(best|find|load|rpm|deadhead|chicago|van|reefer)\b/.test(lower) || matches.length) {
    return {
      answer: `Top matches from the current scout (${liveNote}): ${top.map(describeLoad).join(" · ")}`,
      usedLlm: false,
      data: { loads: top, summary: scout.summary },
    };
  }

  const picks = (scout.topPicks?.length ? scout.topPicks : scout.loads.filter((load) => load.postedRate).slice(0, 5))
    .map(describeLoad)
    .join(" · ");
  const risks = fleet.filter((d) => d.etaStatus !== "On Time" && d.etaStatus !== "Idle").map((d) => d.name);
  return {
    answer: `Operations snapshot: ${liveNote} Top picks: ${picks || "none yet"}. ETA watch: ${risks.length ? risks.join(", ") : "all active drivers currently On Time or Idle"}. Ask about loads, late drivers, weather, or a USDOT/MC number.`,
    usedLlm: false,
    data: { summary: scout.summary, risks },
  };
}

async function maybeLlm(query: string, base: AgentAnswer): Promise<AgentAnswer> {
  const xai = process.env.XAI_API_KEY?.trim();
  const openai = process.env.OPENAI_API_KEY?.trim();
  if (!xai && !openai) return base;
  const endpoint = xai ? "https://api.x.ai/v1/chat/completions" : "https://api.openai.com/v1/chat/completions";
  const key = xai || openai || "";
  const model = xai ? "grok-3-mini" : "gpt-4o-mini";
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          {
            role: "system",
            content:
              "You are the HaulDesk AI operations agent. Use only the provided live/cached/sample facts. Never invent live GPS or unlabeled sample loads. Keep the answer under 120 words.",
          },
          { role: "user", content: `Question: ${query}\nFacts: ${base.answer}` },
        ],
      }),
    });
    if (!response.ok) return base;
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) return base;
    return { ...base, answer: text, usedLlm: true };
  } catch {
    return base;
  }
}

export async function runAgent(query: string): Promise<AgentAnswer & { events: Awaited<ReturnType<typeof recentEvents>> }> {
  const base = await heuristicAnswer(query);
  const result = await maybeLlm(query, base);
  await logEvent("query", `Operator asked: ${query.slice(0, 180)}`, "info", { usedLlm: result.usedLlm });
  return { ...result, events: await recentEvents(30) };
}

export async function refreshAgentWatch() {
  const scout = await ensureScout();
  const top = scout.loads[0];
  const fleet = await liveFleet();
  const flagged = fleet.filter((driver) => driver.concerns.some((c) => c.severity !== "info"));
  const pick = top
    ? `Top pick ${top.originCity}, ${top.originState} → ${top.destCity}, ${top.destState} at ${money(top.allInRpm)}/mi all-in, deadhead ${top.deadheadMiles ?? "?"} mi (${top.sourceKind}).`
    : "No scored loads in the current scout.";
  await logEvent(
    "watch",
    `${pick} Safety watch: ${flagged.length} driver${flagged.length === 1 ? "" : "s"} with open concerns.`,
    flagged.length ? "warning" : "info",
    { flagged: flagged.map((d) => d.id) },
  );
}

export function summarizeDriver(driver: LiveDriver): string {
  return `${driver.name} ${driver.etaStatus} · ${driver.corridor.highways}`;
}
