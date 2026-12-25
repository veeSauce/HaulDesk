export function formatLoadSize(value: string | null | undefined): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "Not listed";
  const normalized = raw.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  const saysFull = /\b(full|ftl|tl|truckload)\b/.test(normalized);
  const saysPartial = /\b(partial|ltl)\b/.test(normalized) || normalized.includes("less than truckload");
  if (saysFull && saysPartial) return raw;
  if (saysPartial) return "Partial";
  if (saysFull) return "Full";
  return raw;
}

export function parsePostedLoadSize(text: string | null | undefined): string {
  const value = String(text ?? "");
  if (!value.trim()) return "";
  if (/\b(partial|ltl)\b/i.test(value)) return "Partial";
  if (/\b(full|ftl)\b/i.test(value)) return "Full";
  if (/(^|[^A-Za-z])TL([^A-Za-z]|$)/.test(value)) return "Full";
  return "";
}

export function cleanCargoNote(...parts: Array<unknown>): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const text = String(part ?? "")
      .replace(/\r/g, "")
      .split(/\n+/)
      .map((line) =>
        line
          .replace(/\S+@\S+/g, " ")
          .replace(/\s*[|/]{2,}\s*/g, " ")
          .replace(/\s+\/\s+/g, " ")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .filter((line) => line && line !== "--" && line !== "-")
      .join(" · ");
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out.join(" · ");
}

export function trulosCargoNote(comment: unknown): string {
  const lines = String(comment ?? "")
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines[0] && /^[A-Za-z]{1,3}$/.test(lines[0])) lines.shift();
  return cleanCargoNote(lines.join("\n"));
}

export function parseLength(value: unknown): { lengthFt: number | null; lengthLabel: string } {
  const text = String(value ?? "").trim();
  if (!text) return { lengthFt: null, lengthLabel: "" };
  const range = text.match(
    /(\d+(?:\.\d+)?)\s*(?:ft|feet|')\s*(?:or|\/|-|–)\s*(\d+(?:\.\d+)?)\s*(?:ft|feet|')/i,
  );
  if (range) return { lengthFt: null, lengthLabel: `${range[1]}–${range[2]} ft` };
  const single = text.match(/(\d+(?:\.\d+)?)\s*(?:ft|feet|')\b/i);
  if (single) {
    const lengthFt = Number(single[1]);
    return { lengthFt, lengthLabel: `${single[1]} ft` };
  }
  return { lengthFt: null, lengthLabel: "" };
}

export function lengthFromFeet(value: unknown): { lengthFt: number | null; lengthLabel: string } {
  if (value == null || value === "") return { lengthFt: null, lengthLabel: "" };
  const numeric = typeof value === "number" ? value : Number(String(value).replace(/,/g, "").trim());
  if (Number.isFinite(numeric) && numeric > 0) {
    return { lengthFt: numeric, lengthLabel: `${numeric} ft` };
  }
  return parseLength(value);
}

export function cargoDetailLines(load: {
  weightLbs?: number | null;
  lengthFt?: number | null;
  lengthLabel?: string;
  commodity?: string;
}): string[] {
  const lines: string[] = [];
  const bits: string[] = [];
  if (load.weightLbs != null && load.weightLbs > 0) {
    bits.push(`${Math.round(load.weightLbs).toLocaleString("en-US")} lbs`);
  }
  const length = load.lengthLabel?.trim() || (load.lengthFt != null && load.lengthFt > 0 ? `${load.lengthFt} ft` : "");
  if (length) bits.push(length);
  if (bits.length) lines.push(bits.join(" · "));
  const commodity = load.commodity?.trim();
  if (commodity) lines.push(commodity);
  return lines;
}
