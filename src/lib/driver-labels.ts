import type { InsuranceStatus } from "@/lib/types";

export const DUTY_STATUSES = [
  { value: "available", label: "Available" },
  { value: "on_load", label: "On Load" },
  { value: "off_duty", label: "Off Duty" },
  { value: "in_shop", label: "In Shop" },
] as const;

export const EQUIPMENT_TYPES = ["Dry Van", "Reefer", "Flatbed"] as const;

export const INSURANCE_STATUSES: Array<{ value: InsuranceStatus; label: string }> = [
  { value: "active", label: "Active" },
  { value: "expiring_soon", label: "Expiring Soon" },
  { value: "expired", label: "Expired" },
  { value: "pending", label: "Pending" },
];

export type DutyStatus = (typeof DUTY_STATUSES)[number]["value"];

export function dutyLabel(value: string): string {
  const normalized = normalizeDutyStatus(value);
  return DUTY_STATUSES.find((item) => item.value === normalized)?.label ?? "Available";
}

export function normalizeDutyStatus(value: string): DutyStatus {
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (key === "available") return "available";
  if (key === "off_duty") return "off_duty";
  if (key === "in_shop") return "in_shop";
  if (["on_load", "driving", "assigned", "arrived_pickup", "loaded", "in_transit"].includes(key)) return "on_load";
  return "available";
}

export function insuranceLabel(value: InsuranceStatus): string {
  return INSURANCE_STATUSES.find((item) => item.value === value)?.label ?? "Pending";
}

export function normalizeInsuranceStatus(value: string | null | undefined): InsuranceStatus {
  const key = (value ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (key === "active") return "active";
  if (key === "expiring_soon") return "expiring_soon";
  if (key === "expired") return "expired";
  return "pending";
}
