const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
  september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

export type DisplayedDate = {
  month: number;
  day: number;
  year: number | null;
  index: number;
};

function isoDate(year: number, month: number, day: number): string | null {
  const stamp = Date.UTC(year, month - 1, day);
  const check = new Date(stamp);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function pushDate(out: DisplayedDate[], month: number, day: number, year: number | null, index: number) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return;
  if (out.some((item) => item.index === index)) return;
  out.push({ month, day, year, index });
}

export function extractDisplayedDates(shown: string): DisplayedDate[] {
  const text = String(shown || "");
  const found: DisplayedDate[] = [];
  for (const match of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    pushDate(found, Number(match[2]), Number(match[3]), Number(match[1]), match.index ?? 0);
  }
  for (const match of text.matchAll(/\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?\b/g)) {
    const yearRaw = match[3];
    const year = yearRaw ? (yearRaw.length === 2 ? 2000 + Number(yearRaw) : Number(yearRaw)) : null;
    pushDate(found, Number(match[1]), Number(match[2]), year, match.index ?? 0);
  }
  for (const match of text.matchAll(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/gi)) {
    const month = MONTHS[match[1].slice(0, 3).toLowerCase()] || MONTHS[match[1].toLowerCase()];
    pushDate(found, month, Number(match[2]), match[3] ? Number(match[3]) : null, match.index ?? 0);
  }
  return found.sort((a, b) => a.index - b.index);
}

function resolveYears(dates: DisplayedDate[]): Array<{ month: number; day: number; year: number }> | null {
  if (!dates.length) return null;
  const years = dates.map((item) => item.year);
  if (years.every((year) => year == null)) return null;
  const resolved = dates.map((item) => ({ ...item }));
  for (let index = 0; index < resolved.length; index += 1) {
    if (resolved[index].year != null) continue;
    const next = resolved.slice(index + 1).find((item) => item.year != null);
    const prev = [...resolved.slice(0, index)].reverse().find((item) => item.year != null);
    if (next?.year != null) {
      resolved[index].year = resolved[index].month > next.month ? next.year - 1 : next.year;
    } else if (prev?.year != null) {
      resolved[index].year = resolved[index].month < prev.month ? prev.year + 1 : prev.year;
    }
  }
  if (resolved.some((item) => item.year == null)) return null;
  return resolved.map((item) => ({ month: item.month, day: item.day, year: item.year as number }));
}

export function parseDisplayedDateRange(shown: string): { start: string; end: string } | null {
  const resolved = resolveYears(extractDisplayedDates(shown));
  if (!resolved?.length) return null;
  const start = isoDate(resolved[0].year, resolved[0].month, resolved[0].day);
  const endDate = resolved[resolved.length - 1];
  const end = isoDate(endDate.year, endDate.month, endDate.day);
  if (!start || !end) return null;
  return { start, end };
}

export function displayedDatesMatch(shown: string, startIso: string, endIso: string): boolean {
  const start = String(startIso || "").slice(0, 10);
  const end = String(endIso || start).slice(0, 10) || start;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return false;
  const parsed = parseDisplayedDateRange(shown);
  if (!parsed) return false;
  return parsed.start === start && parsed.end === end;
}

export function calendarLabel(iso: string): string {
  const match = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "";
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}
