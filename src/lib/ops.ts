import { sql } from "@/lib/db";
import { corridorById } from "@/lib/corridors";
import { ensureDriverInsuranceColumns, mapDriverRow } from "@/lib/drivers";
import { liveEldVehicles, type EldVehicle } from "@/lib/eld";
import { geocode, interpolateRoute, parseOrigin, roadMi, routeMiles } from "@/lib/geo";
import { alertsForStates, weatherDelayMinutes } from "@/lib/weather";
import type {
  AgentEvent,
  AssignmentRecord,
  Concern,
  DriverMilestone,
  DriverRecord,
  LiveDriver,
  LoadRecord,
} from "@/lib/types";

type DriverRow = {
  id: string;
  name: string;
  truck_number: string;
  equipment: string;
  home_base: string;
  phone: string;
  cdl_expires: string | Date;
  medical_expires: string | Date;
  hos_drive_remaining_min: number;
  hos_duty_remaining_min: number;
  corridor_id: string;
  duty_status: string;
};

type AssignmentRow = {
  id: string;
  load_id: string;
  driver_id: string;
  load_json: LoadRecord;
  milestone: DriverMilestone;
  assigned_at: string | Date;
  updated_at: string | Date;
  expected_dropoff: string | Date | null;
  active: boolean;
};

function isoTs(value: string | Date | null): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapDriver(row: DriverRow): DriverRecord {
  return mapDriverRow({
    ...row,
    insurance_status: "insurance_status" in row ? String((row as DriverRow & { insurance_status?: string }).insurance_status ?? "pending") : "pending",
    insurance_company: (row as DriverRow & { insurance_company?: string }).insurance_company ?? "",
    insurance_agent_name: (row as DriverRow & { insurance_agent_name?: string }).insurance_agent_name ?? "",
    insurance_agent_phone: (row as DriverRow & { insurance_agent_phone?: string }).insurance_agent_phone ?? "",
    insurance_agent_email: (row as DriverRow & { insurance_agent_email?: string }).insurance_agent_email ?? "",
    insurance_policy_number: (row as DriverRow & { insurance_policy_number?: string }).insurance_policy_number ?? "",
    insurance_expires: (row as DriverRow & { insurance_expires?: string | Date | null }).insurance_expires ?? null,
    email: (row as DriverRow & { email?: string }).email ?? "",
  });
}

function mapAssignment(row: AssignmentRow): AssignmentRecord {
  const load = typeof row.load_json === "string" ? (JSON.parse(row.load_json) as LoadRecord) : row.load_json;
  return {
    id: row.id,
    loadId: row.load_id,
    driverId: row.driver_id,
    load,
    milestone: row.milestone,
    assignedAt: isoTs(row.assigned_at) ?? new Date().toISOString(),
    updatedAt: isoTs(row.updated_at) ?? new Date().toISOString(),
    expectedDropoff: isoTs(row.expected_dropoff),
    active: Boolean(row.active),
  };
}

export async function logEvent(
  kind: string,
  message: string,
  severity = "info",
  meta: Record<string, unknown> | null = null,
) {
  await sql("insert into agent_events (kind, severity, message, meta) values ($1, $2, $3, $4::jsonb)", [
    kind,
    severity,
    message,
    meta ? JSON.stringify(meta) : null,
  ]);
}

export async function recentEvents(limit = 40): Promise<AgentEvent[]> {
  const rows = await sql<{
    id: number;
    created_at: string | Date;
    kind: string;
    severity: string;
    message: string;
    meta: Record<string, unknown> | null;
  }>("select id, created_at, kind, severity, message, meta from agent_events order by id desc limit $1", [limit]);
  return rows.map((row) => ({
    id: Number(row.id),
    createdAt: isoTs(row.created_at) ?? new Date().toISOString(),
    kind: row.kind,
    severity: row.severity,
    message: row.message,
    meta: row.meta,
  }));
}

export async function listDrivers(): Promise<DriverRecord[]> {
  await ensureDriverInsuranceColumns();
  const rows = await sql<DriverRow>("select * from drivers order by name");
  return rows.map(mapDriver);
}

export async function activeAssignments(): Promise<AssignmentRecord[]> {
  const rows = await sql<AssignmentRow>("select * from assignments where active = true order by assigned_at desc");
  return rows.map(mapAssignment);
}

function daysUntil(dateStr: string): number {
  const target = new Date(`${dateStr}T00:00:00Z`).getTime();
  const today = new Date();
  const utc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.round((target - utc) / 86_400_000);
}

function progressFor(driver: DriverRecord, assignment: AssignmentRecord | null, now: number): number {
  if (!assignment || assignment.milestone === "delivered") return 0.04;
  if (assignment.milestone === "assigned" || assignment.milestone === "arrived_pickup") return 0.02;
  const started = new Date(assignment.assignedAt).getTime();
  const corridor = corridorById(driver.corridorId);
  const miles = Math.max(40, routeMiles(corridor.waypoints));
  const hours = miles / Math.max(35, corridor.cruiseMph || 55);
  const elapsedH = Math.max(0, (now - started) / 3_600_000);
  const base = assignment.milestone === "loaded" ? 0.06 : 0.12;
  return Math.min(0.96, base + (elapsedH / hours) * 0.8);
}

function etaStatus(eta: Date | null, expected: string | null, delayMin: number): LiveDriver["etaStatus"] {
  if (!eta || !expected) return "Idle";
  const slipMin = (eta.getTime() - new Date(expected).getTime()) / 60000;
  if (slipMin > 30 || delayMin >= 90) return "Delayed";
  if (slipMin > -20 || delayMin >= 30) return "At Risk";
  return "On Time";
}

async function simulatedFleet(): Promise<LiveDriver[]> {
  const [drivers, assignments] = await Promise.all([listDrivers(), activeAssignments()]);
  const byDriver = new Map(assignments.map((a) => [a.driverId, a]));
  const now = Date.now();
  const weatherByCorridor = new Map<string, Awaited<ReturnType<typeof alertsForStates>>>();
  const uniqueCorridors = [...new Set(drivers.map((d) => d.corridorId))];
  await Promise.all(
    uniqueCorridors.map(async (id) => {
      weatherByCorridor.set(id, await alertsForStates(corridorById(id).states));
    }),
  );
  const homeStates = [...new Set(drivers.flatMap((driver) => {
    if (byDriver.get(driver.id)) return [];
    const home = parseOrigin(driver.homeBase);
    return home ? [home.state] : [];
  }))];
  const weatherByHome = new Map<string, Awaited<ReturnType<typeof alertsForStates>>>();
  await Promise.all(homeStates.map(async (state) => {
    weatherByHome.set(state, await alertsForStates([state]));
  }));

  return drivers.map((driver) => {
    const assignment = byDriver.get(driver.id) ?? null;
    const home = !assignment ? parseOrigin(driver.homeBase) : null;
    const homePoint = home ? geocode(home.city, home.state) : null;
    const corridor = !assignment && home && homePoint
      ? {
          id: driver.corridorId,
          name: `${driver.homeBase} home`,
          highways: "Home base",
          states: [home.state],
          waypoints: [homePoint, homePoint],
          cruiseMph: 0,
        }
      : corridorById(driver.corridorId);
    const progress = progressFor(driver, assignment, now);
    const point = interpolateRoute(corridor.waypoints, progress);
    const moving = Boolean(assignment && ["loaded", "in_transit"].includes(assignment.milestone) && corridor.cruiseMph > 0);
    const speedMph = moving ? corridor.cruiseMph + ((now / 15000 + driver.id.length) % 5) - 1 : 0;
    const dest = assignment
      ? geocode(assignment.load.destCity, assignment.load.destState) ?? corridor.waypoints[corridor.waypoints.length - 1]
      : corridor.waypoints[corridor.waypoints.length - 1];
    const remainingMiles = assignment
      ? Math.max(4, Math.round((roadMi(point, dest) ?? routeMiles(corridor.waypoints) * (1 - progress)) ))
      : null;
    const alerts = !assignment && home
      ? weatherByHome.get(home.state) ?? []
      : weatherByCorridor.get(driver.corridorId) ?? [];
    const delayMin = weatherDelayMinutes(alerts);
    const driveHours = remainingMiles != null ? remainingMiles / Math.max(45, speedMph || corridor.cruiseMph || 52) : 0;
    const eta = assignment && remainingMiles != null ? new Date(now + (driveHours * 60 + delayMin) * 60000) : null;
    const hosDrive = Math.max(0, driver.hosDriveRemainingMin - Math.round(((now / 60000) % 40)));
    const hosDuty = Math.max(0, driver.hosDutyRemainingMin - Math.round(((now / 60000) % 40)));
    const concerns: Concern[] = [];
    if (hosDrive <= 120) {
      concerns.push({
        id: `${driver.id}-hos`,
        driverId: driver.id,
        severity: hosDrive <= 60 ? "critical" : "warning",
        category: "hos",
        title: "HOS drive time low",
        detail: `${Math.floor(hosDrive / 60)}h ${hosDrive % 60}m drive remaining on the simulated ELD clock.`,
      });
    }
    if (moving && speedMph >= 67) {
      concerns.push({
        id: `${driver.id}-speed`,
        driverId: driver.id,
        severity: "warning",
        category: "speed",
        title: "Speed / harsh-event watch",
        detail: `Simulated speed ${speedMph.toFixed(0)} mph on ${corridor.highways}. Ready for Motive/Samsara event feed.`,
      });
    }
    const cdlDays = daysUntil(driver.cdlExpires);
    const medDays = daysUntil(driver.medicalExpires);
    if (cdlDays <= 21) {
      concerns.push({
        id: `${driver.id}-cdl`,
        driverId: driver.id,
        severity: cdlDays < 0 ? "critical" : "warning",
        category: "compliance",
        title: cdlDays < 0 ? "CDL expired" : "CDL expiring soon",
        detail: `CDL date ${driver.cdlExpires} (${cdlDays} days).`,
      });
    }
    if (medDays <= 21) {
      concerns.push({
        id: `${driver.id}-med`,
        driverId: driver.id,
        severity: medDays < 0 ? "critical" : "warning",
        category: "compliance",
        title: medDays < 0 ? "Medical card expired" : "Medical card expiring soon",
        detail: `Medical card ${driver.medicalExpires} (${medDays} days).`,
      });
    }
    for (const alert of alerts.filter((a) => a.severity === "Severe" || a.severity === "Extreme").slice(0, 2)) {
      concerns.push({
        id: `${driver.id}-${alert.id}`,
        driverId: driver.id,
        severity: alert.severity === "Extreme" ? "critical" : "warning",
        category: "weather",
        title: alert.event,
        detail: alert.headline,
      });
    }
    const status = assignment ? etaStatus(eta, assignment.expectedDropoff, delayMin) : "Idle";
    if (status === "Delayed" || status === "At Risk") {
      concerns.push({
        id: `${driver.id}-eta`,
        driverId: driver.id,
        severity: status === "Delayed" ? "critical" : "warning",
        category: "eta",
        title: `Delivery ${status}`,
        detail: `Remaining ${remainingMiles} mi on ${corridor.highways}; weather delay estimate ${delayMin} min.`,
      });
    }
    concerns.push({
      id: `${driver.id}-eld`,
      driverId: driver.id,
      severity: "info",
      category: "eld",
      title: "Live Simulated ELD Telemetry",
      detail: "Ready for Motive/Samsara feed. Positions follow real interstate coordinates and are not a live GPS device.",
    });

    return {
      ...driver,
      telemetryKind: "simulated" as const,
      telemetryLabel: "ELD: Simulated — corridor position, not a live GPS device",
      corridor,
      position: { ...point, speedMph: Number(speedMph.toFixed(1)), progress },
      assignment,
      remainingMiles,
      etaIso: eta?.toISOString() ?? null,
      etaStatus: status,
      weatherAlerts: alerts,
      concerns,
      hosDriveRemainingMinLive: hosDrive,
      hosDutyRemainingMinLive: hosDuty,
    };
  });
}

function normKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function matchVehicle(driver: LiveDriver, vehicles: EldVehicle[], used: Set<string>): EldVehicle | null {
  const truck = normKey(driver.truckNumber);
  const name = normKey(driver.name);
  const found = vehicles.find((vehicle) => {
    if (used.has(vehicle.id)) return false;
    const number = normKey(vehicle.vehicleNumber || vehicle.name);
    const driverName = normKey(vehicle.driverName);
    return (truck && number && (number === truck || number.includes(truck) || truck.includes(number))) || (name && driverName && driverName === name);
  });
  return found ?? null;
}

function applyLiveVehicle(driver: LiveDriver, vehicle: EldVehicle, providerLabel: string): LiveDriver {
  const concerns = driver.concerns.filter((concern) => concern.category !== "eld" && concern.category !== "speed");
  if (vehicle.speedMph >= 67) {
    concerns.push({
      id: `${driver.id}-speed`,
      driverId: driver.id,
      severity: "warning",
      category: "speed",
      title: "Speed / harsh-event watch",
      detail: `Live speed ${vehicle.speedMph.toFixed(0)} mph from ${providerLabel}.`,
    });
  }
  concerns.push({
    id: `${driver.id}-eld`,
    driverId: driver.id,
    severity: "info",
    category: "eld",
    title: `ELD: Live (${providerLabel})`,
    detail: `Live location from ${providerLabel}${vehicle.locatedAt ? ` at ${vehicle.locatedAt}` : ""}.`,
  });
  return {
    ...driver,
    telemetryKind: "live",
    telemetryLabel: `ELD: Live (${providerLabel}) — location from the connected provider`,
    position: {
      lat: vehicle.lat,
      lon: vehicle.lon,
      heading: vehicle.heading,
      speedMph: Number(vehicle.speedMph.toFixed(1)),
      progress: driver.position.progress,
    },
    concerns,
  };
}

function liveOnlyDriver(vehicle: EldVehicle, providerLabel: string, template: LiveDriver): LiveDriver {
  const id = `eld-${vehicle.id}`;
  return {
    ...template,
    id,
    name: vehicle.driverName || vehicle.name || "ELD vehicle",
    truckNumber: vehicle.vehicleNumber || vehicle.name || vehicle.id,
    equipment: "ELD vehicle",
    homeBase: "ELD",
    phone: "",
    email: "",
    dutyStatus: vehicle.speedMph > 3 ? "on_load" : "available",
    insuranceStatus: "pending",
    insuranceCompany: "",
    insuranceAgentName: "",
    insuranceAgentPhone: "",
    insuranceAgentEmail: "",
    insurancePolicyNumber: "",
    insuranceExpires: null,
    telemetryKind: "live",
    telemetryLabel: `ELD: Live (${providerLabel}) — location from the connected provider`,
    position: {
      lat: vehicle.lat,
      lon: vehicle.lon,
      heading: vehicle.heading,
      speedMph: Number(vehicle.speedMph.toFixed(1)),
      progress: 0,
    },
    assignment: null,
    remainingMiles: null,
    etaIso: null,
    etaStatus: "Idle",
    concerns: [
      {
        id: `${id}-eld`,
        driverId: id,
        severity: "info",
        category: "eld",
        title: `ELD: Live (${providerLabel})`,
        detail: `Live vehicle ${vehicle.vehicleNumber || vehicle.name} from ${providerLabel}.`,
      },
    ],
  };
}

export async function liveFleet(): Promise<LiveDriver[]> {
  const simulated = await simulatedFleet();
  const live = await liveEldVehicles().catch(() => null);
  if (!live?.live) return simulated;
  const used = new Set<string>();
  const merged = simulated.map((driver) => {
    const vehicle = matchVehicle(driver, live.vehicles, used);
    if (!vehicle) return driver;
    used.add(vehicle.id);
    return applyLiveVehicle(driver, vehicle, live.providerLabel);
  });
  const template = simulated[0];
  if (!template) return merged;
  for (const vehicle of live.vehicles) {
    if (used.has(vehicle.id)) continue;
    merged.push(liveOnlyDriver(vehicle, live.providerLabel, template));
  }
  return merged;
}

export async function assignLoad(driverId: string, load: LoadRecord): Promise<AssignmentRecord> {
  const drivers = await sql<{ id: string }>("select id from drivers where id = $1", [driverId]);
  if (!drivers[0]) throw new Error("Unknown driver");
  if (!load?.id || !load.originCity || !load.destCity) throw new Error("Load is missing required fields");
  await sql("update assignments set active = false, updated_at = now() where driver_id = $1 and active = true", [driverId]);
  const miles = (load.loadedMiles ?? 300) + (load.deadheadMiles ?? 0);
  const hours = miles / 52 + 1.5;
  const expected = new Date(Date.now() + hours * 3600_000).toISOString();
  const id = `asg-${driverId}-${Date.now()}`;
  await sql(
    `insert into assignments (id, load_id, driver_id, load_json, milestone, expected_dropoff, active)
     values ($1, $2, $3, $4::jsonb, 'assigned', $5, true)`,
    [id, load.id, driverId, JSON.stringify(load), expected],
  );
  await sql("update drivers set duty_status = 'on_load' where id = $1", [driverId]);
  await logEvent(
    "dispatch",
    `Assigned ${load.originCity}, ${load.originState} → ${load.destCity}, ${load.destState} to driver ${driverId}.`,
    "info",
    { driverId, loadId: load.id, source: load.source, sourceKind: load.sourceKind },
  );
  const rows = await sql<AssignmentRow>("select * from assignments where id = $1", [id]);
  return mapAssignment(rows[0]);
}

const MILESTONES: DriverMilestone[] = ["assigned", "arrived_pickup", "loaded", "in_transit", "delivered"];

export async function updateMilestone(driverId: string, milestone: DriverMilestone): Promise<AssignmentRecord> {
  if (!MILESTONES.includes(milestone)) throw new Error("Unknown milestone");
  const rows = await sql<AssignmentRow>(
    "select * from assignments where driver_id = $1 and active = true order by assigned_at desc limit 1",
    [driverId],
  );
  if (!rows[0]) throw new Error("Driver has no active assignment");
  const active = milestone !== "delivered";
  await sql("update assignments set milestone = $1, updated_at = now(), active = $2 where id = $3", [
    milestone,
    active,
    rows[0].id,
  ]);
  await sql("update drivers set duty_status = $1 where id = $2", [
    milestone === "delivered" ? "available" : "on_load",
    driverId,
  ]);
  await logEvent("driver", `Driver ${driverId} marked ${milestone.replace("_", " ")}.`, "info", { driverId, milestone });
  const updated = await sql<AssignmentRow>("select * from assignments where id = $1", [rows[0].id]);
  return mapAssignment(updated[0]);
}
