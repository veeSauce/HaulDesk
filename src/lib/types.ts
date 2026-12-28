export type SourceKind = "live" | "cached" | "sample" | "simulated";

export type LoadRecord = {
  id: string;
  source: string;
  sourceId: string;
  sourceUrl: string;
  sourceKind: SourceKind;
  originCity: string;
  originState: string;
  destCity: string;
  destState: string;
  equipment: string;
  equipmentGroup: string;
  equipmentCode?: string;
  equipmentClass?: string;
  equipmentClasses?: string[];
  equipmentSubtype?: string;
  loadSize: string;
  weightLbs: number | null;
  lengthFt?: number | null;
  lengthLabel?: string;
  commodity?: string;
  pickupDate: string;
  loadedMiles: number | null;
  loadedMilesBasis: string;
  deadheadMiles: number | null;
  destDeadheadMiles?: number | null;
  ageMinutes?: number | null;
  ageLabel?: string;
  capacity?: string;
  contact?: string;
  csDtp?: string;
  postedRate: number | null;
  rateNote: string;
  loadedRpm: number | null;
  allInRpm: number | null;
  broker: string;
  brokerEmail?: string;
  brokerPhone?: string;
  brokerMc?: string;
  brokerDot?: string;
  seenOn?: string[];
  alsoOn?: string[];
  qualityScore: number;
  scoreBasis: string;
  scoreBreakdown: Record<string, number>;
  counterOffer: number | null;
  meetsTargetRpm: boolean;
  withinMaxDeadhead: boolean;
  equipmentMatch: number;
  destMatch?: {
    kind: "match" | "near" | "corridor";
    milesFromTarget: number | null;
    label: string;
  };
};

export type SourceStatus = {
  id: string;
  board: string;
  url: string;
  kind: SourceKind;
  ok: boolean;
  loads: number;
  withRate: number;
  fetchedAt: string | null;
  note: string;
  badge?: string;
};

export type ScoutResult = {
  fetchedAt: string;
  origin: string;
  equipment: string;
  targetRpm: number;
  maxDeadhead: number;
  pickupDate?: string;
  dateStart?: string;
  dateEnd?: string;
  destDeadhead?: number;
  loadType?: "both" | "full" | "partial";
  lengthFt?: number | null;
  includeDeadhead?: boolean;
  searchBackHours?: number;
  destination?: string;
  equipmentMode?: "all" | "only";
  maxWeightLbs?: number | null;
  classCaps?: string;
  cargoSchema?: number;
  pickupSchema?: number;
  equipmentSchema?: number;
  truck: { lat: number; lon: number } | null;
  sources: SourceStatus[];
  loads: LoadRecord[];
  topPicks: LoadRecord[];
  summary: {
    total: number;
    withRate: number;
    liveLoads: number;
    sampleLoads: number;
    topAllInRpm: number | null;
    targetMatches: number;
    duplicatesMerged: number;
  };
};

export type CarrierRecord = {
  query: string;
  queryType: "usdot" | "mc";
  found: boolean;
  source: "FMCSA SAFER Company Snapshot";
  sourceKind: "live" | "cached";
  fetchedAt: string;
  legalName: string;
  dbaName: string;
  usdot: string;
  mcNumbers: string;
  usdotStatus: string;
  operatingAuthority: string;
  outOfServiceDate: string;
  outOfService: boolean;
  entityType: string;
  physicalAddress: string;
  phone: string;
  redFlags: string[];
  snapshotUrl: string;
};

export type WeatherAlert = {
  id: string;
  event: string;
  severity: string;
  headline: string;
  area: string;
  onset: string | null;
  ends: string | null;
  states: string[];
  sourceKind: "live" | "cached" | "unavailable";
};

export type DriverMilestone =
  | "assigned"
  | "arrived_pickup"
  | "loaded"
  | "in_transit"
  | "delivered";

export type LatLon = { lat: number; lon: number };

export type Corridor = {
  id: string;
  name: string;
  highways: string;
  states: string[];
  waypoints: LatLon[];
  cruiseMph: number;
};

export type InsuranceStatus = "active" | "expiring_soon" | "expired" | "pending";

export type DriverRecord = {
  id: string;
  name: string;
  truckNumber: string;
  equipment: string;
  homeBase: string;
  phone: string;
  email: string;
  cdlExpires: string;
  medicalExpires: string;
  hosDriveRemainingMin: number;
  hosDutyRemainingMin: number;
  corridorId: string;
  dutyStatus: string;
  insuranceStatus: InsuranceStatus;
  insuranceCompany: string;
  insuranceAgentName: string;
  insuranceAgentPhone: string;
  insuranceAgentEmail: string;
  insurancePolicyNumber: string;
  insuranceExpires: string | null;
};

export type AssignmentRecord = {
  id: string;
  loadId: string;
  driverId: string;
  load: LoadRecord;
  milestone: DriverMilestone;
  assignedAt: string;
  updatedAt: string;
  expectedDropoff: string | null;
  active: boolean;
};

export type Concern = {
  id: string;
  driverId: string;
  severity: "critical" | "warning" | "info";
  category: "hos" | "speed" | "weather" | "compliance" | "eta" | "eld";
  title: string;
  detail: string;
};

export type LiveDriver = DriverRecord & {
  telemetryKind: "simulated" | "live";
  telemetryLabel: string;
  corridor: Corridor;
  position: LatLon & { heading: number; speedMph: number; progress: number };
  assignment: AssignmentRecord | null;
  remainingMiles: number | null;
  etaIso: string | null;
  etaStatus: "On Time" | "At Risk" | "Delayed" | "Idle";
  weatherAlerts: WeatherAlert[];
  concerns: Concern[];
  hosDriveRemainingMinLive: number;
  hosDutyRemainingMinLive: number;
};

export type AgentEvent = {
  id: number;
  createdAt: string;
  kind: string;
  severity: string;
  message: string;
  meta: Record<string, unknown> | null;
};
