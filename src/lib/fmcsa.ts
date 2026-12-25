import { sql } from "@/lib/db";
import { publicFetch } from "@/lib/http";
import type { CarrierRecord } from "@/lib/types";

function cellAfter(html: string, label: string): string {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `${escaped}\\s*</A>\\s*</TH>\\s*<TD[^>]*>([\\s\\S]*?)</TD>`,
    "i",
  );
  const match = html.match(pattern);
  if (!match) return "";
  return match[1]
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, ", ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/For Licensing and Insurance details[\s\S]*$/i, "")
    .replace(/\s+/g, " ")
    .replace(/\s+,/g, ",")
    .replace(/,+/g, ",")
    .replace(/:,/g, ":")
    .replace(/,+$/g, "")
    .trim();
}

function digits(value: string): string {
  return value.replace(/\D/g, "");
}

export function parseCarrierQuery(raw: string): { type: "usdot" | "mc"; value: string } | null {
  const text = raw.trim().toUpperCase();
  const mc = text.match(/\bMC[-\s]?(\d{3,8})\b/);
  if (mc) return { type: "mc", value: mc[1] };
  const usdot = text.match(/\b(?:USDOT|DOT)[-\s]?(\d{3,8})\b/);
  if (usdot) return { type: "usdot", value: usdot[1] };
  if (/^\d{3,8}$/.test(digits(text)) && digits(text) === text.replace(/\s/g, "")) {
    return { type: "usdot", value: digits(text) };
  }
  return null;
}

export async function lookupCarrier(query: string, typeHint?: "usdot" | "mc"): Promise<CarrierRecord> {
  const parsed = typeHint
    ? { type: typeHint, value: digits(query) }
    : parseCarrierQuery(query);
  if (!parsed || !/^\d{3,8}$/.test(parsed.value)) {
    throw new Error("Enter a USDOT or MC number (digits only).");
  }
  const cacheKey = `${parsed.type}:${parsed.value}`;
  const cached = await sql<{ payload: CarrierRecord; fetched_at: string }>(
    "select payload, fetched_at from carrier_cache where query_key = $1",
    [cacheKey],
  ).catch(() => []);
  const param = parsed.type === "mc" ? "MC_MX" : "USDOT";
  const snapshotUrl =
    `https://safer.fmcsa.dot.gov/query.asp?searchtype=ANY&query_type=queryCarrierSnapshot` +
    `&query_param=${param}&query_string=${parsed.value}`;
  try {
    const response = await publicFetch(snapshotUrl, {
      headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0" },
      timeoutMs: 20000,
    });
    if (response.status !== 200) throw new Error(`SAFER HTTP ${response.status}`);
    const html = response.body;
    const notFound = /RECORD NOT FOUND|No records matching/i.test(html);
    const legalName = cellAfter(html, "Legal Name:");
    const usdotStatus = cellAfter(html, "USDOT Status:");
    const operatingAuthority = cellAfter(html, "Operating Authority Status:");
    const outOfServiceDate = cellAfter(html, "Out of Service Date:") || "None";
    const record: CarrierRecord = {
      query: parsed.value,
      queryType: parsed.type,
      found: !notFound && Boolean(legalName),
      source: "FMCSA SAFER Company Snapshot",
      sourceKind: "live",
      fetchedAt: new Date().toISOString(),
      legalName,
      dbaName: cellAfter(html, "DBA Name:"),
      usdot: cellAfter(html, "USDOT Number:") || (parsed.type === "usdot" ? parsed.value : ""),
      mcNumbers: cellAfter(html, "MC/MX/FF Number(s):").replace(/,+$/g, "").trim(),
      usdotStatus,
      operatingAuthority: operatingAuthority.replace(/,+$/g, "").trim(),
      outOfServiceDate,
      outOfService:
        /OUT[- ]OF[- ]SERVICE/i.test(usdotStatus) ||
        (outOfServiceDate !== "" && !/^none$/i.test(outOfServiceDate) && !/^n\/a$/i.test(outOfServiceDate)),
      entityType: cellAfter(html, "Entity Type:"),
      physicalAddress: cellAfter(html, "Physical Address:"),
      phone: cellAfter(html, "Phone:"),
      redFlags: [],
      snapshotUrl,
    };
    if (!record.found) {
      record.redFlags.push("No SAFER record found for that number.");
    } else {
      if (!/ACTIVE/i.test(record.usdotStatus)) record.redFlags.push(`USDOT status is ${record.usdotStatus || "unknown"}.`);
      if (record.outOfService) record.redFlags.push(`Out-of-service indicator: ${record.outOfServiceDate}.`);
      if (/NOT AUTHORIZED|INACTIVE|OUT OF SERVICE/i.test(record.operatingAuthority)) {
        record.redFlags.push(`Operating authority: ${record.operatingAuthority}`);
      }
      if (!record.operatingAuthority) record.redFlags.push("Operating authority status was not listed.");
    }
    await sql(
      `insert into carrier_cache (query_key, fetched_at, payload) values ($1, $2, $3::jsonb)
       on conflict (query_key) do update set fetched_at = excluded.fetched_at, payload = excluded.payload`,
      [cacheKey, record.fetchedAt, JSON.stringify(record)],
    ).catch(() => undefined);
    return record;
  } catch (error) {
    if (cached[0]?.payload) {
      return { ...cached[0].payload, sourceKind: "cached" };
    }
    throw error;
  }
}
