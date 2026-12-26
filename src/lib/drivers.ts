import { sql } from "@/lib/db";
import {
  EQUIPMENT_TYPES,
  normalizeDutyStatus,
  normalizeInsuranceStatus,
  type DutyStatus,
} from "@/lib/driver-labels";
import { parseOrigin } from "@/lib/geo";
import type { DriverRecord, InsuranceStatus } from "@/lib/types";

export {
  DUTY_STATUSES,
  EQUIPMENT_TYPES,
  INSURANCE_STATUSES,
  dutyLabel,
  insuranceLabel,
  normalizeDutyStatus,
  normalizeInsuranceStatus,
} from "@/lib/driver-labels";

export type DriverInput = {
  name: string;
  truckNumber: string;
  equipment: string;
  homeBase: string;
  phone: string;
  email?: string;
  dutyStatus: string;
  insuranceStatus?: string;
  insuranceCompany?: string;
  insuranceAgentName?: string;
  insuranceAgentPhone?: string;
  insuranceAgentEmail?: string;
  insurancePolicyNumber?: string;
  insuranceExpires?: string | null;
};

type DriverRow = {
  id: string;
  name: string;
  truck_number: string;
  equipment: string;
  home_base: string;
  phone: string;
  email: string | null;
  cdl_expires: string | Date;
  medical_expires: string | Date;
  hos_drive_remaining_min: number;
  hos_duty_remaining_min: number;
  corridor_id: string;
  duty_status: string;
  insurance_status: string | null;
  insurance_company: string | null;
  insurance_agent_name: string | null;
  insurance_agent_phone: string | null;
  insurance_agent_email: string | null;
  insurance_policy_number: string | null;
  insurance_expires: string | Date | null;
};

const schemaReady = globalThis as unknown as { driverInsuranceReady?: Promise<void> };

function isoDate(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function daysUntil(dateStr: string): number {
  const target = new Date(`${dateStr}T00:00:00Z`).getTime();
  const today = new Date();
  const utc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.round((target - utc) / 86_400_000);
}

export function insuranceDisplayStatus(stored: string | null | undefined, expires: string | null): InsuranceStatus {
  const status = normalizeInsuranceStatus(stored);
  if (expires) {
    const days = daysUntil(expires);
    if (days < 0) return "expired";
    if (status === "pending") return "pending";
    if (days <= 30) return "expiring_soon";
    return "active";
  }
  return status;
}

export function corridorForHome(homeBase: string): string {
  const parsed = parseOrigin(homeBase);
  const state = parsed?.state ?? "";
  if (state === "IL" || state === "IN" || state === "WI") return "idle-chi";
  if (state === "GA" || state === "FL" || state === "SC") return "atl-mia";
  if (state === "TX" || state === "AZ" || state === "NM") return "dal-phx";
  if (state === "CO" || state === "KS") return "den-mci";
  if (state === "NJ" || state === "NY" || state === "PA" || state === "OH") return "ewr-cle";
  return "idle-chi";
}

export async function ensureDriverInsuranceColumns(): Promise<void> {
  schemaReady.driverInsuranceReady ??= (async () => {
    await sql(`alter table drivers add column if not exists insurance_status text not null default 'pending'`);
    await sql(`alter table drivers add column if not exists insurance_company text not null default ''`);
    await sql(`alter table drivers add column if not exists insurance_agent_name text not null default ''`);
    await sql(`alter table drivers add column if not exists insurance_agent_phone text not null default ''`);
    await sql(`alter table drivers add column if not exists insurance_agent_email text not null default ''`);
    await sql(`alter table drivers add column if not exists insurance_policy_number text not null default ''`);
    await sql(`alter table drivers add column if not exists insurance_expires date`);
    await sql(`alter table drivers add column if not exists email text not null default ''`);
  })().catch((error: unknown) => {
    schemaReady.driverInsuranceReady = undefined;
    throw error;
  });
  await schemaReady.driverInsuranceReady;
}

export function mapDriverRow(row: DriverRow): DriverRecord {
  const expires = isoDate(row.insurance_expires);
  return {
    id: row.id,
    name: row.name,
    truckNumber: row.truck_number,
    equipment: row.equipment,
    homeBase: row.home_base,
    phone: row.phone,
    email: row.email ?? "",
    cdlExpires: isoDate(row.cdl_expires) ?? "",
    medicalExpires: isoDate(row.medical_expires) ?? "",
    hosDriveRemainingMin: Number(row.hos_drive_remaining_min),
    hosDutyRemainingMin: Number(row.hos_duty_remaining_min),
    corridorId: row.corridor_id,
    dutyStatus: normalizeDutyStatus(row.duty_status),
    insuranceStatus: insuranceDisplayStatus(row.insurance_status, expires),
    insuranceCompany: row.insurance_company ?? "",
    insuranceAgentName: row.insurance_agent_name ?? "",
    insuranceAgentPhone: row.insurance_agent_phone ?? "",
    insuranceAgentEmail: row.insurance_agent_email ?? "",
    insurancePolicyNumber: row.insurance_policy_number ?? "",
    insuranceExpires: expires,
  };
}

function cleanText(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

function requireHomeBase(value: string): string {
  const parsed = parseOrigin(value);
  if (!parsed) throw new Error("Home city must look like Chicago, IL.");
  return `${parsed.city}, ${parsed.state}`;
}

function requireEquipment(value: string): string {
  const match = EQUIPMENT_TYPES.find((item) => item.toLowerCase() === value.trim().toLowerCase());
  if (!match) throw new Error("Equipment must be Dry Van, Reefer, or Flatbed.");
  return match;
}

function optionalDate(value: unknown): string | null {
  const text = cleanText(value, 10);
  if (!text) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error("Insurance expiration must be a date.");
  return text;
}

function readInsurance(input: DriverInput) {
  const expires = optionalDate(input.insuranceExpires);
  const stored = normalizeInsuranceStatus(input.insuranceStatus);
  return {
    status: insuranceDisplayStatus(stored, expires),
    company: cleanText(input.insuranceCompany, 80),
    agentName: cleanText(input.insuranceAgentName, 80),
    agentPhone: cleanText(input.insuranceAgentPhone, 40),
    agentEmail: cleanText(input.insuranceAgentEmail, 120),
    policyNumber: cleanText(input.insurancePolicyNumber, 40),
    expires,
  };
}

function readProfile(input: DriverInput) {
  const name = cleanText(input.name, 80);
  const truckNumber = cleanText(input.truckNumber, 20);
  const phone = cleanText(input.phone, 40);
  const email = cleanText(input.email, 120);
  if (name.length < 2) throw new Error("Driver name is required.");
  if (!truckNumber) throw new Error("Truck number is required.");
  if (!phone) throw new Error("Phone number is required.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Driver email must be a valid email address.");
  return {
    name,
    truckNumber,
    equipment: requireEquipment(input.equipment),
    homeBase: requireHomeBase(input.homeBase),
    phone,
    email,
    dutyStatus: normalizeDutyStatus(input.dutyStatus || "available"),
  };
}

async function activeAssignment(driverId: string): Promise<{ load_id: string } | null> {
  const rows = await sql<{ load_id: string }>(
    "select load_id from assignments where driver_id = $1 and active = true limit 1",
    [driverId],
  );
  return rows[0] ?? null;
}

export async function listRoster(): Promise<DriverRecord[]> {
  await ensureDriverInsuranceColumns();
  const rows = await sql<DriverRow>("select * from drivers order by name");
  return rows.map(mapDriverRow);
}

export async function addDriver(input: DriverInput): Promise<DriverRecord> {
  await ensureDriverInsuranceColumns();
  const profile = readProfile(input);
  const insurance = readInsurance(input);
  const id = `drv-${Date.now().toString(36)}`;
  await sql(
    `insert into drivers (
      id, name, truck_number, equipment, home_base, phone, email, cdl_expires, medical_expires,
      hos_drive_remaining_min, hos_duty_remaining_min, corridor_id, duty_status,
      insurance_status, insurance_company, insurance_agent_name, insurance_agent_phone,
      insurance_agent_email, insurance_policy_number, insurance_expires
    ) values (
      $1, $2, $3, $4, $5, $6, $7, '2028-12-31', '2028-12-31',
      660, 840, $8, $9,
      $10, $11, $12, $13, $14, $15, $16
    )`,
    [
      id,
      profile.name,
      profile.truckNumber,
      profile.equipment,
      profile.homeBase,
      profile.phone,
      profile.email,
      corridorForHome(profile.homeBase),
      profile.dutyStatus,
      insurance.status,
      insurance.company,
      insurance.agentName,
      insurance.agentPhone,
      insurance.agentEmail,
      insurance.policyNumber,
      insurance.expires,
    ],
  );
  const rows = await sql<DriverRow>("select * from drivers where id = $1", [id]);
  return mapDriverRow(rows[0]);
}

export async function updateDriver(driverId: string, input: Partial<DriverInput> & { dutyStatus?: string }): Promise<DriverRecord> {
  await ensureDriverInsuranceColumns();
  const currentRows = await sql<DriverRow>("select * from drivers where id = $1", [driverId]);
  if (!currentRows[0]) throw new Error("Unknown driver");
  const current = mapDriverRow(currentRows[0]);
  const profile = readProfile({
    name: input.name ?? current.name,
    truckNumber: input.truckNumber ?? current.truckNumber,
    equipment: input.equipment ?? current.equipment,
    homeBase: input.homeBase ?? current.homeBase,
    phone: input.phone ?? current.phone,
    email: input.email ?? current.email,
    dutyStatus: input.dutyStatus ?? current.dutyStatus,
  });
  const insurance = readInsurance({
    ...profile,
    insuranceStatus: input.insuranceStatus ?? current.insuranceStatus,
    insuranceCompany: input.insuranceCompany ?? current.insuranceCompany,
    insuranceAgentName: input.insuranceAgentName ?? current.insuranceAgentName,
    insuranceAgentPhone: input.insuranceAgentPhone ?? current.insuranceAgentPhone,
    insuranceAgentEmail: input.insuranceAgentEmail ?? current.insuranceAgentEmail,
    insurancePolicyNumber: input.insurancePolicyNumber ?? current.insurancePolicyNumber,
    insuranceExpires: input.insuranceExpires === undefined ? current.insuranceExpires : input.insuranceExpires,
  });
  const active = await activeAssignment(driverId);
  if (active && profile.dutyStatus === "available") {
    throw new Error(`${current.name} is on active load ${active.load_id}. Mark the load delivered before setting Available.`);
  }
  await sql(
    `update drivers set
      name = $2, truck_number = $3, equipment = $4, home_base = $5, phone = $6, email = $7,
      corridor_id = $8, duty_status = $9,
      insurance_status = $10, insurance_company = $11, insurance_agent_name = $12,
      insurance_agent_phone = $13, insurance_agent_email = $14, insurance_policy_number = $15,
      insurance_expires = $16
     where id = $1`,
    [
      driverId,
      profile.name,
      profile.truckNumber,
      profile.equipment,
      profile.homeBase,
      profile.phone,
      profile.email,
      corridorForHome(profile.homeBase),
      profile.dutyStatus,
      insurance.status,
      insurance.company,
      insurance.agentName,
      insurance.agentPhone,
      insurance.agentEmail,
      insurance.policyNumber,
      insurance.expires,
    ],
  );
  const rows = await sql<DriverRow>("select * from drivers where id = $1", [driverId]);
  return mapDriverRow(rows[0]);
}

export async function removeDriver(driverId: string): Promise<void> {
  await ensureDriverInsuranceColumns();
  const rows = await sql<{ id: string; name: string }>("select id, name from drivers where id = $1", [driverId]);
  if (!rows[0]) throw new Error("Unknown driver");
  const active = await activeAssignment(driverId);
  if (active) {
    throw new Error(`${rows[0].name} is on active load ${active.load_id}. Deliver or clear that load before removing the driver.`);
  }
  await sql("delete from assignments where driver_id = $1", [driverId]);
  await sql("delete from drivers where id = $1", [driverId]);
}
