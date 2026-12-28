import { formatLoadSize } from "@/lib/cargo";
import { dutyLabel } from "@/lib/driver-labels";
import type { DriverRecord, LoadRecord } from "@/lib/types";

export type PickRecipientMode = "broker" | "driver" | "both";

export type PickLifecycle = "sent" | "confirmed";

export type PickedLoad = {
  loadId: string;
  pickedAt: string;
  driverId: string;
  recipients: string;
  subject: string;
  body: string;
  sendStatus: string;
  sendNote: string;
  lifecycle: PickLifecycle;
  confirmedAt: string | null;
  confirmNote: string;
};

export type DispatcherProfile = {
  dispatcherName: string;
  companyName: string;
  companyAddress: string;
  companyPhone: string;
  usdot: string;
  mcNumber: string;
};

export const SAMPLE_DISPATCHER_PROFILE: DispatcherProfile = {
  dispatcherName: "Sample Dispatcher",
  companyName: "Sample Haul Co",
  companyAddress: "100 Sample Street, Chicago, IL 60601",
  companyPhone: "555-0100",
  usdot: "0000000",
  mcNumber: "000000",
};

export function extractEmail(...parts: Array<unknown>): string {
  for (const part of parts) {
    const match = String(part ?? "").match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    if (match) return match[0];
  }
  return "";
}

export function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function brokerCompanyName(load: LoadRecord): string {
  const name = (load.broker || "").replace(/\s*\(rep:.*\)$/i, "").trim();
  if (!name || /hidden|sign-?up|not a live|unknown|n\/a/i.test(name)) return "Broker";
  return name;
}

function money(value: number | null | undefined): string {
  return value == null ? "Rate not posted" : `$${value.toLocaleString("en-US")}`;
}

function cargoLine(load: LoadRecord): string {
  return [
    load.equipment || "",
    formatLoadSize(load.loadSize),
    load.weightLbs != null ? `${load.weightLbs.toLocaleString("en-US")} lbs` : "",
    load.lengthLabel || (load.lengthFt != null ? `${load.lengthFt} ft` : ""),
    load.commodity || "",
  ].filter(Boolean).join(" · ") || "Not listed";
}

function profileValue(value: string, fallback: string): string {
  return value.trim() || fallback;
}

export function buildPickEmail(
  load: LoadRecord,
  driver: DriverRecord | null,
  roster: DriverRecord[],
  profile: DispatcherProfile,
): { subject: string; body: string } {
  const broker = brokerCompanyName(load);
  const dispatcher = profileValue(profile.dispatcherName, "[Dispatcher Name]");
  const company = profileValue(profile.companyName, "[Company Name]");
  const address = profileValue(profile.companyAddress, "[Company Address]");
  const phone = profileValue(profile.companyPhone, "[Company Phone]");
  const usdot = profileValue(profile.usdot, "[USDOT]");
  const mc = profileValue(profile.mcNumber, "[MC]");
  const origin = `${load.originCity}, ${load.originState}`;
  const destination = `${load.destCity}, ${load.destState}`;
  const fleet = roster.filter((item) => !item.id.startsWith("eld-"));
  const availableEquipment = [...new Set(
    fleet.filter((item) => item.dutyStatus === "available").map((item) => item.equipment).filter(Boolean),
  )];
  const fleetLines = fleet.length
    ? fleet.map((item) => {
        const assigned = driver && item.id === driver.id;
        const mark = assigned ? " ← assigned to this load" : item.dutyStatus === "available" ? " ← available" : "";
        return `- ${item.name} · Truck ${item.truckNumber} · ${item.equipment} · ${dutyLabel(item.dutyStatus)}${mark}`;
      })
    : ["- No trucks are currently listed on the Manage Drivers roster."];
  const subject = `Available capacity for ${load.id}: ${origin} -> ${destination}`;
  const body = [
    `Hello ${broker} team,`,
    "",
    `I am ${dispatcher} reaching out to you from ${company}. This is our USDOT #${usdot} and MC #${mc}.`,
    `Company address: ${address}`,
    `Company phone: ${phone}`,
    "",
    "Our available fleet of trucks:",
    ...fleetLines,
    "",
    availableEquipment.length
      ? `Available equipment: ${availableEquipment.join(", ")}.`
      : "Available equipment: none marked Available on the roster right now.",
    driver
      ? `Assigned driver and truck: ${driver.name}, truck ${driver.truckNumber}, ${driver.equipment}.`
      : "Assigned driver and truck: not selected yet.",
    "",
    `Our drivers are ready to provide the service to pick up and deliver the posted load ${origin} -> ${destination}.`,
    `Pickup Date: ${load.pickupDate || "TBD"}`,
    `Equipment/Cargo: ${cargoLine(load)}`,
    `Load ID: ${load.id}`,
    `Rate: ${money(load.postedRate)}`,
    "",
    "Thank you for the opportunity. We are ready to cover this load.",
    "",
    dispatcher,
    company,
    address,
    phone,
    `USDOT #${usdot} · MC #${mc}`,
  ].join("\n");
  return { subject, body };
}

export function safeHttpUrl(value: string | null | undefined): string {
  const raw = String(value ?? "").trim();
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

export function originalPostingAction(load: { source?: string; sourceUrl?: string; sourceKind?: string }): {
  href: string;
  label: string;
  loginNote: string;
  sampleNote: string;
} {
  const source = String(load.source ?? "");
  const href = safeHttpUrl(load.sourceUrl);
  const labels: Record<string, string> = {
    Trulos: "Open original load on Trulos ↗",
    "TQL Carrier Dashboard": "Open on TQL Carrier Dashboard ↗",
    "123Loadboard": "Open on 123Loadboard ↗",
    "DAT One": "Open on DAT One ↗",
    "Trucker Tools": "Open on Trucker Tools ↗",
  };
  const loginBoards = new Set(["TQL Carrier Dashboard", "123Loadboard", "DAT One", "Trucker Tools"]);
  return {
    href,
    label: labels[source] ?? (source ? `Open original load on ${source} ↗` : "Open original load ↗"),
    loginNote: loginBoards.has(source) ? "Board login required for broker contact / booking" : "",
    sampleNote: load.sourceKind === "sample"
      ? (href ? "Sample load — not a live posting." : "Sample load — no original board posting.")
      : (!href ? "No original board posting URL is available." : ""),
  };
}

export function mailtoHref(to: string, subject: string, body: string): string {
  const params = new URLSearchParams({ subject, body });
  return `mailto:${encodeURIComponent(to)}?${params.toString()}`;
}
