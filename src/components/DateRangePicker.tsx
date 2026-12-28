"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatUsDate, todayIsoDate } from "@/lib/pickup";

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function parseIso(value: string): { year: number; month: number; day: number } | null {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

function toIso(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const date = new Date(year, month - 1 + delta, 1);
  return { year: date.getFullYear(), month: date.getMonth() + 1 };
}

function monthLabel(year: number, month: number): string {
  return new Date(year, month - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" });
}

function rangeLabel(start: string, end: string): string {
  if (!start && !end) return "Select dates";
  return `${formatUsDate(start || end)} – ${formatUsDate(end || start)}`;
}

function ordered(start: string, end: string): [string, string] {
  return start <= end ? [start, end] : [end, start];
}

export function DateRangePicker({
  start,
  end,
  onChange,
}: {
  start: string;
  end: string;
  onChange: (start: string, end: string) => void;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [pickingEnd, setPickingEnd] = useState(false);
  const anchor = parseIso(start || end || todayIsoDate()) ?? parseIso(todayIsoDate())!;
  const [viewYear, setViewYear] = useState(anchor.year);
  const [viewMonth, setViewMonth] = useState(anchor.month);

  useEffect(() => {
    if (!open) return;
    const next = parseIso(start || end || todayIsoDate());
    if (next) {
      setViewYear(next.year);
      setViewMonth(next.month);
    }
    setPickingEnd(false);
    // Reset the calendar only when the popover opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const cells = useMemo(() => {
    const firstWeekday = new Date(viewYear, viewMonth - 1, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();
    const prev = shiftMonth(viewYear, viewMonth, -1);
    const prevDays = new Date(prev.year, prev.month, 0).getDate();
    const items: Array<{ iso: string; day: number; outside: boolean }> = [];
    for (let i = firstWeekday - 1; i >= 0; i -= 1) {
      const day = prevDays - i;
      items.push({ iso: toIso(prev.year, prev.month, day), day, outside: true });
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
      items.push({ iso: toIso(viewYear, viewMonth, day), day, outside: false });
    }
    const next = shiftMonth(viewYear, viewMonth, 1);
    let day = 1;
    while (items.length % 7 !== 0) {
      items.push({ iso: toIso(next.year, next.month, day), day, outside: true });
      day += 1;
    }
    return items;
  }, [viewYear, viewMonth]);

  const selectedStart = start || end;
  const selectedEnd = end || start;
  const today = todayIsoDate();

  function chooseDay(iso: string) {
    if (!pickingEnd || !selectedStart) {
      onChange(iso, iso);
      setPickingEnd(true);
      return;
    }
    const [nextStart, nextEnd] = ordered(selectedStart, iso);
    onChange(nextStart, nextEnd);
    setPickingEnd(false);
  }

  function goMonth(delta: number) {
    const next = shiftMonth(viewYear, viewMonth, delta);
    setViewYear(next.year);
    setViewMonth(next.month);
  }

  return (
    <div className="date-range-picker" ref={rootRef}>
      <button
        type="button"
        className="date-range-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {rangeLabel(start, end)}
      </button>
      {open ? (
        <div className="date-range-popover" role="dialog" aria-label="Date Range">
          <div className="date-range-nav">
            <button type="button" className="ghost" aria-label="Previous month" onClick={() => goMonth(-1)}>‹</button>
            <strong>{monthLabel(viewYear, viewMonth)}</strong>
            <button type="button" className="ghost" aria-label="Next month" onClick={() => goMonth(1)}>›</button>
          </div>
          <div className="date-range-weekdays">
            {WEEKDAYS.map((day) => <span key={day}>{day}</span>)}
          </div>
          <div className="date-range-grid">
            {cells.map((cell) => {
              const inRange = Boolean(selectedStart && selectedEnd && cell.iso >= selectedStart && cell.iso <= selectedEnd);
              const edge = cell.iso === selectedStart || cell.iso === selectedEnd;
              return (
                <button
                  type="button"
                  key={cell.iso}
                  className={[
                    "date-range-day",
                    cell.outside ? "outside" : "",
                    inRange ? "in-range" : "",
                    edge ? "edge" : "",
                    cell.iso === today ? "today" : "",
                  ].filter(Boolean).join(" ")}
                  onClick={() => chooseDay(cell.iso)}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>
          <p className="small muted date-range-hint">
            {pickingEnd ? "Pick an end date, or the same day for one day." : "Pick a day, then an end date."}
          </p>
          <div className="date-range-actions">
            <button
              type="button"
              className="ghost"
              onClick={() => {
                onChange("", "");
                setPickingEnd(false);
              }}
            >
              Clear
            </button>
            <button
              type="button"
              className="ghost"
              onClick={() => {
                const iso = todayIsoDate();
                const next = parseIso(iso)!;
                onChange(iso, iso);
                setViewYear(next.year);
                setViewMonth(next.month);
                setPickingEnd(false);
              }}
            >
              Today
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
