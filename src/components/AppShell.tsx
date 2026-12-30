"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  browserSpeechAvailable,
  recordClip,
  startBrowserSpeech,
  transcribeWithBackend,
  type SpeechHandle,
} from "@/lib/voice";
import { DriversPanel } from "@/components/DriversPanel";
import { BoardConnectModal } from "@/components/BoardConnectModal";
import { DateRangePicker } from "@/components/DateRangePicker";
import { EquipmentPicker } from "@/components/EquipmentPicker";
import { LoadBoardsMenu } from "@/components/LoadBoardsMenu";
import {
  clearDisplayedExtensionLoads,
  clearExtensionLoads,
  equipmentLabelsForBoards,
  requestExtensionScout,
  requestExtensionStatus,
  syncExtensionLoads,
  type ExtensionBoardStatus,
} from "@/lib/extension-client";
import { PickEmailModal } from "@/components/PickEmailModal";
import { PickLifecycleButton } from "@/components/PickLifecycleButton";
import { SentEmailModal } from "@/components/SentEmailModal";
import type { PickedLoad } from "@/lib/pick-email";
import { cargoDetailLines, formatLoadSize } from "@/lib/cargo";

function uniqueScoutNotes(notes: string[]) {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const note of notes) {
    const text = String(note || "").trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    unique.push(text);
  }
  return unique;
}

function boardFilterFailed(notes: string[], board: RegExp) {
  return notes.some((note) => board.test(note) && / error: /i.test(note));
}

function shortBoardNote(board: string, count: number, failed: boolean) {
  if (failed) return `${board}: 0 loads (filter error)`;
  return `${board}: ${count} load${count === 1 ? "" : "s"}`;
}
import {
  EMPTY_WEIGHT_CAP,
  compactWeightLabel,
  formatWeightCapacity,
  loadPassesEquipmentFilter,
  normalizeWeightCap,
  parseEquipmentSelection,
  parseMaxWeightLbs,
  serializeClassCaps,
  serializeEquipmentSelection,
  type EquipmentClassCode,
  type EquipmentMode,
  type WeightCap,
} from "@/lib/equipment";
import { dutyLabel, insuranceLabel } from "@/lib/driver-labels";
import { applyDestinationPreference } from "@/lib/destination";
import { geocodeCity, parseOrigin } from "@/lib/geo";
import type { LoadBoard } from "@/lib/load-boards";
import { formatPickupDate, formatUsDate, todayIsoDate } from "@/lib/pickup";
import { applyScoutSearchFilters, isBoardLoad, parseLoadType } from "@/lib/search-filters";
import { mergeExtensionLoads, previewExtensionLoads } from "@/lib/extension-preview";
import { localCacheDate, readClientScoutCache, scoutQueryKey, writeClientScoutCache } from "@/lib/scout-query";
import type {
  CarrierRecord,
  DriverMilestone,
  LiveDriver,
  LoadRecord,
  ScoutResult,
  SourceStatus,
} from "@/lib/types";

type PlanId = "base" | "base_voice";
type BillingState = {
  planId: PlanId;
  voiceEnabled: boolean;
  voiceAddonPrice: number;
  sttProvider: "xai" | "browser";
  catalog: Array<{ id: PlanId; name: string; priceMonthly: number; tagline: string; includes: string[] }>;
};

const FleetMap = dynamic(() => import("./FleetMap").then((m) => m.FleetMap), {
  ssr: false,
  loading: () => <div className="map muted" style={{ display: "grid", placeItems: "center" }}>Loading corridor map…</div>,
});

type Tab = "dispatcher" | "safety" | "driver";

function fmtTime(value: string | null | undefined) {
  if (!value) return "—";
  return new Date(value).toLocaleString();
}

function fmtTotalPrice(value: number) {
  const rounded = Math.round(value * 100) / 100;
  return `$${rounded.toLocaleString("en-US", { maximumFractionDigits: rounded % 1 ? 2 : 0 })} total`;
}

function mileageBreakdown(load: LoadRecord, includeDeadhead: boolean) {
  const loaded = load.loadedMiles;
  const deadhead = load.deadheadMiles;
  const total = includeDeadhead
    ? loaded != null && deadhead != null ? loaded + deadhead : loaded
    : loaded;
  const rpm = load.allInRpm != null
    ? `$${load.allInRpm.toFixed(2)}/mi ${includeDeadhead ? "all-in" : "loaded"}`
    : "rate per mile unavailable";
  return includeDeadhead
    ? `${loaded ?? "—"} loaded mi + ${deadhead ?? "—"} DH mi = ${total ?? "—"} mi · ${rpm}`
    : `${loaded ?? "—"} loaded mi · ${rpm}`;
}

function Badge({ kind }: { kind: string }) {
  const cls = kind.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return <span className={`badge ${cls}`}>{kind}</span>;
}

type DatSyncStatus = {
  phase: "idle" | "connecting" | "needs_2fa" | "syncing" | "live" | "blocked" | "failed" | "expired";
  pill: string;
  note: string;
  loadCount: number;
  needsCode: boolean;
  connected: boolean;
  busy: boolean;
  browserAvailable: boolean;
  connectionLabel?: "Live" | "Session Expired" | "Not Connected";
  screenshotAvailable?: boolean;
  updatedAt: string;
};

function extensionSourcesToReplace(
  loads: unknown[],
  notes: string[],
  boards: string[],
  board = "",
): Array<"DAT One" | "Trucker Tools" | "TruckSmarter"> {
  const has = (source: string) => loads.some((load) => load && typeof load === "object" && (load as { source?: string }).source === source);
  const noteFor = (pattern: RegExp) => notes.find((note) => pattern.test(String(note))) || "";
  const blocked = (note: string) => /login wall|not signed in|did not answer|no .* tab/i.test(note);
  const rows: Array<{ source: "DAT One" | "Trucker Tools" | "TruckSmarter"; asked: boolean; note: string }> = [
    { source: "DAT One", asked: boards.includes("dat") || board === "dat" || has("DAT One") || Boolean(noteFor(/dat one/i)), note: noteFor(/dat one/i) },
    { source: "Trucker Tools", asked: boards.includes("truckertools") || board === "truckertools" || has("Trucker Tools") || Boolean(noteFor(/trucker tools/i)), note: noteFor(/trucker tools/i) },
    { source: "TruckSmarter", asked: boards.includes("trucksmarter") || board === "trucksmarter" || has("TruckSmarter") || Boolean(noteFor(/trucksmarter/i)), note: noteFor(/trucksmarter/i) },
  ];
  return rows
    .filter((row) => has(row.source) || (row.asked && Boolean(row.note) && !blocked(row.note)))
    .map((row) => row.source);
}

function datHeaderState(connector: DatConnector | null, scoutBadge: string | undefined, sync: DatSyncStatus | null) {
  if (sync && sync.phase !== "idle") {
    const tone = sync.phase === "live" ? "connected" : sync.phase === "failed" || sync.phase === "blocked" || sync.phase === "expired" ? "auth-failed" : sync.busy || sync.phase === "needs_2fa" ? "busy" : "not-connected";
    return { label: sync.pill, tone, spinning: sync.busy };
  }
  const badge = (connector?.badge || scoutBadge || "NOT CONNECTED").toUpperCase();
  if (badge === "LIVE" || connector?.connected) return { label: "DAT One: Connected", tone: "connected", spinning: false };
  if (badge === "AUTH FAILED") return { label: "DAT One: Auth Failed", tone: "auth-failed", spinning: false };
  return { label: "DAT One: Not Connected", tone: "not-connected", spinning: false };
}

function DatGear() {
  return (
    <svg className="dat-gear" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M19.4 13a7.8 7.8 0 0 0 .1-2l2-1.5-2-3.5-2.4 1a7.7 7.7 0 0 0-1.7-1L15 3h-6l-.4 2.9a7.7 7.7 0 0 0-1.7 1l-2.4-1-2 3.5 2 1.5a7.8 7.8 0 0 0 .1 2l-2 1.5 2 3.5 2.4-1a7.7 7.7 0 0 0 1.7 1L9 21h6l.4-2.9a7.7 7.7 0 0 0 1.7-1l2.4 1 2-3.5-2-1.5ZM12 15.5A3.5 3.5 0 1 1 12 8a3.5 3.5 0 0 1 0 7.5Z" />
    </svg>
  );
}

type DatConnector = {
  configured: boolean;
  connected: boolean;
  badge: string;
  note: string;
  authMode: string;
  userEmailSet: boolean;
  checkedAt: string;
};

type EldConnector = {
  provider: "motive" | "samsara" | "geotab" | "omnitracs";
  providerLabel: string;
  fleetId: string;
  configured: boolean;
  verified: boolean;
  live: boolean;
  badge: string;
  note: string;
  vehicleCount: number;
  fields: Array<{ name: string; label: string; required: boolean; secret: boolean; set: boolean }>;
};

const ELD_PROVIDER_FIELDS: Record<EldConnector["provider"], EldConnector["fields"]> = {
  motive: [
    { name: "MOTIVE_API_KEY", label: "API Key / Token", required: true, secret: true, set: false },
    { name: "MOTIVE_COMPANY_ID", label: "Fleet / Org ID", required: false, secret: false, set: false },
  ],
  samsara: [
    { name: "SAMSARA_API_TOKEN", label: "API Key / Token", required: true, secret: true, set: false },
    { name: "SAMSARA_ORG_ID", label: "Fleet / Org ID", required: false, secret: false, set: false },
  ],
  geotab: [
    { name: "GEOTAB_USERNAME", label: "Username", required: true, secret: true, set: false },
    { name: "GEOTAB_PASSWORD", label: "Password", required: true, secret: true, set: false },
    { name: "GEOTAB_DATABASE", label: "Database / Fleet ID", required: false, secret: false, set: false },
    { name: "GEOTAB_SERVER", label: "Server", required: false, secret: false, set: false },
  ],
  omnitracs: [
    { name: "OMNITRACS_API_TOKEN", label: "API Key / Token", required: true, secret: true, set: false },
    { name: "OMNITRACS_COMPANY_ID", label: "Fleet / Org ID", required: false, secret: false, set: false },
  ],
};

export function AppShell() {
  const [tab, setTab] = useState<Tab>("dispatcher");
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [origin, setOrigin] = useState("Chicago, IL");
  const [preferredDest, setPreferredDest] = useState("");
  const [dateStart, setDateStart] = useState(todayIsoDate);
  const [dateEnd, setDateEnd] = useState(todayIsoDate);
  const [equipmentCodes, setEquipmentCodes] = useState<EquipmentClassCode[]>(["V"]);
  const [equipmentMode, setEquipmentMode] = useState<EquipmentMode>("all");
  const [weightLbs, setWeightLbs] = useState("");
  const [weightCap, setWeightCap] = useState<WeightCap>(EMPTY_WEIGHT_CAP);
  const [assignedOpen, setAssignedOpen] = useState(false);
  const equipment = serializeEquipmentSelection(equipmentCodes);
  const [targetRpm, setTargetRpm] = useState("2.25");
  const [maxDeadhead, setMaxDeadhead] = useState("150");
  const [destDeadhead, setDestDeadhead] = useState("150");
  const [loadType, setLoadType] = useState<"both" | "full" | "partial">("both");
  const [lengthFt, setLengthFt] = useState("");
  const [includeDeadhead, setIncludeDeadhead] = useState(true);
  const [searchBackHours, setSearchBackHours] = useState("24");
  const [scout, setScout] = useState<ScoutResult | null>(null);
  const [boardSources, setBoardSources] = useState<SourceStatus[]>([]);
  const [scouting, setScouting] = useState(false);
  const [error, setError] = useState("");
  const [filterOrigin, setFilterOrigin] = useState("");
  const [filterEquip, setFilterEquip] = useState("all");
  const [filterRpm, setFilterRpm] = useState("");
  const [filterDh, setFilterDh] = useState("");
  const [filterSource, setFilterSource] = useState("all");
  const [carrierQ, setCarrierQ] = useState("44110");
  const [carrierType, setCarrierType] = useState<"usdot" | "mc">("usdot");
  const [carrier, setCarrier] = useState<CarrierRecord | null>(null);
  const [fleet, setFleet] = useState<LiveDriver[]>([]);
  const [selectedDriver, setSelectedDriver] = useState<string>("drv-maya");
  const [assignLoadId, setAssignLoadId] = useState<string | null>(null);
  const [assignDriver, setAssignDriver] = useState("drv-nina");
  const [query, setQuery] = useState("");
  const [agentOpen, setAgentOpen] = useState(false);
  const [chat, setChat] = useState<Array<{ id: number; role: "user" | "agent"; text: string }>>([]);
  const [agentBusy, setAgentBusy] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const agentInputRef = useRef<HTMLInputElement | null>(null);
  const chatIdRef = useRef(0);
  const [billing, setBilling] = useState<BillingState | null>(null);
  const [billingOpen, setBillingOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [datOpen, setDatOpen] = useState(false);
  const [datConnector, setDatConnector] = useState<DatConnector | null>(null);
  const [datTesting, setDatTesting] = useState(false);
  const [datTestNote, setDatTestNote] = useState("");
  const [datSync, setDatSync] = useState<DatSyncStatus | null>(null);
  const [datEmail, setDatEmail] = useState("");
  const [datPassword, setDatPassword] = useState("");
  const [datCode, setDatCode] = useState("");
  const [datToast, setDatToast] = useState("");
  const [extensionSyncNote, setExtensionSyncNote] = useState("");
  const [scoutBoardErrors, setScoutBoardErrors] = useState<string[]>([]);
  const [ttOpen, setTtOpen] = useState(false);
  const [tsOpen, setTsOpen] = useState(false);
  const [tsTab, setTsTab] = useState<"signin" | "register">("signin");
  const [tsEmail, setTsEmail] = useState("");
  const [tsPassword, setTsPassword] = useState("");
  const [tsBusy, setTsBusy] = useState(false);
  const [tsSync, setTsSync] = useState<DatSyncStatus | null>(null);
  const [tsCode, setTsCode] = useState("");
  const [screenshotBoard, setScreenshotBoard] = useState<"dat" | "truckertools" | "trucksmarter" | "">("");
  const [ttSync, setTtSync] = useState<DatSyncStatus | null>(null);
  const [ttEmail, setTtEmail] = useState("");
  const [ttPassword, setTtPassword] = useState("");
  const [ttCode, setTtCode] = useState("");
  const [ttTab, setTtTab] = useState<"signin" | "register">("signin");
  const [boardNotes, setBoardNotes] = useState<Record<string, string>>({});
  const [connectBoard, setConnectBoard] = useState<LoadBoard | null>(null);
  const [extensionConnected, setExtensionConnected] = useState(false);
  const [extensionStatus, setExtensionStatus] = useState<ExtensionBoardStatus | null>(null);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const extensionConnectedRef = useRef(false);
  const extensionStatusRef = useRef<ExtensionBoardStatus | null>(null);
  const playwrightPrimaryRef = useRef(true);
  extensionConnectedRef.current = extensionConnected;
  extensionStatusRef.current = extensionStatus;
  playwrightPrimaryRef.current = datSync?.browserAvailable !== false && ttSync?.browserAvailable !== false && tsSync?.browserAvailable !== false;
  const datPhaseRef = useRef<string>("idle");
  const ttPhaseRef = useRef<string>("idle");
  const datTwoFactorOpened = useRef(false);
  const [eldOpen, setEldOpen] = useState(false);
  const [eldConnector, setEldConnector] = useState<EldConnector | null>(null);
  const [eldProvider, setEldProvider] = useState<EldConnector["provider"]>("motive");
  const [eldFleetId, setEldFleetId] = useState("");
  const [eldTesting, setEldTesting] = useState(false);
  const [eldTestNote, setEldTestNote] = useState("");
  const [fleetLabel, setFleetLabel] = useState("ELD: Simulated. Markers follow interstate coordinates and are not a connected truck GPS account.");
  const [driversOpen, setDriversOpen] = useState(false);
  const [picks, setPicks] = useState<PickedLoad[]>([]);
  const [pickLoad, setPickLoad] = useState<LoadRecord | null>(null);
  const [pickDriverId, setPickDriverId] = useState("");
  const [reviewPick, setReviewPick] = useState<PickedLoad | null>(null);
  const [mailNote, setMailNote] = useState("Add SMTP_PASS in App Secrets: the 16-character Gmail App Password for vjabbal2018@gmail.com.");
  const [listening, setListening] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [voiceNote, setVoiceNote] = useState("");
  const speechRef = useState<{ current: SpeechHandle | null }>({ current: null })[0];
  const handsFreeRef = useState<{ current: boolean }>({ current: false })[0];
  const eldOpenRef = useRef(false);
  eldOpenRef.current = eldOpen;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const loadDatConnector = useCallback(async () => {
    const res = await fetch("/api/connectors/status");
    const data = await res.json();
    if (res.ok) {
      setDatConnector(data.dat ?? null);
      if (data.eld) {
        setEldConnector(data.eld);
        if (!eldOpenRef.current) {
          setEldProvider(data.eld.provider ?? "motive");
          setEldFleetId(data.eld.fleetId ?? "");
        }
      }
    }
  }, []);

  const scoutRequestRef = useRef(0);
  const extensionPushRef = useRef("");
  const scoutStatusLockRef = useRef(false);
  const extensionHeldRef = useRef<LoadRecord[]>([]);
  const displayedQueryKeyRef = useRef("");
  const scoutHoldEmptyRef = useRef(false);
  const activeExtensionRequestRef = useRef("");
  const scoutSeedRef = useRef({ origin, equipment, targetRpm, maxDeadhead });
  scoutSeedRef.current = { origin, equipment, targetRpm, maxDeadhead };

  const currentScoutQuery = useCallback(() => {
    const cacheDate = localCacheDate();
    const key = scoutQueryKey({
      origin,
      maxDeadhead,
      destination: preferredDest.trim(),
      destDeadhead,
      equipment,
      equipmentMode,
      loadType,
      lengthFt,
      weightLbs: weightCap.overallLbs,
      dateStart,
      dateEnd,
    }, cacheDate);
    return { cacheDate, key };
  }, [origin, maxDeadhead, preferredDest, destDeadhead, equipment, equipmentMode, loadType, lengthFt, weightCap.overallLbs, dateStart, dateEnd]);

  const showExtensionLoads = useCallback((preview: LoadRecord[]) => {
    if (!preview.length || scoutHoldEmptyRef.current || !displayedQueryKeyRef.current) return;
    extensionHeldRef.current = preview;
    setFilterSource("all");
    setScout((current) => {
      if (current) return mergeExtensionLoads(current, preview);
      const seed = scoutSeedRef.current;
      return {
        fetchedAt: new Date().toISOString(),
        origin: seed.origin,
        equipment: seed.equipment,
        targetRpm: Number(seed.targetRpm) || 2.25,
        maxDeadhead: Number(seed.maxDeadhead) || 150,
        truck: null,
        sources: [],
        loads: preview,
        topPicks: preview.slice(0, 5),
        summary: {
          total: preview.length,
          withRate: preview.filter((load) => load.postedRate).length,
          liveLoads: preview.filter((load) => load.sourceKind === "live").length,
          sampleLoads: 0,
          topAllInRpm: null,
          targetMatches: 0,
          duplicatesMerged: 0,
        },
      };
    });
  }, []);
  const scoutParams = useCallback((refresh: boolean, queryDat: boolean, cacheOnly = false) => {
    const { cacheDate } = currentScoutQuery();
    const params = new URLSearchParams({
      origin,
      destination: preferredDest,
      equipment,
      equipmentMode,
      targetRpm,
      maxDeadhead,
      destDeadhead,
      pickupDate: dateStart,
      dateStart,
      dateEnd,
      loadType,
      includeDeadhead: includeDeadhead ? "1" : "0",
      searchBackHours,
      refresh: refresh ? "1" : "0",
      queryDat: queryDat ? "1" : "0",
      extension: extensionConnectedRef.current && !playwrightPrimaryRef.current ? "1" : "0",
      cacheDate,
    });
    if (cacheOnly) params.set("cacheOnly", "1");
    if (lengthFt) params.set("lengthFt", lengthFt);
    if (weightCap.overallLbs != null) params.set("maxWeightLbs", String(weightCap.overallLbs));
    const classCaps = serializeClassCaps(weightCap.byClass);
    if (classCaps) params.set("classCaps", classCaps);
    return params;
  }, [currentScoutQuery, origin, preferredDest, equipment, equipmentMode, weightCap, targetRpm, maxDeadhead, destDeadhead, dateStart, dateEnd, loadType, lengthFt, includeDeadhead, searchBackHours]);

  const prepareScoutQuery = useCallback(async (replaceExtensionStore: boolean) => {
    const { cacheDate, key } = currentScoutQuery();
    const changed = displayedQueryKeyRef.current !== "" && displayedQueryKeyRef.current !== key;
    if (changed || scoutHoldEmptyRef.current) {
      extensionHeldRef.current = [];
      setScout(null);
    }
    if ((changed || scoutHoldEmptyRef.current) && replaceExtensionStore) {
      await clearDisplayedExtensionLoads();
    }
    displayedQueryKeyRef.current = key;
    scoutHoldEmptyRef.current = false;
    const cached = readClientScoutCache(key, cacheDate);
    if (cached) {
      setScout(cached);
      if (cached.sources?.length) setBoardSources(cached.sources);
      return key;
    }
    try {
      const res = await fetch(`/api/scout?${scoutParams(false, false, true)}`);
      const data = await res.json();
      if (res.ok && data && !data.miss && Array.isArray(data.loads) && displayedQueryKeyRef.current === key) {
        setScout(data);
        if (Array.isArray(data.sources) && data.sources.length) setBoardSources(data.sources);
        writeClientScoutCache(key, cacheDate, data);
      }
    } catch {
      // A cache miss still continues into the live scout.
    }
    return key;
  }, [currentScoutQuery, scoutParams]);

  const loadScout = useCallback(async (refresh: boolean, queryDat = false, holdScouting = false) => {
    if (scoutHoldEmptyRef.current) return;
    const requestId = ++scoutRequestRef.current;
    setScouting(true);
    setError("");
    try {
      const key = await prepareScoutQuery(true);
      const { cacheDate } = currentScoutQuery();
      const res = await fetch(`/api/scout?${scoutParams(refresh, queryDat)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Scout failed");
      if (requestId !== scoutRequestRef.current || displayedQueryKeyRef.current !== key) return;
      const merged = mergeExtensionLoads(data, extensionHeldRef.current);
      setScout(merged);
      if (merged.sources?.length) setBoardSources(merged.sources);
      writeClientScoutCache(key, cacheDate, merged);
      await loadDatConnector();
    } catch (err) {
      if (requestId !== scoutRequestRef.current) return;
      setError(err instanceof Error ? err.message : "Scout failed");
    } finally {
      if (!holdScouting && requestId === scoutRequestRef.current) setScouting(false);
    }
  }, [prepareScoutQuery, currentScoutQuery, scoutParams, loadDatConnector]);

  const loadFleet = useCallback(async () => {
    const res = await fetch("/api/fleet");
    const data = await res.json();
    if (res.ok) {
      setFleet(data.drivers ?? []);
      if (data.telemetryLabel) setFleetLabel(data.telemetryLabel);
      if (data.eld) setEldConnector(data.eld);
    }
  }, []);

  const loadPicks = useCallback(async () => {
    const res = await fetch("/api/loads/picks");
    const data = await res.json();
    if (res.ok) {
      setPicks(data.picks ?? []);
      if (data.mailNote) setMailNote(data.mailNote);
    }
  }, []);

  const loadBilling = useCallback(async () => {
    const res = await fetch("/api/billing");
    const data = await res.json();
    if (res.ok) setBilling(data);
  }, []);

  const testDatConnection = useCallback(async () => {
    setDatTesting(true);
    setDatTestNote("");
    try {
      const res = await fetch("/api/connectors/dat/test", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "DAT connection test failed");
      setDatConnector(data.dat ?? null);
      setDatTestNote(data.dat?.note || "DAT connection test finished.");
    } catch (err) {
      setDatTestNote(err instanceof Error ? err.message : "DAT connection test failed");
    } finally {
      setDatTesting(false);
    }
  }, []);

  const loadDatSync = useCallback(async () => {
    const res = await fetch("/api/dat/sync-status");
    const data = await res.json();
    if (res.ok && data.status) setDatSync(data.status);
    return data.status as DatSyncStatus | undefined;
  }, []);

  const submitDatLogin = useCallback(async (event: FormEvent) => {
    event.preventDefault();
    const email = datEmail.trim();
    const password = datPassword;
    setDatPassword("");
    setDatOpen(false);
    setDatToast("");
    setDatSync({
      phase: "connecting",
      pill: "DAT One: Connecting…",
      note: "Signing in to DAT One.",
      loadCount: 0,
      needsCode: false,
      connected: false,
      busy: true,
      browserAvailable: true,
      updatedAt: new Date().toISOString(),
    });
    try {
      const res = await fetch("/api/dat/connect-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start the DAT One login.");
      if (data.status) setDatSync(data.status);
    } catch (err) {
      setDatSync({
        phase: "failed",
        pill: "DAT One: Auth Failed",
        note: err instanceof Error ? err.message : "Could not start the DAT One login.",
        loadCount: 0,
        needsCode: false,
        connected: false,
        busy: false,
        browserAvailable: true,
        updatedAt: new Date().toISOString(),
      });
    }
  }, [datEmail, datPassword]);

  const submitDatCode = useCallback(async (event: FormEvent) => {
    event.preventDefault();
    const code = datCode.trim();
    setDatCode("");
    setDatOpen(false);
    try {
      const res = await fetch("/api/dat/connect-verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not submit the verification code.");
      if (data.status) setDatSync(data.status);
    } catch (err) {
      setDatTestNote(err instanceof Error ? err.message : "Could not submit the verification code.");
      setDatOpen(true);
    }
  }, [datCode]);

  const loadTtSync = useCallback(async () => {
    const res = await fetch("/api/trucker-tools/sync-status");
    const data = await res.json();
    if (res.ok && data.status) setTtSync(data.status);
    return data.status as DatSyncStatus | undefined;
  }, []);

  const loadTsSync = useCallback(async () => {
    const res = await fetch("/api/trucksmarter/sync-status");
    const data = await res.json();
    if (res.ok && data.status) setTsSync(data.status);
    return data.status as DatSyncStatus | undefined;
  }, []);

  const submitTtLogin = useCallback(async (event: FormEvent) => {
    event.preventDefault();
    const email = ttEmail.trim();
    const password = ttPassword;
    setTtPassword("");
    setTtOpen(false);
    setDatToast("");
    setTtSync({
      phase: "connecting",
      pill: "Trucker Tools: Connecting…",
      note: "Signing in to Trucker Tools.",
      loadCount: 0,
      needsCode: false,
      connected: false,
      busy: true,
      browserAvailable: true,
      updatedAt: new Date().toISOString(),
    });
    try {
      const res = await fetch("/api/trucker-tools/connect-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start the Trucker Tools login.");
      if (data.status) setTtSync(data.status);
    } catch (err) {
      setTtSync({
        phase: "failed",
        pill: "Trucker Tools: Auth Failed",
        note: err instanceof Error ? err.message : "Could not start the Trucker Tools login.",
        loadCount: 0,
        needsCode: false,
        connected: false,
        busy: false,
        browserAvailable: true,
        updatedAt: new Date().toISOString(),
      });
      setTtOpen(true);
    }
  }, [ttEmail, ttPassword]);

  const submitTsLogin = useCallback(async (event: FormEvent) => {
    event.preventDefault();
    const email = tsEmail.trim();
    const password = tsPassword;
    setTsPassword("");
    setTsOpen(false);
    setTsBusy(true);
    setTsSync({
      phase: "connecting",
      pill: "TruckSmarter: Connecting…",
      note: "Signing in to TruckSmarter.",
      loadCount: 0,
      needsCode: false,
      connected: false,
      busy: true,
      browserAvailable: true,
      updatedAt: new Date().toISOString(),
    });
    try {
      const res = await fetch("/api/trucksmarter/connect-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start the TruckSmarter sign-in.");
      if (data.status) setTsSync(data.status);
    } catch (err) {
      setTsSync({
        phase: "failed",
        pill: "TruckSmarter: Auth Failed",
        note: err instanceof Error ? err.message : "Could not start the TruckSmarter sign-in.",
        loadCount: 0,
        needsCode: false,
        connected: false,
        busy: false,
        browserAvailable: true,
        updatedAt: new Date().toISOString(),
      });
      setTsOpen(true);
    } finally {
      setTsBusy(false);
    }
  }, [tsEmail, tsPassword]);

  const submitTsCode = useCallback(async (event: FormEvent) => {
    event.preventDefault();
    const code = tsCode.trim();
    setTsCode("");
    setTsOpen(false);
    try {
      const res = await fetch("/api/trucksmarter/connect-verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not submit the verification code.");
      if (data.status) setTsSync(data.status);
    } catch (err) {
      setDatToast(err instanceof Error ? err.message : "Could not submit the verification code.");
      setTsOpen(true);
    }
  }, [tsCode]);

  const disconnectTruckSmarter = useCallback(async () => {
    const res = await fetch("/api/trucksmarter/disconnect", { method: "POST" });
    const data = await res.json();
    if (res.ok && data.status) setTsSync(data.status);
    setTsOpen(false);
    setTsPassword("");
    setTsCode("");
    setTsEmail("");
    await loadScout(true);
  }, [loadScout]);

  const submitTtCode = useCallback(async (event: FormEvent) => {
    event.preventDefault();
    const code = ttCode.trim();
    setTtCode("");
    setTtOpen(false);
    try {
      const res = await fetch("/api/trucker-tools/connect-verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not submit the verification code.");
      if (data.status) setTtSync(data.status);
    } catch (err) {
      setDatToast(err instanceof Error ? err.message : "Could not submit the verification code.");
      setTtOpen(true);
    }
  }, [ttCode]);

  const disconnectTruckerTools = useCallback(async () => {
    const res = await fetch("/api/trucker-tools/disconnect", { method: "POST" });
    const data = await res.json();
    if (res.ok && data.status) setTtSync(data.status);
    setTtOpen(false);
    setTtPassword("");
    setTtCode("");
    setTtEmail("");
    await loadScout(true);
  }, [loadScout]);

  const clearScoutFilters = useCallback(() => {
    if (scouting) return;
    scoutHoldEmptyRef.current = true;
    displayedQueryKeyRef.current = "";
    activeExtensionRequestRef.current = "";
    extensionHeldRef.current = [];
    scoutRequestRef.current += 1;
    setScout(null);
    setExtensionSyncNote("");
    setScoutBoardErrors([]);
    setOrigin("");
    setMaxDeadhead("");
    setPreferredDest("");
    setDestDeadhead("");
    setEquipmentCodes(parseEquipmentSelection("all"));
    setEquipmentMode("all");
    setLoadType("both");
    setLengthFt("");
    setWeightLbs("");
    setWeightCap(EMPTY_WEIGHT_CAP);
    setDateStart("");
    setDateEnd("");
    setIncludeDeadhead(true);
    setSearchBackHours("24");
    setTargetRpm("2.25");
    setFilterSource("all");
    clearDisplayedExtensionLoads().catch(() => undefined);
  }, [scouting]);

  const refreshLoads = useCallback(async () => {
    const originPlace = parseOrigin(origin);
    const destPlace = preferredDest.trim() ? parseOrigin(preferredDest) : null;
    const originPoint = originPlace ? geocodeCity(originPlace.city, originPlace.state) : null;
    const destPoint = destPlace ? geocodeCity(destPlace.city, destPlace.state) : null;
    const searchBody = {
      origin,
      destination: preferredDest,
      equipment,
      equipmentMode,
      maxWeightLbs: parseMaxWeightLbs(weightLbs),
      pickupDate: dateStart,
      dateStart,
      dateEnd,
      maxDeadhead: Number(maxDeadhead),
      destDeadhead: Number(destDeadhead),
      loadType,
      lengthFt,
      includeDeadhead,
      searchBackHours,
      minRatePerMile: Number(targetRpm),
      originCity: originPlace?.city || "",
      originState: originPlace?.state || "",
      destCity: destPlace?.city || "",
      destState: destPlace?.state || "",
      originLat: originPoint?.lat ?? null,
      originLon: originPoint?.lon ?? null,
      destLat: destPoint?.lat ?? null,
      destLon: destPoint?.lon ?? null,
    };
    setScouting(true);
    setError("");
    scoutStatusLockRef.current = true;
    await prepareScoutQuery(true);
    const boardNames = [
      extensionStatusRef.current?.truckerToolsOpen || extensionStatusRef.current?.truckerToolsLive ? "Trucker Tools" : "",
      extensionStatusRef.current?.truckSmarterOpen || extensionStatusRef.current?.truckSmarterLive ? "TruckSmarter" : "",
      extensionStatusRef.current?.datOpen || extensionStatusRef.current?.datLive ? "DAT One" : "",
    ].filter(Boolean);
    setScoutBoardErrors([]);
    setExtensionSyncNote(`Scouting free boards${boardNames.length ? ` + ${boardNames.join(" + ")}` : ""}…`);
    try {
    if (extensionConnectedRef.current && !playwrightPrimaryRef.current) {
      const live = extensionStatusRef.current;
      const boards = [
        live?.truckerToolsOpen || live?.truckerToolsLive ? "truckertools" : "",
        live?.truckSmarterOpen || live?.truckSmarterLive ? "trucksmarter" : "",
        live?.datOpen || live?.datLive ? "dat" : "",
      ].filter(Boolean);
      const labels = equipmentLabelsForBoards(equipmentCodes);
      try {
        if (boards.length) {
          const requestId = `scout-${Date.now()}`;
          activeExtensionRequestRef.current = requestId;
          const result = await requestExtensionScout({
            ...searchBody,
            boards,
            requestId,
            ...labels,
          }, (progress) => {
            const notes = Array.isArray(progress.notes) ? progress.notes.filter(Boolean) : [];
            const note = notes.join(" ") || progress.meta?.note || progress.error || "";
            if (note) setExtensionSyncNote(note);
          });
          const synced = Array.isArray(result.loads) ? result.loads : [];
          const notes = Array.isArray(result.notes) ? result.notes.filter(Boolean) : [];
          const boardErrors = uniqueScoutNotes([
            ...(Array.isArray(result.boardErrors) ? result.boardErrors.map(String) : []),
            ...notes.filter((note) => / error: /i.test(String(note))).map(String),
          ]);
          setScoutBoardErrors(boardErrors);
          const sources = extensionSourcesToReplace(synced, notes, boards);
          const ttCount = synced.filter((load) => load && typeof load === "object" && (load as { source?: string }).source === "Trucker Tools").length;
          const tsCount = synced.filter((load) => load && typeof load === "object" && (load as { source?: string }).source === "TruckSmarter").length;
          const blocked = notes.some((note) => /login wall|not signed in|did not answer|no trucker tools tab/i.test(note));
          const preview = previewExtensionLoads(synced);
          if (preview.length) showExtensionLoads(preview);
          if (result.error && synced.length === 0) {
            setExtensionSyncNote(result.error);
          } else if (!(blocked && synced.length === 0) && sources.length) {
            try {
              const saved = await syncExtensionLoads(synced, sources);
              if (saved.rejected) setError(`HaulDesk kept ${saved.accepted ?? preview.length} extension loads and could not read ${saved.rejected}.`);
            } catch (err) {
              setError(err instanceof Error ? err.message : "Could not save synced loads.");
              setExtensionSyncNote(err instanceof Error ? err.message : "Could not save synced loads.");
            }
          }
          const ttShown = preview.filter((load) => load.source === "Trucker Tools").length;
          const tsShown = preview.filter((load) => load.source === "TruckSmarter").length;
          const ttFailed = boardFilterFailed(boardErrors, /trucker tools/i);
          const tsFailed = boardFilterFailed(boardErrors, /trucksmarter/i);
          const summary = [
            boards.includes("truckertools") ? shortBoardNote("Trucker Tools", ttShown || ttCount, ttFailed) : "",
            boards.includes("trucksmarter") ? shortBoardNote("TruckSmarter", tsShown || tsCount, tsFailed) : "",
          ].filter(Boolean).join(" · ") || notes.filter((note) => !/ error: /i.test(note)).join(" ");
          if (result.error && synced.length === 0 && !boardErrors.length) setExtensionSyncNote(result.error);
          else setExtensionSyncNote(summary);
          if (result.error) setDatToast(result.error);
          else if (summary) setDatToast(summary);
          else if (notes.length) setDatToast(notes.filter((note) => !/ error: /i.test(note)).join(" "));
        } else {
          await syncExtensionLoads([], ["DAT One", "Trucker Tools", "TruckSmarter"]);
          setDatToast("No Trucker Tools, TruckSmarter, or DAT One tab is open in this Chrome profile.");
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "The HaulDesk extension could not scout the open board tabs.";
        setError(message);
        setExtensionSyncNote(message);
      }
      await loadScout(true, true, true);
      return;
    }
    if (datSync?.connected) {
      const res = await fetch("/api/dat/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(searchBody),
      });
      const data = await res.json();
      if (res.ok && data.status) setDatSync(data.status);
      for (let i = 0; i < 60; i += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 2000));
        const status = await loadDatSync();
        if (!status?.busy) break;
      }
    }
    if (ttSync?.connected) {
      const res = await fetch("/api/trucker-tools/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(searchBody),
      });
      const data = await res.json();
      if (res.ok && data.status) setTtSync(data.status);
      for (let i = 0; i < 60; i += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 2000));
        const status = await loadTtSync();
        if (!status?.busy) break;
      }
    }
    if (tsSync?.connected) {
      const res = await fetch("/api/trucksmarter/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(searchBody),
      });
      const data = await res.json();
      if (res.ok && data.status) setTsSync(data.status);
      for (let i = 0; i < 60; i += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 2000));
        const status = await loadTsSync();
        if (!status?.busy) break;
      }
    }
    const latestDat = await loadDatSync().catch(() => datSync);
    const latestTt = await loadTtSync().catch(() => ttSync);
    const latestTs = await loadTsSync().catch(() => tsSync);
    setScoutBoardErrors(uniqueScoutNotes([
      latestDat?.note && / error: |session expired|anti-bot|HTTP 40|HTTP 429/i.test(latestDat.note) ? latestDat.note : "",
      latestTt?.note && / error: |session expired|anti-bot|HTTP 40|HTTP 429/i.test(latestTt.note) ? latestTt.note : "",
      latestTs?.note && / error: |session expired|anti-bot|HTTP 40|HTTP 429/i.test(latestTs.note) ? latestTs.note : "",
    ].filter(Boolean)));
    await loadScout(true, true, true);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Scout Live Loads failed.";
      setError(message);
      setExtensionSyncNote(message);
    } finally {
      scoutStatusLockRef.current = false;
      setScouting(false);
      setExtensionSyncNote((current) => (/^Scouting\b/.test(current) || /Retrying .+ in the background tab/.test(current) ? "" : current));
    }
  }, [datSync, ttSync, tsSync, loadDatSync, loadTtSync, loadTsSync, loadScout, prepareScoutQuery, showExtensionLoads, origin, preferredDest, equipment, equipmentMode, equipmentCodes, weightCap, weightLbs, dateStart, dateEnd, maxDeadhead, destDeadhead, loadType, lengthFt, includeDeadhead, searchBackHours, targetRpm]);

  const disconnectDat = useCallback(async () => {
    const res = await fetch("/api/dat/disconnect", { method: "POST" });
    const data = await res.json();
    if (res.ok && data.status) setDatSync(data.status);
    setDatOpen(false);
    setDatToast("");
    setDatPassword("");
    setDatCode("");
    setDatEmail("");
    await loadDatConnector();
    await loadScout(true);
  }, [loadDatConnector, loadScout]);

  const saveEldSettings = useCallback(async () => {
    setEldTestNote("");
    const res = await fetch("/api/connectors/eld", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: eldProvider, fleetId: eldFleetId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not save ELD settings");
    setEldConnector(data.eld ?? null);
    setEldTestNote(data.eld?.note || "ELD settings saved.");
    return data.eld as EldConnector | null;
  }, [eldProvider, eldFleetId]);

  const testEldConnection = useCallback(async () => {
    setEldTesting(true);
    setEldTestNote("");
    try {
      await saveEldSettings();
      const res = await fetch("/api/connectors/eld/test", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "ELD connection test failed");
      setEldConnector(data.eld ?? null);
      setEldTestNote(data.eld?.note || "ELD connection test finished.");
      await loadFleet();
    } catch (err) {
      setEldTestNote(err instanceof Error ? err.message : "ELD connection test failed");
    } finally {
      setEldTesting(false);
    }
  }, [saveEldSettings, loadFleet]);

  useEffect(() => {
    loadFleet();
    loadBilling();
    loadDatConnector();
    loadDatSync();
    loadTtSync();
    loadTsSync();
    loadPicks();
    fetch("/api/boards/status")
      .then((res) => res.json())
      .then((data: { boards?: Array<{ id: string; note?: string }> }) => {
        const notes: Record<string, string> = {};
        for (const board of data.boards ?? []) {
          if (board.note) notes[board.id] = board.note;
        }
        setBoardNotes(notes);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (scoutHoldEmptyRef.current) return;
    loadScout(true);
    // Re-query public boards when DAT-aligned search fields change. DAT One and Trucker Tools are queried only on Scout Live Loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateStart, dateEnd, equipment, equipmentMode, weightCap, includeDeadhead]);

  useEffect(() => {
    const id = setInterval(() => {
      loadFleet();
    }, 8000);
    return () => clearInterval(id);
  }, [loadFleet]);

  useEffect(() => {
    const phase = datSync?.phase;
    if (phase !== "connecting" && phase !== "syncing") return;
    let cancelled = false;
    let checks = 0;
    let timer = 0;
    const tick = async () => {
      if (cancelled || checks >= 40) return;
      checks += 1;
      await loadDatSync().catch(() => undefined);
      if (!cancelled) timer = window.setTimeout(() => { tick().catch(() => undefined); }, 2000);
    };
    timer = window.setTimeout(() => { tick().catch(() => undefined); }, 2000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [datSync?.phase, loadDatSync]);

  useEffect(() => {
    const phase = datSync?.phase ?? "idle";
    const previous = datPhaseRef.current;
    datPhaseRef.current = phase;
    if (phase === "needs_2fa" && previous !== "needs_2fa") setDatOpen(true);
    if (phase === "live" && previous !== "live" && previous !== "syncing") {
      setDatToast("Connected to DAT One. Click Scout Live Loads to search.");
      loadDatConnector().catch(() => undefined);
    }
  }, [datSync, loadScout, loadDatConnector]);

  useEffect(() => {
    const phase = ttSync?.phase;
    if (phase !== "connecting" && phase !== "syncing") return;
    let cancelled = false;
    let checks = 0;
    let timer = 0;
    const tick = async () => {
      if (cancelled || checks >= 50) return;
      checks += 1;
      await loadTtSync().catch(() => undefined);
      if (!cancelled) timer = window.setTimeout(() => { tick().catch(() => undefined); }, 2000);
    };
    timer = window.setTimeout(() => { tick().catch(() => undefined); }, 2000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [ttSync?.phase, loadTtSync]);

  useEffect(() => {
    const phase = ttSync?.phase ?? "idle";
    const previous = ttPhaseRef.current;
    ttPhaseRef.current = phase;
    if (phase === "needs_2fa" && previous !== "needs_2fa") setTtOpen(true);
    if ((phase === "failed" || phase === "blocked") && previous !== phase) setTtOpen(true);
    if (phase === "live" && previous !== "live" && previous !== "syncing") {
      setDatToast("Connected to Trucker Tools. Click Scout Live Loads to search.");
    }
  }, [ttSync]);

  useEffect(() => {
    const phase = tsSync?.phase;
    if (phase !== "connecting" && phase !== "syncing") return;
    let cancelled = false;
    let checks = 0;
    let timer = 0;
    const tick = async () => {
      if (cancelled || checks >= 50) return;
      checks += 1;
      await loadTsSync().catch(() => undefined);
      if (!cancelled) timer = window.setTimeout(() => { tick().catch(() => undefined); }, 2000);
    };
    timer = window.setTimeout(() => { tick().catch(() => undefined); }, 2000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tsSync?.phase, loadTsSync]);

  useEffect(() => {
    const phase = tsSync?.phase ?? "idle";
    if (phase === "needs_2fa") setTsOpen(true);
    if (phase === "live") setDatToast("Connected to TruckSmarter. Click Scout Live Loads to search.");
  }, [tsSync]);

  useEffect(() => {
    let cancelled = false;
    const applyStatus = (status: ExtensionBoardStatus) => {
      if (cancelled) return;
      setExtensionConnected(true);
      setExtensionStatus(status);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || !event.data || event.data.source !== "hauldesk-bridge") return;
      if (event.data.type === "HAULDESK_EXTENSION_READY") {
        setExtensionConnected(true);
        requestExtensionStatus().then(applyStatus).catch(() => undefined);
      }
      if (event.data.type === "HAULDESK_BOARD_STATUS") {
        const status = event.data.payload || {};
        if (/Companion was reloaded|Refresh this HaulDesk tab|Extension context invalidated/i.test(String(status.error || ""))) return;
        applyStatus(status);
      }
      if (event.data.type === "HAULDESK_EXTENSION_LOADS") {
        const payload = event.data.payload || {};
        if (scoutHoldEmptyRef.current) return;
        if (payload.reason === "scout" && payload.requestId && payload.requestId !== activeExtensionRequestRef.current) return;
        if (scoutStatusLockRef.current && payload.requestId !== activeExtensionRequestRef.current) return;
        if (payload.error && !(Array.isArray(payload.loads) && payload.loads.length) && !(Array.isArray(payload.notes) && payload.notes.length)) {
          setExtensionSyncNote(String(payload.error));
          setError(String(payload.error));
          return;
        }
        if (payload.progress) {
          const progressNotes = Array.isArray(payload.notes) ? payload.notes.filter(Boolean).join(" ") : "";
          if (progressNotes) setExtensionSyncNote(progressNotes);
          return;
        }
        const scoutOwnsStatus = scoutStatusLockRef.current && payload.reason === "scout";
        const loads = Array.isArray(payload.loads) ? payload.loads : [];
        const ttCount = loads.filter((load: unknown) => load && typeof load === "object" && (load as { source?: string }).source === "Trucker Tools").length;
        const tsCount = loads.filter((load: unknown) => load && typeof load === "object" && (load as { source?: string }).source === "TruckSmarter").length;
        const syncNotes = Array.isArray(payload.notes) ? payload.notes.filter(Boolean) : [];
        const pushedErrors = uniqueScoutNotes([
          ...(Array.isArray(payload.boardErrors) ? payload.boardErrors.map(String) : []),
          ...syncNotes.filter((note: string) => / error: /i.test(String(note))).map(String),
        ]);
        if (pushedErrors.length) setScoutBoardErrors((current) => uniqueScoutNotes([...current, ...pushedErrors]));
        const sources = extensionSourcesToReplace(loads, syncNotes.map(String), [], payload.board || "");
        const ttPushFailed = boardFilterFailed(pushedErrors, /trucker tools/i);
        const tsPushFailed = boardFilterFailed(pushedErrors, /trucksmarter/i);
        const ttNote = ttPushFailed
          ? shortBoardNote("Trucker Tools", 0, true)
          : (payload.board === "truckertools" || ttCount ? shortBoardNote("Trucker Tools", ttCount, false) : "");
        const tsNote = tsPushFailed
          ? shortBoardNote("TruckSmarter", 0, true)
          : (payload.board === "trucksmarter" || tsCount ? shortBoardNote("TruckSmarter", tsCount, false) : "");
        const note = [ttNote, tsNote].filter(Boolean).join(" · ") || (payload.meta?.note && !/ error: /i.test(String(payload.meta.note)) ? payload.meta.note : "");
        if (note && !scoutOwnsStatus) setExtensionSyncNote(note);
        const blocked = syncNotes.some((note: string) => /login wall|not signed in|did not answer/i.test(String(note)));
        if ((blocked && loads.length === 0) || (payload.error && loads.length === 0)) return;
        const stamp = `${payload.requestId || ""}|${payload.pushedAt || ""}|${loads.length}|${note}`;
        if (stamp === extensionPushRef.current) return;
        extensionPushRef.current = stamp;
        const preview = previewExtensionLoads(loads);
        if (preview.length) {
          showExtensionLoads(preview);
          const ttShown = preview.filter((load) => load.source === "Trucker Tools").length;
          const tsShown = preview.filter((load) => load.source === "TruckSmarter").length;
          const shown = [
            ttShown ? `Trucker Tools: ${ttShown} live load${ttShown === 1 ? "" : "s"} synced and showing in table.` : "",
            tsShown ? `TruckSmarter: ${tsShown} live load${tsShown === 1 ? "" : "s"} synced and showing in table.` : "",
          ].filter(Boolean).join(" ");
          if (shown && !scoutOwnsStatus) setExtensionSyncNote(shown);
        }
        (sources.length ? syncExtensionLoads(loads, sources) : Promise.resolve({ loads, accepted: loads.length, rejected: 0 }))
          .then((saved) => {
            const savedPreview = previewExtensionLoads(Array.isArray(saved.loads) ? saved.loads : loads);
            if (savedPreview.length) showExtensionLoads(savedPreview);
            if (saved.rejected) setError(`HaulDesk kept ${saved.accepted ?? preview.length} extension loads and could not read ${saved.rejected}.`);
            if (scoutStatusLockRef.current) return;
            return loadScout(true, true);
          })
          .catch((err) => {
            const message = err instanceof Error ? err.message : "Could not merge synced loads.";
            setError(message);
            setExtensionSyncNote(message);
          });
      }
    };
    window.addEventListener("message", onMessage);
    const probe = window.setTimeout(() => {
      requestExtensionStatus().then(applyStatus).catch(() => {
        if (!cancelled && !extensionConnectedRef.current) {
          setExtensionConnected(false);
          clearExtensionLoads().catch(() => undefined);
        }
      });
    }, 900);
    const poll = window.setInterval(() => {
      if (!extensionConnectedRef.current) return;
      requestExtensionStatus().then(applyStatus).catch(() => undefined);
    }, 8000);
    return () => {
      cancelled = true;
      window.removeEventListener("message", onMessage);
      window.clearTimeout(probe);
      window.clearInterval(poll);
    };
  }, [loadScout, showExtensionLoads]);

  useEffect(() => {
    if (!extensionConnected) return;
    loadScout(true).catch(() => undefined);
  }, [extensionConnected, loadScout]);

  useEffect(() => {
    if (!datToast) return;
    const id = setTimeout(() => setDatToast(""), 6000);
    return () => clearTimeout(id);
  }, [datToast]);

  useEffect(() => {
    if (!agentOpen) return;
    agentInputRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAgentOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [agentOpen]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: "end" });
  }, [chat, agentBusy, agentOpen]);

  const destinationView = useMemo(
    () => {
      const filtered = applyScoutSearchFilters(scout?.loads ?? [], {
        dateStart,
        dateEnd,
        maxDeadhead: Number(maxDeadhead) || 0,
        loadType: parseLoadType(loadType),
        lengthFt: lengthFt ? Number(lengthFt) : null,
        searchBackHours: Number(searchBackHours) || 24,
        reference: scout?.fetchedAt,
      });
      const preferred = applyDestinationPreference(
        filtered,
        scout?.truck ?? null,
        preferredDest,
        Number(destDeadhead) || null,
      );
      const kept = new Set(preferred.loads.map((load) => load.id));
      const boardLoads = filtered.filter((load) => !kept.has(load.id) && isBoardLoad(load));
      return { ...preferred, loads: [...preferred.loads, ...boardLoads] };
    },
    [scout, preferredDest, dateStart, dateEnd, maxDeadhead, destDeadhead, loadType, lengthFt, searchBackHours],
  );

  const loads = useMemo(() => {
    const rows = destinationView.loads;
    const visible = rows.filter((load) => {
      const boardLoad = isBoardLoad(load);
      if (boardLoad) return true;
      if (filterOrigin && !`${load.originCity} ${load.originState}`.toLowerCase().includes(filterOrigin.toLowerCase())) return false;
      if (!loadPassesEquipmentFilter(load, equipmentCodes, equipmentMode, weightCap)) return false;
      if (filterEquip !== "all" && load.equipmentClass !== filterEquip && load.equipmentGroup !== filterEquip) return false;
      if (filterRpm && (load.allInRpm ?? 0) < Number(filterRpm)) return false;
      if (filterDh && (load.deadheadMiles ?? 9999) > Number(filterDh)) return false;
      if (filterSource !== "all") {
        const boards = [load.source, ...(load.seenOn ?? []), ...(load.alsoOn ?? [])];
        if (!boards.includes(filterSource)) return false;
      }
      return true;
    });
    return [...visible.filter((load) => isBoardLoad(load)), ...visible.filter((load) => !isBoardLoad(load))];
  }, [destinationView.loads, filterOrigin, filterEquip, filterRpm, filterDh, filterSource, equipmentCodes, equipmentMode, weightCap]);

  const topPicks = ((preferredDest.trim() && !destinationView.error) || dateStart || dateEnd
    ? [...loads.filter((l) => l.postedRate), ...loads.filter((l) => !l.postedRate && (l.source === "Trucker Tools" || l.source === "DAT One" || l.source === "TruckSmarter" || l.seenOn?.includes("Trucker Tools") || l.alsoOn?.includes("Trucker Tools") || l.seenOn?.includes("TruckSmarter") || l.alsoOn?.includes("TruckSmarter")))]
    : scout?.topPicks?.length
      ? applyScoutSearchFilters(scout.topPicks, {
          dateStart,
          dateEnd,
          maxDeadhead: Number(maxDeadhead) || 0,
          loadType: parseLoadType(loadType),
          lengthFt: lengthFt ? Number(lengthFt) : null,
          searchBackHours: Number(searchBackHours) || 24,
          reference: scout.fetchedAt,
        })
      : [...(scout?.loads ?? []).filter((l) => l.postedRate), ...(scout?.loads ?? []).filter((l) => !l.postedRate && (l.source === "Trucker Tools" || l.source === "DAT One" || l.source === "TruckSmarter"))]
  ).filter((load) => isBoardLoad(load) || loadPassesEquipmentFilter(load, equipmentCodes, equipmentMode, weightCap));
  const boardTopPicks = topPicks.filter((load) => isBoardLoad(load));
  const otherTopPicks = topPicks.filter((load) => !boardTopPicks.includes(load));
  const visibleTopPicks = [...boardTopPicks, ...otherTopPicks].slice(0, 5);
  const datScoutBadge = scout?.sources.find((source) => source.id === "dat")?.badge;
  const datPill = datHeaderState(datConnector, datScoutBadge, datSync);
  const driver = fleet.find((d) => d.id === selectedDriver) ?? fleet[0];
  const concerns = fleet.flatMap((d) => d.concerns.filter((c) => c.severity !== "info"));
  const atRisk = fleet.filter((d) => d.etaStatus === "At Risk" || d.etaStatus === "Delayed").length;

  async function lookupCarrier() {
    setError("");
    const res = await fetch(`/api/carrier?q=${encodeURIComponent(carrierQ)}&type=${carrierType}`);
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Lookup failed");
      return;
    }
    setCarrier(data);
  }

  function pickFor(loadId: string) {
    return picks.find((item) => item.loadId === loadId);
  }

  function openPick(load: LoadRecord, driverId = "") {
    const existing = pickFor(load.id);
    if (existing) {
      setReviewPick(existing);
      return;
    }
    const assigned = fleet.find((item) => item.assignment?.loadId === load.id);
    setPickDriverId(driverId || assigned?.id || "");
    setPickLoad(load);
  }

  function openAssign(loadId: string) {
    if (pickFor(loadId)?.lifecycle !== "confirmed") return;
    const roster = fleet.filter((item) => !item.id.startsWith("eld-"));
    const preferred = roster.find((item) => item.dutyStatus === "available") ?? roster[0];
    if (preferred) setAssignDriver(preferred.id);
    setAssignLoadId(loadId);
  }

  async function assignSelected() {
    const load = scout?.loads.find((l) => l.id === assignLoadId);
    if (!load) return;
    const res = await fetch("/api/assign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ driverId: assignDriver, load }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Assign failed");
      return;
    }
    setAssignLoadId(null);
    setSelectedDriver(assignDriver);
    await loadFleet();
  }

  async function setMilestone(milestone: DriverMilestone) {
    if (!driver) return;
    const res = await fetch("/api/milestone", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ driverId: driver.id, milestone }),
    });
    if (res.ok) {
      await loadFleet();
    }
  }

  async function submitAgentQuery(text: string) {
    const spoken = text.trim();
    if (!spoken) return;
    setAgentOpen(true);
    setQuery("");
    chatIdRef.current += 1;
    const userId = chatIdRef.current;
    setChat((current) => [...current, { id: userId, role: "user", text: spoken }]);
    setAgentBusy(true);
    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: spoken }),
      });
      const data = await res.json();
      chatIdRef.current += 1;
      const replyId = chatIdRef.current;
      setChat((current) => [...current, { id: replyId, role: "agent", text: data.answer || data.error || "No answer" }]);
    } catch (err) {
      chatIdRef.current += 1;
      const replyId = chatIdRef.current;
      setChat((current) => [...current, { id: replyId, role: "agent", text: err instanceof Error ? err.message : "Agent failed" }]);
    } finally {
      setAgentBusy(false);
    }
  }

  async function askAgent(e: React.FormEvent) {
    e.preventDefault();
    await submitAgentQuery(query);
  }

  async function switchPlan(planId: PlanId) {
    const res = await fetch("/api/billing", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planId }),
    });
    const data = await res.json();
    if (res.ok) {
      setBilling(data);
      if (!data.voiceEnabled) {
        speechRef.current?.stop();
        setHandsFree(false);
        setListening(false);
      }
    }
  }

  function requireVoice(): boolean {
    if (billing?.voiceEnabled) return true;
    setUpgradeOpen(true);
    return false;
  }

  async function finishVoiceTranscript(text: string) {
    const spoken = text.trim();
    if (!spoken) return;
    setVoiceNote(`Heard: ${spoken}`);
    await submitAgentQuery(spoken);
  }

  async function startPushToTalk() {
    if (!requireVoice()) return;
    setVoiceNote("Listening…");
    setListening(true);
    if (billing?.sttProvider === "xai") {
      try {
        const clip = await recordClip(4200);
        if (clip) {
          const transcript = await transcribeWithBackend(clip);
          if (transcript) {
            setListening(false);
            await finishVoiceTranscript(transcript);
            return;
          }
        }
      } catch {
        // Browser speech remains the fallback path.
      }
    }
    const handle = startBrowserSpeech({
      onPartial: (text) => setVoiceNote(text),
      onFinal: async (text) => {
        setListening(false);
        await finishVoiceTranscript(text);
      },
      onError: (message) => {
        setListening(false);
        setVoiceNote(message);
      },
      onEnd: () => setListening(false),
    });
    speechRef.current = handle;
    if (!handle && !browserSpeechAvailable()) {
      setListening(false);
      setVoiceNote("Voice capture needs a browser with the Web Speech API, or an xAI key on the server.");
    }
  }

  function toggleHandsFree() {
    if (!requireVoice()) return;
    if (handsFree) {
      handsFreeRef.current = false;
      speechRef.current?.stop();
      speechRef.current = null;
      setHandsFree(false);
      setListening(false);
      setVoiceNote("Hands-free copilot stopped.");
      return;
    }
    handsFreeRef.current = true;
    setHandsFree(true);
    setListening(true);
    setVoiceNote("Hands-free copilot is listening for dispatcher or driver commands.");
    const listen = () => {
      const handle = startBrowserSpeech({
        continuous: true,
        onPartial: (text) => setVoiceNote(text),
        onFinal: async (text) => {
          await finishVoiceTranscript(text);
        },
        onError: (message) => setVoiceNote(message),
        onEnd: () => {
          if (handsFreeRef.current) listen();
          else setListening(false);
        },
      });
      speechRef.current = handle;
    };
    listen();
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <strong>HaulDesk</strong>
          <span>Trucking operations, live public freight, and AI dispatch</span>
        </div>
        <div className="top-actions">
          <button
            type="button"
            className={`dat-pill eld-pill ${eldConnector?.live ? "connected" : "not-connected"}`}
            onClick={() => setEldOpen(true)}
            title="Open ELD connector setup"
          >
            {eldConnector?.badge || "ELD: Simulated"}
          </button>
          <span className="badge live">NWS live</span>
          <LoadBoardsMenu
            sources={scout?.sources?.length ? scout.sources : boardSources}
            datLive={extensionConnected && datSync?.browserAvailable === false ? Boolean(extensionStatus?.datLive) : datPill.tone === "connected"}
            datNote={extensionConnected && datSync?.browserAvailable === false ? (extensionStatus?.datNote || "Open a signed-in DAT One tab to stand by.") : (datSync?.note || datConnector?.note || "DAT One is not connected.")}
            datLabel={extensionConnected && datSync?.browserAvailable === false ? undefined : (datSync?.connectionLabel || (datSync?.connected ? "Live" : datSync?.phase === "expired" ? "Session Expired" : "Not Connected"))}
            truckerToolsLive={extensionConnected && ttSync?.browserAvailable === false ? Boolean(extensionStatus?.truckerToolsLive) : Boolean(ttSync?.connected)}
            truckerToolsNote={extensionConnected && ttSync?.browserAvailable === false ? (extensionStatus?.truckerToolsNote || "Open a signed-in Trucker Tools tab to stand by.") : (ttSync?.note || "Trucker Tools is not connected.")}
            truckerToolsLabel={extensionConnected && ttSync?.browserAvailable === false ? undefined : (ttSync?.connectionLabel || (ttSync?.connected ? "Live" : ttSync?.phase === "expired" ? "Session Expired" : "Not Connected"))}
            truckSmarterLive={extensionConnected && tsSync?.browserAvailable === false ? Boolean(extensionStatus?.truckSmarterLive) : Boolean(tsSync?.connected)}
            truckSmarterNote={extensionConnected && tsSync?.browserAvailable === false ? (extensionStatus?.truckSmarterNote || "Open a signed-in TruckSmarter tab to stand by.") : (tsSync?.note || boardNotes.trucksmarter || "TruckSmarter is not connected.")}
            truckSmarterLabel={extensionConnected && tsSync?.browserAvailable === false ? undefined : (tsSync?.connectionLabel || (tsSync?.connected ? "Live" : tsSync?.phase === "expired" ? "Session Expired" : "Not Connected"))}
            boardNotes={boardNotes}
            extensionConnected={extensionConnected}
            browserAvailable={datSync?.browserAvailable !== false && ttSync?.browserAvailable !== false && tsSync?.browserAvailable !== false}
            onDownloadExtension={() => { window.location.href = "/api/extension/download"; }}
            onInstallGuide={() => setInstallGuideOpen(true)}
            onDat={() => setDatOpen(true)}
            onBoard={(board) => {
              if (board.id === "truckertools") {
                setTtTab("signin");
                setTtOpen(true);
              } else if (board.id === "trucksmarter") {
                setTsTab("signin");
                setTsOpen(true);
              } else setConnectBoard(board);
            }}
            onDisconnectDat={() => disconnectDat().catch(() => undefined)}
            onDisconnectTruckerTools={() => disconnectTruckerTools().catch(() => undefined)}
            onDisconnectTruckSmarter={() => disconnectTruckSmarter().catch(() => undefined)}
            onDisconnectBoard={(id) => {
              fetch("/api/boards/disconnect", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id }),
              })
                .then((res) => res.json())
                .then((data: { status?: { note?: string } }) => {
                  setBoardNotes((current) => ({ ...current, [id]: data.status?.note || "Disconnected." }));
                })
                .catch(() => undefined);
            }}
          />
          {datPill.spinning ? <span className="dat-pill busy"><DatGear />{datPill.label}</span> : null}
          {ttSync?.busy ? <span className="dat-pill busy"><DatGear />{ttSync.pill}</span> : null}
          <span className="header-updated">Last updated {fmtTime(scout?.fetchedAt)}</span>
          <button className="ghost plan-badge" onClick={() => setBillingOpen(true)}>
            {billing?.voiceEnabled ? "Base + Voice AI" : "Base Operations"}
          </button>
          <button className="ghost" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
            {theme === "dark" ? "Light mode" : "Dark mode"}
          </button>
        </div>
      </header>

      <nav className="tabs">
        {([
          ["dispatcher", "Dispatcher"],
          ["safety", "Safety Team"],
          ["driver", "Driver"],
        ] as const).map(([id, label]) => (
          <button key={id} className={`tab ${tab === id ? "active" : ""}`} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </nav>

      <div className="layout">
        <main className="stack">
          {error ? <div className="banner error">{error}</div> : null}

          {tab === "dispatcher" && (
            <>
              <section className="panel">
                <div className="row">
                  <div className="grow">
                    <h2 style={{ margin: 0 }}>Fleet roster</h2>
                    <p className="muted small" style={{ margin: "4px 0 0" }}>
                      {fleet.filter((item) => !item.id.startsWith("eld-")).length} drivers · included in Base Operations
                    </p>
                  </div>
                  <button type="button" className="primary" onClick={() => setDriversOpen(true)}>Manage Drivers</button>
                </div>
              </section>
              <section className="panel stack">
                <div className="row">
                  <div className="grow">
                    <h2 style={{ margin: 0 }}>Live load scouting</h2>
                    <p className="muted small" style={{ margin: "4px 0 0" }}>
                      Public boards plus DAT One, Trucker Tools, and TruckSmarter when connected. Cached results stay labeled.
                    </p>
                  </div>
                  <div className="scout-actions">
                    <button type="button" className="ghost scout-clear" onClick={clearScoutFilters} disabled={scouting} aria-label="Clear scout filters">Clear</button>
                    <button className="primary scout-button" onClick={() => refreshLoads().catch((err) => {
                      const message = err instanceof Error ? err.message : "Scout Live Loads failed.";
                      setError(message);
                      setExtensionSyncNote(message);
                      setScouting(false);
                    })} disabled={scouting || datSync?.busy || ttSync?.busy || tsSync?.busy}>
                      {scouting || datSync?.phase === "syncing" || ttSync?.phase === "syncing" || tsSync?.phase === "syncing" ? <><span className="scout-spinner" aria-hidden="true" />Scouting…</> : "Scout Live Loads"}
                    </button>
                  </div>
                </div>
                {extensionSyncNote ? <p className="small scout-status" role="status" aria-live="polite" style={{ margin: 0 }}>{extensionSyncNote}</p> : null}
                {scoutBoardErrors.length ? (
                  <div className="scout-board-errors" role="alert">
                    {uniqueScoutNotes(scoutBoardErrors).map((note) => <p key={note}>{note}</p>)}
                    {(datSync?.screenshotAvailable || ttSync?.screenshotAvailable || tsSync?.screenshotAvailable) ? (
                      <div className="row">
                        <button type="button" className="ghost" onClick={() => setScreenshotBoard((current) => current ? "" : (datSync?.screenshotAvailable ? "dat" : ttSync?.screenshotAvailable ? "truckertools" : "trucksmarter"))}>
                          {screenshotBoard ? "Hide failure screenshot" : "View failure screenshot"}
                        </button>
                      </div>
                    ) : null}
                    {screenshotBoard ? (
                      <img className="failure-screenshot" alt="Board failure screenshot" src={`/api/boards/failure-screenshot?board=${screenshotBoard}`} />
                    ) : null}
                  </div>
                ) : null}
                <div className="dat-search-bar">
                  <label className="field">
                    <span>Origin</span>
                    <input value={origin} onChange={(e) => setOrigin(e.target.value)} placeholder="Dallas, TX" />
                  </label>
                  <label className="field dh-field">
                    <span>DH-O</span>
                    <input inputMode="numeric" value={maxDeadhead} onChange={(e) => setMaxDeadhead(e.target.value)} placeholder="400" />
                  </label>
                  <button
                    type="button"
                    className="ghost dat-swap"
                    aria-label="Swap origin and destination"
                    onClick={() => {
                      const nextOrigin = preferredDest;
                      const nextDest = origin;
                      const nextDhO = destDeadhead;
                      const nextDhD = maxDeadhead;
                      setOrigin(nextOrigin);
                      setPreferredDest(nextDest);
                      setMaxDeadhead(nextDhO);
                      setDestDeadhead(nextDhD);
                    }}
                  >
                    ⇄
                  </button>
                  <label className="field dest-field">
                    <span>Destination</span>
                    <span className="clearable">
                      <input
                        value={preferredDest}
                        onChange={(e) => setPreferredDest(e.target.value)}
                        placeholder="Chicago, IL"
                      />
                      {preferredDest ? (
                        <button type="button" className="ghost clear-btn" onClick={() => setPreferredDest("")}>Clear</button>
                      ) : null}
                    </span>
                  </label>
                  <label className="field dh-field">
                    <span>DH-D</span>
                    <input inputMode="numeric" value={destDeadhead} onChange={(e) => setDestDeadhead(e.target.value)} placeholder="400" />
                  </label>
                  <label className="field equip-field">
                    <span>Equipment Type*</span>
                    <EquipmentPicker
                      codes={equipmentCodes}
                      mode={equipmentMode}
                      onApply={(codes, mode) => {
                        const nextCodes = parseEquipmentSelection(serializeEquipmentSelection(codes));
                        setEquipmentCodes(nextCodes);
                        setEquipmentMode(mode);
                        setWeightCap(normalizeWeightCap({ overallLbs: parseMaxWeightLbs(weightLbs), byClass: {} }, nextCodes));
                      }}
                    />
                  </label>
                  <label className="field">
                    <span>Load Type</span>
                    <select value={loadType} onChange={(e) => setLoadType(e.target.value as "both" | "full" | "partial")}>
                      <option value="both">Full & Partial</option>
                      <option value="full">Full</option>
                      <option value="partial">Partial</option>
                    </select>
                  </label>
                  <label className="field dh-field">
                    <span>Length ft</span>
                    <input inputMode="numeric" value={lengthFt} onChange={(e) => setLengthFt(e.target.value)} placeholder="26" />
                  </label>
                  <label className="field">
                    <span>Weight lbs</span>
                    <input
                      inputMode="numeric"
                      value={weightLbs}
                      onChange={(e) => {
                        const next = e.target.value;
                        setWeightLbs(next);
                        setWeightCap(normalizeWeightCap({ overallLbs: parseMaxWeightLbs(next), byClass: {} }, equipmentCodes));
                      }}
                      placeholder="10,000"
                    />
                  </label>
                  <label className="field date-range">
                    <span>Date Range*</span>
                    <DateRangePicker
                      start={dateStart}
                      end={dateEnd}
                      onChange={(nextStart, nextEnd) => {
                        setDateStart(nextStart);
                        setDateEnd(nextEnd);
                      }}
                    />
                  </label>
                </div>
                <div className="dat-secondary">
                  <label className="toggle-field">
                    <input type="checkbox" checked={includeDeadhead} onChange={(e) => setIncludeDeadhead(e.target.checked)} />
                    <span>Include Deadhead</span>
                  </label>
                  <label className="field compact-field">
                    <span>Search Back</span>
                    <select value={searchBackHours} onChange={(e) => setSearchBackHours(e.target.value)}>
                      <option value="1">1 HR</option>
                      <option value="4">4 HRS</option>
                      <option value="12">12 HRS</option>
                      <option value="24">24 HRS</option>
                      <option value="48">48 HRS</option>
                      <option value="72">72 HRS</option>
                    </select>
                  </label>
                  <label className="field compact-field hauldesk-score-filter">
                    <span>Min $/mi</span>
                    <input value={targetRpm} onChange={(e) => setTargetRpm(e.target.value)} placeholder="2.25" />
                  </label>
                  <label className="field compact-field">
                    <span>Source</span>
                    <select value={filterSource} onChange={(e) => setFilterSource(e.target.value)}>
                      <option value="all">All sources</option>
                      <option>Trulos</option>
                      <option>TQL Carrier Dashboard</option>
                      <option>123Loadboard</option>
                      <option>DAT One</option>
                      <option>Trucker Tools</option>
                      <option>TruckSmarter</option>
                    </select>
                  </label>
                </div>
                {destinationView.error ? <p className="small error">{destinationView.error}</p> : null}
                {preferredDest.trim() && !destinationView.error ? (
                  <p className="small muted" style={{ margin: 0 }}>
                    Showing loads within {destDeadhead || "the"} DH-D miles of {destinationView.target?.label}.
                  </p>
                ) : null}
                {dateStart || dateEnd ? (
                  <p className="small muted" style={{ margin: 0 }}>
                    Showing loads with pickup from {dateStart ? formatUsDate(dateStart) : "any"} to {dateEnd ? formatUsDate(dateEnd) : "any"}.
                  </p>
                ) : null}
                <div className="kpis">
                  <div className="kpi"><b>{scout?.summary.total ?? "—"}</b><span>Loads in view cache</span></div>
                  <div className="kpi"><b>{scout?.summary.liveLoads ?? "—"}</b><span>Live public loads</span></div>
                  <div className="kpi"><b>{scout?.summary.topAllInRpm != null ? `$${scout.summary.topAllInRpm.toFixed(2)}` : "—"}</b><span>{includeDeadhead ? "Top all-in RPM" : "Top loaded RPM"}</span></div>
                  <div className="kpi"><b>{atRisk}</b><span>Drivers at risk / delayed</span></div>
                </div>
                <p className="small muted" style={{ margin: 0 }}>
                  {scout?.summary.duplicatesMerged ?? 0} cross-platform duplicates merged
                </p>
              </section>

              <section className="panel stack assigned-accordion">
                <button
                  type="button"
                  className="assigned-toggle"
                  aria-expanded={assignedOpen}
                  aria-controls="assigned-loads-panel"
                  onClick={() => setAssignedOpen((open) => !open)}
                >
                  <span>Active Assigned Loads ({fleet.filter((item) => item.assignment).length})</span>
                  <span className={`assigned-chevron ${assignedOpen ? "open" : ""}`} aria-hidden="true">▾</span>
                </button>
                <div
                  id="assigned-loads-panel"
                  className={`assigned-panel ${assignedOpen ? "open" : ""}`}
                  aria-hidden={!assignedOpen}
                >
                  <div className="assigned-panel-inner">
                    {fleet.filter((item) => item.assignment).length ? (
                      <div className="roster">
                        {fleet.filter((item) => item.assignment).map((item) => {
                          const assigned = item.assignment!;
                          return (
                            <div className="assigned-row" key={assigned.id}>
                              <div>
                                <strong>{assigned.load.originCity}, {assigned.load.originState} → {assigned.load.destCity}, {assigned.load.destState}</strong>
                                <div className="small muted">{item.name} · {item.truckNumber} · {assigned.loadId} · {assigned.load.source}</div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="muted small">No active assigned loads.</p>
                    )}
                  </div>
                </div>
              </section>

              <section className="panel stack">
                <h3 style={{ margin: 0 }}>AI-scored top picks</h3>
                <div className="picks">
                  {visibleTopPicks.map((load, index) => (
                    <div className="pick" key={load.id}>
                      <span className="pick-rank">#{index + 1}</span>
                      <div className="pick-main">
                        <strong>{load.originCity}, {load.originState} → {load.destCity}, {load.destState}</strong>
                        <span className="small muted">Pickup {formatPickupDate(load.pickupDate, scout?.fetchedAt)}</span>
                        {load.destMatch ? <span className="dest-match">{load.destMatch.label}</span> : null}
                      </div>
                      <b className="pick-price">{load.postedRate != null ? fmtTotalPrice(load.postedRate) : "Rate not posted"}</b>
                      <span className="pick-weight">{compactWeightLabel(load, equipmentCodes, equipmentMode, weightCap)}</span>
                      <span className="pick-miles">{mileageBreakdown(load, includeDeadhead)}</span>
                      <span className="small muted pick-broker">{load.broker}</span>
                      <span className="pick-score">Score {load.qualityScore}</span>
                      <div className="row pick-actions">
                        <PickLifecycleButton
                          pick={pickFor(load.id)}
                          onPick={() => openPick(load)}
                          onReview={() => {
                            const current = pickFor(load.id);
                            if (current) setReviewPick(current);
                          }}
                        />
                        <button
                          className={pickFor(load.id)?.lifecycle === "confirmed" ? "assign-ready" : "ghost"}
                          disabled={pickFor(load.id)?.lifecycle !== "confirmed"}
                          onClick={() => openAssign(load.id)}
                        >
                          Assign to Driver
                        </button>
                      </div>
                    </div>
                  ))}
                  {!visibleTopPicks.length ? <p className="muted">Scout live loads to score top picks.</p> : null}
                </div>
              </section>

              <section className="panel stack">
                <h3 style={{ margin: 0 }}>Company & carrier lookup</h3>
                <div className="lookup">
                  <select value={carrierType} onChange={(e) => setCarrierType(e.target.value as "usdot" | "mc")}>
                    <option value="usdot">USDOT</option>
                    <option value="mc">MC</option>
                  </select>
                  <input value={carrierQ} onChange={(e) => setCarrierQ(e.target.value)} placeholder="Number" />
                  <button className="primary" onClick={lookupCarrier}>Check SAFER</button>
                </div>
                {carrier ? (
                  <div className="source">
                    <div className="row">
                      <strong>{carrier.found ? carrier.legalName : "No record"}</strong>
                      <Badge kind={carrier.sourceKind} />
                    </div>
                    <p className="small">USDOT {carrier.usdot || "—"} · {carrier.usdotStatus || "status unknown"}</p>
                    <p className="small">Authority: {carrier.operatingAuthority || "not listed"}</p>
                    <p className="small">Out of service: {carrier.outOfServiceDate || "None"}</p>
                    <p className="small muted">{carrier.physicalAddress} {carrier.phone}</p>
                    {carrier.redFlags.map((flag) => <p className="small error" key={flag}>{flag}</p>)}
                    <a className="small" href={carrier.snapshotUrl} target="_blank" rel="noreferrer">Open SAFER snapshot</a>
                  </div>
                ) : (
                  <p className="muted small">Live FMCSA SAFER lookup by USDOT or MC. Try USDOT 44110.</p>
                )}
              </section>

              <section className="panel stack">
                <div className="filters">
                  <input value={filterOrigin} onChange={(e) => setFilterOrigin(e.target.value)} placeholder="Filter origin" />
                  <select value={filterEquip} onChange={(e) => setFilterEquip(e.target.value)}>
                    <option value="all">All equipment</option>
                    <option value="V">V · Standard Vans</option>
                    <option value="F">F · Flatbeds</option>
                    <option value="R">R · Reefers</option>
                    <option value="S">S · Specialized Vans</option>
                    <option value="SB">SB · Box Trucks</option>
                    <option value="N">N · Conestoga</option>
                    <option value="C">C · Containers</option>
                    <option value="D">D · Standard Decks</option>
                    <option value="K">K · Specialized Decks</option>
                    <option value="B">B · Dry Bulk</option>
                    <option value="Z">Z · Hazardous Materials</option>
                    <option value="O">O · Other Equipment</option>
                    <option value="T">T · Tankers</option>
                  </select>
                  <input value={filterRpm} onChange={(e) => setFilterRpm(e.target.value)} placeholder="Min all-in RPM" />
                  <input value={filterDh} onChange={(e) => setFilterDh(e.target.value)} placeholder="Max deadhead" />
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Score</th><th>Age</th><th>Lane</th><th>Pickup</th><th>Equip</th><th>Cargo</th><th>Rate</th><th>{includeDeadhead ? "All-in RPM" : "Loaded RPM"}</th>
                        <th>DH-O</th><th>DH-D</th><th>Miles</th><th>Broker</th><th>Source</th>
                      </tr>
                    </thead>
                    <tbody>
                      {loads.slice(0, 80).map((load) => (
                        <tr key={load.id}>
                          <td>{load.qualityScore}</td>
                          <td>{load.ageLabel || (load.ageMinutes != null ? `${load.ageMinutes} min` : "—")}</td>
                          <td className="lane-cell">
                            {load.originCity}, {load.originState} → {load.destCity}, {load.destState}
                            {load.destMatch ? <span className="dest-match">{load.destMatch.label}</span> : null}
                            <div className="row pick-actions">
                              <PickLifecycleButton
                                pick={pickFor(load.id)}
                                onPick={() => openPick(load)}
                                onReview={() => {
                                  const current = pickFor(load.id);
                                  if (current) setReviewPick(current);
                                }}
                              />
                              <button
                                className={pickFor(load.id)?.lifecycle === "confirmed" ? "assign-ready" : "ghost"}
                                disabled={pickFor(load.id)?.lifecycle !== "confirmed"}
                                onClick={() => openAssign(load.id)}
                              >
                                Assign to Driver
                              </button>
                            </div>
                          </td>
                          <td>{formatPickupDate(load.pickupDate, scout?.fetchedAt)}</td>
                          <td>{load.equipmentCode ? `${load.equipmentCode} · ` : ""}{load.equipmentSubtype || load.equipment}</td>
                          <td className="cargo-cell">
                            <strong>{formatLoadSize(load.loadSize)}</strong>
                            <span className="cargo-detail">{formatWeightCapacity(load, equipmentCodes, equipmentMode, weightCap)}</span>
                            {load.capacity ? <span className="cargo-detail">Capacity {load.capacity}</span> : null}
                            {cargoDetailLines({ ...load, weightLbs: null }).map((line) => (
                              <span className="cargo-detail" key={line} title={line}>{line}</span>
                            ))}
                          </td>
                          <td>{load.postedRate ? `$${Math.round(load.postedRate).toLocaleString("en-US")}` : load.rateNote}</td>
                          <td>{load.allInRpm != null ? `$${load.allInRpm.toFixed(2)}` : "—"}</td>
                          <td>{load.deadheadMiles ?? "—"}</td>
                          <td>{load.destDeadheadMiles ?? load.destMatch?.milesFromTarget ?? "—"}</td>
                          <td>{load.loadedMiles ?? "—"}</td>
                          <td>
                            {load.broker}
                            {load.brokerEmail || load.contact || load.brokerPhone || load.brokerMc || load.brokerDot || load.csDtp ? (
                              <span className="cargo-detail">
                                {[load.brokerEmail, load.contact, load.brokerPhone && load.brokerPhone !== load.contact ? load.brokerPhone : "", load.brokerMc ? `MC ${load.brokerMc}` : "", load.brokerDot ? `DOT ${load.brokerDot}` : "", load.csDtp ? `CS/DTP ${load.csDtp}` : ""].filter(Boolean).join(" · ")}
                              </span>
                            ) : null}
                          </td>
                          <td>
                            {load.source} <Badge kind={load.sourceKind} />
                            {load.alsoOn?.length ? <span className="also-on">Also on {load.alsoOn.join(", ")}</span> : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!loads.length ? <p className="muted">No loads match the current filters.</p> : null}
              </section>
            </>
          )}

          {tab === "safety" && (
            <>
              <section className="panel stack">
                <div className="row">
                  <div className="banner grow">{fleetLabel}</div>
                  <button type="button" className="primary" onClick={() => setEldOpen(true)}>Connect ELD</button>
                </div>
                <FleetMap drivers={fleet} selectedId={selectedDriver} onSelect={setSelectedDriver} />
              </section>
              <section className="panel stack">
                <h3 style={{ margin: 0 }}>Driver safety roster & concern queue</h3>
                <div className="roster">
                  {fleet.map((item) => (
                    <button
                      key={item.id}
                      className={`driver-card ${item.id === selectedDriver ? "active" : ""}`}
                      onClick={() => setSelectedDriver(item.id)}
                      style={{ textAlign: "left" }}
                    >
                      <div>
                        <strong>{item.name}</strong> · {item.truckNumber} · {item.corridor.highways}
                        <div className="small muted">{dutyLabel(item.dutyStatus)} · {item.equipment}</div>
                        <div className="small">
                          {item.assignment
                            ? `Assigned ${item.assignment.load.originCity}, ${item.assignment.load.originState} → ${item.assignment.load.destCity}, ${item.assignment.load.destState} · ${item.assignment.loadId}`
                            : "No active assigned load"}
                        </div>
                        <div className="row" style={{ marginTop: 4 }}>
                          <span className={`badge insurance ${item.insuranceStatus === "active" ? "ok" : item.insuranceStatus === "expiring_soon" ? "warning" : item.insuranceStatus === "expired" ? "critical" : "pending"}`}>
                            {insuranceLabel(item.insuranceStatus)}
                          </span>
                        </div>
                        <div className="small muted">
                          {item.position.lat.toFixed(3)}, {item.position.lon.toFixed(3)} · {item.position.speedMph} mph · HOS {Math.floor(item.hosDriveRemainingMinLive / 60)}h {item.hosDriveRemainingMinLive % 60}m
                        </div>
                        <div className="small">
                          {item.concerns.filter((c) => c.severity !== "info").map((c) => c.title).join(" · ") || "No open warnings"}
                        </div>
                      </div>
                      <div className="stack">
                        <Badge kind={item.etaStatus === "On Time" || item.etaStatus === "Idle" ? "ok" : item.etaStatus === "Delayed" ? "critical" : "warning"} />
                        <span className="small">{item.etaStatus}</span>
                      </div>
                    </button>
                  ))}
                </div>
                {driver ? (
                  <div className="source">
                    <strong>{driver.name} corridor watch</strong>
                    <p className="small">
                      {driver.assignment
                        ? `Assigned load ${driver.assignment.loadId}: ${driver.assignment.load.originCity}, ${driver.assignment.load.originState} → ${driver.assignment.load.destCity}, ${driver.assignment.load.destState}`
                        : "No active assigned load"}
                    </p>
                    <p className="small">CDL {driver.cdlExpires} · Medical {driver.medicalExpires}</p>
                    {(driver.weatherAlerts.length ? driver.weatherAlerts : []).slice(0, 5).map((alert) => (
                      <p className="small" key={alert.id}><Badge kind={alert.sourceKind} /> {alert.event}: {alert.headline}</p>
                    ))}
                    {!driver.weatherAlerts.length ? <p className="small muted">No active NWS alerts for {driver.corridor.states.join(", ")} right now.</p> : null}
                  </div>
                ) : null}
                <div>
                  <h4>Open concerns ({concerns.length})</h4>
                  {concerns.map((concern) => (
                    <p className="small" key={concern.id}><Badge kind={concern.severity} /> {concern.title}: {concern.detail}</p>
                  ))}
                </div>
              </section>
            </>
          )}

          {tab === "driver" && (
            <section className="panel stack">
              <div className="row">
                <h2 style={{ margin: 0 }}>Driver trip view</h2>
                <select value={driver?.id ?? ""} onChange={(e) => setSelectedDriver(e.target.value)}>
                  {fleet.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.truckNumber}</option>)}
                </select>
              </div>
              {driver ? (
                <>
                  <div className="banner">{driver.telemetryLabel}</div>
                  <p className="small muted" style={{ margin: 0 }}>
                    {dutyLabel(driver.dutyStatus)} · {driver.equipment} · {driver.homeBase} · {driver.phone || "No phone"}
                  </p>
                  <div className="row">
                    <span className={`badge insurance ${driver.insuranceStatus === "active" ? "ok" : driver.insuranceStatus === "expiring_soon" ? "warning" : driver.insuranceStatus === "expired" ? "critical" : "pending"}`}>
                      Insurance {insuranceLabel(driver.insuranceStatus)}
                    </span>
                    <span className="small muted">
                      {driver.insuranceCompany || "No insurance company"} · {driver.insurancePolicyNumber || "No policy"} · {driver.insuranceExpires || "No expiration"}
                    </span>
                  </div>
                  <div className="kpis">
                    <div className="kpi"><b>{driver.etaStatus}</b><span>Live ETA status</span></div>
                    <div className="kpi"><b>{driver.remainingMiles ?? "—"}</b><span>Miles remaining</span></div>
                    <div className="kpi"><b>{fmtTime(driver.assignment?.expectedDropoff)}</b><span>Expected drop-off</span></div>
                    <div className="kpi"><b>{driver.assignment?.milestone.replace("_", " ") ?? "unassigned"}</b><span>Trip milestone</span></div>
                  </div>
                  {driver.assignment ? (
                    <div className="source">
                      <div className="row">
                        <strong>Load {driver.assignment.loadId}</strong>
                        <Badge kind={driver.assignment.load.sourceKind} />
                      </div>
                      <p>Broker: {driver.assignment.load.broker}</p>
                      <p>Pickup: {driver.assignment.load.originCity}, {driver.assignment.load.originState} facility</p>
                      <p>Drop-off: {driver.assignment.load.destCity}, {driver.assignment.load.destState} facility</p>
                      <p className="small muted">ETA {fmtTime(driver.etaIso)} · {driver.corridor.highways} · {driver.telemetryKind === "live" ? "live" : "simulated"} position {driver.position.lat.toFixed(3)}, {driver.position.lon.toFixed(3)}</p>
                    </div>
                  ) : (
                    <p className="muted">This driver has no active load. Assign one from the Dispatcher tab.</p>
                  )}
                  <div>
                    <h3>Road, weather, and corridor delays</h3>
                    {driver.weatherAlerts.length ? driver.weatherAlerts.map((alert) => (
                      <p key={alert.id} className="small"><Badge kind={alert.sourceKind} /> {alert.severity} · {alert.event} — {alert.headline}</p>
                    )) : <p className="muted small">No live NWS alerts on {driver.corridor.states.join("/")} right now. ETA still uses remaining distance and average truck speed.</p>}
                  </div>
                  <div className="milestones">
                    {([
                      ["arrived_pickup", "Arrived at Pickup"],
                      ["loaded", "Loaded"],
                      ["in_transit", "In Transit"],
                      ["delivered", "Delivered"],
                    ] as const).map(([id, label]) => (
                      <button key={id} className="ghost" onClick={() => setMilestone(id)} disabled={!driver.assignment}>
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="source">
                    <div className="row">
                      <strong>Hands-free driver copilot</strong>
                      <Badge kind={billing?.voiceEnabled ? "live" : "sample"} />
                    </div>
                    <p className="small muted">
                      {billing?.voiceEnabled
                        ? "Voice AI Add-On is active. Ask for ETA, weather, or HOS without typing."
                        : "Ask for ETA, weather, or HOS without typing. Locked on the Base plan; unlocked with the Voice AI Add-On."}
                    </p>
                    <div className="row">
                      <button className={handsFree ? "primary" : "ghost"} onClick={toggleHandsFree}>
                        {handsFree ? "Stop hands-free" : "Start hands-free voice"}
                      </button>
                      <button className="ghost" onClick={startPushToTalk}>Push to talk</button>
                    </div>
                    {voiceNote ? <p className="small">{voiceNote}</p> : null}
                  </div>
                </>
              ) : <p className="muted">Loading driver telemetry…</p>}
            </section>
          )}
        </main>
      </div>

      <button
        type="button"
        className={`agent-tab ${agentOpen ? "open" : ""}`}
        aria-expanded={agentOpen}
        aria-controls="ai-agent-drawer"
        onClick={() => setAgentOpen((open) => !open)}
      >
        AI Agent
      </button>
      <aside
        id="ai-agent-drawer"
        className={`agent-drawer ${agentOpen ? "open" : ""}`}
        aria-hidden={!agentOpen}
        inert={!agentOpen ? true : undefined}
      >
        <header>
          <div>
            <strong>AI Agent</strong>
            <p className="small muted" style={{ margin: "4px 0 0" }}>Chat or talk with the operations bot.</p>
          </div>
          <button type="button" className="ghost" onClick={() => setAgentOpen(false)}>Close</button>
        </header>
        <div className="chat">
          {chat.map((message) => (
            <div className={`chat-bubble ${message.role}`} key={message.id}>
              <span className="small muted">{message.role === "user" ? "You" : "AI Agent"}</span>
              <div className="small">{message.text}</div>
            </div>
          ))}
          {!chat.length ? <p className="muted small">Ask a question or use the mic to talk with the bot.</p> : null}
          {agentBusy ? <p className="muted small">AI Agent is answering…</p> : null}
          <div ref={chatEndRef} />
        </div>
        <form onSubmit={askAgent}>
          <input
            ref={agentInputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ask the AI Agent"
            disabled={!agentOpen}
          />
          <button
            type="button"
            className={`ghost mic ${listening ? "hot" : ""} ${billing?.voiceEnabled ? "" : "locked"}`}
            onClick={startPushToTalk}
            title={billing?.voiceEnabled ? "Push to talk" : "Voice AI Add-On required"}
          >
            {listening ? "Listening" : "Mic"}
          </button>
          <button className="primary" disabled={agentBusy || !agentOpen}>{agentBusy ? "…" : "Ask"}</button>
        </form>
        {voiceNote ? <p className="small muted" style={{ padding: "0 12px 10px" }}>{voiceNote}</p> : null}
      </aside>

      {eldOpen ? (
        <div className="modal-backdrop" onClick={() => setEldOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              <h2 style={{ margin: 0 }}>ELD Connector</h2>
              <button className="ghost" onClick={() => setEldOpen(false)}>Close</button>
            </div>
            <p className="small muted">
              ELD secrets stay on the server. Add them in App Secrets; this screen never asks for a key, token, or password.
            </p>
            <div className="row" style={{ margin: "10px 0" }}>
              <Badge kind={eldConnector?.live ? "LIVE" : "SIMULATED"} />
              <span className="small muted">
                {eldConnector?.provider === eldProvider
                  ? eldConnector.note
                  : `Save ${eldProvider === "motive" ? "Motive" : eldProvider === "samsara" ? "Samsara" : eldProvider === "geotab" ? "Geotab" : "Omnitracs"} and run Test Connection. Simulated telemetry stays on until credentials are verified.`}
              </span>
            </div>
            <label className="field">
              <span>ELD provider</span>
              <select value={eldProvider} onChange={(e) => setEldProvider(e.target.value as EldConnector["provider"])}>
                <option value="motive">Motive</option>
                <option value="samsara">Samsara</option>
                <option value="geotab">Geotab</option>
                <option value="omnitracs">Omnitracs</option>
              </select>
            </label>
            <div className="stack" style={{ marginTop: 10 }}>
              {(eldConnector?.provider === eldProvider ? eldConnector.fields : ELD_PROVIDER_FIELDS[eldProvider]).map((field) => (
                <label className="field" key={field.name}>
                  <span>{field.label}{field.required ? "" : " (optional)"}</span>
                  {field.secret ? (
                    <input value={field.set ? "Set in App Secrets" : "Missing — add in App Secrets"} readOnly />
                  ) : field.name.includes("SERVER") ? (
                    <input value={field.set ? "Set in App Secrets" : "Default my.geotab.com"} readOnly />
                  ) : (
                    <input
                      value={eldFleetId}
                      onChange={(e) => setEldFleetId(e.target.value)}
                      placeholder={field.name}
                    />
                  )}
                  <span className="small muted">App Secret <span className="mono">{field.name}</span></span>
                </label>
              ))}
            </div>
            <ul className="small">
              <li>Motive: <span className="mono">MOTIVE_API_KEY</span>, optional fleet id.</li>
              <li>Samsara: <span className="mono">SAMSARA_API_TOKEN</span>, optional org id.</li>
              <li>Geotab: <span className="mono">GEOTAB_USERNAME</span> and <span className="mono">GEOTAB_PASSWORD</span>, optional database and server.</li>
              <li>Omnitracs: <span className="mono">OMNITRACS_API_TOKEN</span>, optional organization id.</li>
            </ul>
            <div className="row">
              <button className="ghost" onClick={() => saveEldSettings().catch((err) => setEldTestNote(err instanceof Error ? err.message : "Could not save ELD settings"))}>Save provider</button>
              <button className="primary" onClick={testEldConnection} disabled={eldTesting}>
                {eldTesting ? "Testing…" : "Test Connection"}
              </button>
              <button className="ghost" onClick={() => setEldOpen(false)}>Done</button>
            </div>
            {eldTestNote ? <p className="small">{eldTestNote}</p> : null}
          </div>
        </div>
      ) : null}

      {datToast ? <div className="dat-toast" role="status">{datToast}</div> : null}

      {connectBoard ? (
        <BoardConnectModal
          board={connectBoard}
          note={boardNotes[connectBoard.id] || ""}
          onClose={() => setConnectBoard(null)}
          onStatus={(note) => setBoardNotes((current) => ({ ...current, [connectBoard.id]: note }))}
        />
      ) : null}

      {installGuideOpen ? (
        <div className="modal-backdrop" onClick={() => setInstallGuideOpen(false)}>
          <div className="modal dat-modal" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              <h2 style={{ margin: 0 }}>Install HaulDesk Companion</h2>
              <button className="ghost" onClick={() => setInstallGuideOpen(false)}>Close</button>
            </div>
            <ol className="extension-guide">
              <li>Download and unzip <strong>hauldesk-chrome-extension.zip</strong>.</li>
              <li>Open <code>chrome://extensions</code>.</li>
              <li>Turn on Developer Mode, then choose Load unpacked and select the unzipped folder.</li>
            </ol>
            <div className="row">
              <a className="primary button-link" href="/api/extension/download">Download Chrome Extension (.zip)</a>
              <button className="ghost" type="button" onClick={() => setInstallGuideOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      ) : null}

      {ttOpen ? (
        <div className="modal-backdrop" onClick={() => setTtOpen(false)}>
          <div className="modal dat-modal" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              <h2 style={{ margin: 0 }}>Connect Trucker Tools</h2>
              <button className="ghost" onClick={() => setTtOpen(false)}>Close</button>
            </div>
            {extensionConnected && ttSync?.browserAvailable === false ? (
              <div className="stack">
                <p className="small muted">HaulDesk Companion is connected. Open Trucker Tools in this Chrome profile and sign in. The tab stays on standby until you click Scout Live Loads.</p>
                <a className="primary button-link" href="https://bookaload.truckertools.com/loads" target="_blank" rel="noreferrer">Open Trucker Tools</a>
                <a className="ghost button-link" href="https://bookaload.truckertools.com/signup" target="_blank" rel="noreferrer">Register</a>
              </div>
            ) : ttSync?.phase === "needs_2fa" ? (
              <form className="dat-login" onSubmit={submitTtCode}>
                <p className="small muted">Trucker Tools needs a verification code to finish signing in. The code stays on the server for this login only.</p>
                <label className="field">
                  <span>Enter 2FA Code</span>
                  <input
                    value={ttCode}
                    onChange={(e) => setTtCode(e.target.value)}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    required
                  />
                </label>
                <div className="row">
                  <button className="primary" type="submit">Verify</button>
                  <button className="ghost" type="button" onClick={() => setTtOpen(false)}>Cancel</button>
                </div>
              </form>
            ) : (
              <>
                <div className="row board-tabs">
                  <button type="button" className={ttTab === "signin" ? "primary" : "ghost"} onClick={() => setTtTab("signin")}>Sign In</button>
                  <button type="button" className={ttTab === "register" ? "primary" : "ghost"} onClick={() => setTtTab("register")}>Register</button>
                </div>
                {ttTab === "signin" ? (
                  <form className="dat-login" onSubmit={submitTtLogin}>
                    <p className="small muted">
                      Sign in with the Trucker Tools account. The password is used only for this server login and is not saved in the browser.
                    </p>
                    <label className="field">
                      <span>Email / Username</span>
                      <input
                        value={ttEmail}
                        onChange={(e) => setTtEmail(e.target.value)}
                        autoComplete="username"
                        autoFocus
                        required
                      />
                    </label>
                    <label className="field">
                      <span>Password</span>
                      <input
                        type="password"
                        value={ttPassword}
                        onChange={(e) => setTtPassword(e.target.value)}
                        autoComplete="current-password"
                        required
                      />
                    </label>
                    <div className="row">
                      <button className="primary" type="submit" disabled={ttSync?.busy}>Connect</button>
                      {ttSync?.phase === "live" || ttSync?.phase === "blocked" || ttSync?.phase === "failed" ? (
                        <button className="ghost" type="button" onClick={() => disconnectTruckerTools().catch(() => undefined)}>Disconnect</button>
                      ) : null}
                      <button className="ghost" type="button" onClick={() => setTtOpen(false)}>Cancel</button>
                    </div>
                  </form>
                ) : (
                  <div className="stack">
                    <p className="small">Trucker Tools is free. Register on the official site, then come back to sign in.</p>
                    <a className="primary button-link" href="https://bookaload.truckertools.com/signup" target="_blank" rel="noreferrer">
                      Open Trucker Tools registration
                    </a>
                  </div>
                )}
              </>
            )}
            {!(extensionConnected && ttSync?.browserAvailable === false) ? (
              <div className="dat-api-note">
                <p className="small muted">
                  {ttSync?.browserAvailable === false
                    ? "This server has no browser, so the server sign-in cannot open Trucker Tools. Download the Chrome extension and sign in on your own Trucker Tools tab."
                    : "Playwright Chromium signs in on the server. The Companion extension remains available as an optional fallback."}
                </p>
                <div className="row">
                  <a className="primary button-link" href="/api/extension/download">Download Chrome Extension (.zip)</a>
                  <button className="ghost" type="button" onClick={() => setInstallGuideOpen(true)}>Install guide</button>
                </div>
              </div>
            ) : null}
            {ttSync?.note ? <p className="small">{ttSync.note}</p> : null}
          </div>
        </div>
      ) : null}

      {tsOpen ? (
        <div className="modal-backdrop" onClick={() => setTsOpen(false)}>
          <div className="modal dat-modal" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              <h2 style={{ margin: 0 }}>Connect TruckSmarter</h2>
              <button className="ghost" onClick={() => setTsOpen(false)}>Close</button>
            </div>
            <div className="row board-tabs">
              <button type="button" className={tsTab === "signin" ? "primary" : "ghost"} onClick={() => setTsTab("signin")}>Sign In</button>
              <button type="button" className={tsTab === "register" ? "primary" : "ghost"} onClick={() => setTsTab("register")}>Register</button>
            </div>
            {tsTab === "register" ? (
              <div className="stack">
                <p className="small">Don&apos;t have an account yet? Sign up as a carrier on TruckSmarter&apos;s official page, then come back and sign in.</p>
                <a className="primary button-link" href="https://app.trucksmarter.com/signup" target="_blank" rel="noreferrer">Register</a>
                <a className="ghost button-link" href="https://app.trucksmarter.com/signup" target="_blank" rel="noreferrer">Open TruckSmarter registration</a>
              </div>
            ) : extensionConnected && tsSync?.browserAvailable === false ? (
              <div className="stack">
                <p className="small muted">HaulDesk Companion is connected. Open TruckSmarter in this Chrome profile and sign in. The tab stays on standby until you click Scout Live Loads.</p>
                <a className="primary button-link" href="https://app.trucksmarter.com/" target="_blank" rel="noreferrer">Open TruckSmarter</a>
                <p className="small">Don&apos;t have an account yet?</p>
                <a className="ghost button-link" href="https://app.trucksmarter.com/signup" target="_blank" rel="noreferrer">Register</a>
              </div>
            ) : tsSync?.phase === "needs_2fa" ? (
              <form className="dat-login" onSubmit={submitTsCode}>
                <p className="small muted">TruckSmarter needs a verification code to finish signing in. The code stays on the server for this login only.</p>
                <label className="field">
                  <span>Enter 2FA Code</span>
                  <input value={tsCode} onChange={(e) => setTsCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" autoFocus required />
                </label>
                <div className="row">
                  <button className="primary" type="submit">Verify</button>
                  <button className="ghost" type="button" onClick={() => setTsOpen(false)}>Cancel</button>
                </div>
              </form>
            ) : (
              <form className="dat-login" onSubmit={submitTsLogin}>
                <p className="small muted">
                  Sign in with the TruckSmarter account. The password is used only for this server login and is not saved in the browser.
                </p>
                <label className="field">
                  <span>Email / Username</span>
                  <input value={tsEmail} onChange={(e) => setTsEmail(e.target.value)} autoComplete="username" autoFocus required />
                </label>
                <label className="field">
                  <span>Password</span>
                  <input type="password" value={tsPassword} onChange={(e) => setTsPassword(e.target.value)} autoComplete="current-password" required />
                </label>
                <div className="row">
                  <button className="primary" type="submit" disabled={tsBusy || tsSync?.busy}>{tsBusy || tsSync?.busy ? "Checking…" : "Connect"}</button>
                  {tsSync?.phase === "live" || tsSync?.phase === "blocked" || tsSync?.phase === "failed" || tsSync?.phase === "expired" ? (
                    <button className="ghost" type="button" onClick={() => disconnectTruckSmarter().catch(() => undefined)}>Disconnect</button>
                  ) : null}
                  <button className="ghost" type="button" onClick={() => setTsOpen(false)}>Cancel</button>
                </div>
              </form>
            )}
            {!(extensionConnected && tsSync?.browserAvailable === false) ? (
              <div className="dat-api-note">
                <p className="small muted">
                  {tsSync?.browserAvailable === false
                    ? "This server has no browser, so the server sign-in cannot open TruckSmarter. Download the Chrome extension and sign in on your own TruckSmarter tab."
                    : "Playwright Chromium signs in on the server. The Companion extension remains available as an optional fallback."}
                </p>
                <ol className="extension-guide">
                  <li>Download and unzip <strong>hauldesk-chrome-extension.zip</strong>.</li>
                  <li>Open <code>chrome://extensions</code>.</li>
                  <li>Turn on Developer Mode, then choose Load unpacked and select the unzipped folder.</li>
                </ol>
                <div className="row">
                  <a className="primary button-link" href="/api/extension/download">Download Chrome Extension (.zip)</a>
                  <button className="ghost" type="button" onClick={() => setInstallGuideOpen(true)}>Install guide</button>
                </div>
              </div>
            ) : null}
            {tsSync?.note ? <p className="small">{tsSync.note}</p> : null}
          </div>
        </div>
      ) : null}

      {datOpen ? (
        <div className="modal-backdrop" onClick={() => setDatOpen(false)}>
          <div className="modal dat-modal" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              <h2 style={{ margin: 0 }}>Connect DAT One</h2>
              <button className="ghost" onClick={() => setDatOpen(false)}>Close</button>
            </div>
            {extensionConnected && datSync?.browserAvailable === false ? (
              <div className="stack">
                <p className="small muted">HaulDesk Companion is connected. Open DAT One Search Loads in this Chrome profile and sign in. The tab stays on standby until you click Scout Live Loads.</p>
                <a className="primary button-link" href="https://one.dat.com/search-loads" target="_blank" rel="noreferrer">Open DAT One</a>
                <a className="ghost button-link" href="https://one.dat.com/" target="_blank" rel="noreferrer">DAT One signup</a>
              </div>
            ) : datSync?.phase === "needs_2fa" ? (
              <form className="dat-login" onSubmit={submitDatCode}>
                <p className="small muted">DAT One needs a verification code to finish signing in. The code stays on the server for this login only.</p>
                <label className="field">
                  <span>Enter 2FA Code</span>
                  <input
                    value={datCode}
                    onChange={(e) => setDatCode(e.target.value)}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    required
                  />
                </label>
                <div className="row">
                  <button className="primary" type="submit">Verify</button>
                  <button className="ghost" type="button" onClick={() => setDatOpen(false)}>Cancel</button>
                </div>
              </form>
            ) : (
              <form className="dat-login" onSubmit={submitDatLogin}>
                <p className="small muted">
                  Sign in with the DAT One account. The password is used only for this server login and is not saved in the browser.
                </p>
                <label className="field">
                  <span>Email / Username</span>
                  <input
                    value={datEmail}
                    onChange={(e) => setDatEmail(e.target.value)}
                    autoComplete="username"
                    autoFocus
                    required
                  />
                </label>
                <label className="field">
                  <span>Password</span>
                  <input
                    type="password"
                    value={datPassword}
                    onChange={(e) => setDatPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                  />
                </label>
                <div className="row">
                  <button className="primary" type="submit" disabled={datSync?.busy}>Connect</button>
                  {datSync?.phase === "live" || datSync?.phase === "blocked" || datSync?.phase === "failed" ? (
                    <button className="ghost" type="button" onClick={() => disconnectDat().catch(() => undefined)}>Disconnect</button>
                  ) : null}
                  <button className="ghost" type="button" onClick={() => setDatOpen(false)}>Cancel</button>
                </div>
              </form>
            )}
            {datSync?.phase !== "needs_2fa" ? (
              <p className="small">
                Don&apos;t have a DAT One login yet?{" "}
                <a href="https://one.dat.com/" target="_blank" rel="noreferrer">DAT One signup</a>
              </p>
            ) : null}
            {!(extensionConnected && datSync?.browserAvailable === false) ? (
              <div className="dat-api-note">
                <p className="small muted">
                  {datSync?.browserAvailable === false
                    ? "This server has no browser, so the server sign-in cannot open DAT One. Download the Chrome extension and sign in on your own DAT One tab."
                    : "Playwright Chromium signs in on the server. The Companion extension remains available as an optional fallback."}
                </p>
                <div className="row">
                  <a className="primary button-link" href="/api/extension/download">Download Chrome Extension (.zip)</a>
                  <button className="ghost" type="button" onClick={() => setInstallGuideOpen(true)}>Install guide</button>
                </div>
              </div>
            ) : null}
            {datSync?.note ? <p className="small">{datSync.note}</p> : null}
            {datConnector?.configured ? (
              <div className="dat-api-note">
                <p className="small muted">DAT API secrets are configured. Test Connection still checks that API mode.</p>
                <button className="ghost" type="button" onClick={testDatConnection} disabled={datTesting}>
                  {datTesting ? "Testing…" : "Test Connection"}
                </button>
                {datTestNote ? <p className="small">{datTestNote}</p> : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {billingOpen ? (
        <div className="modal-backdrop" onClick={() => setBillingOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              <h2 style={{ margin: 0 }}>Plan / Billing</h2>
              <button className="ghost" onClick={() => setBillingOpen(false)}>Close</button>
            </div>
            <p className="small muted">
              Demo billing only. No card is charged. Use the tier switcher to preview the locked Base plan and the unlocked Voice AI Add-On.
            </p>
            <div className="plan-grid">
              {(billing?.catalog ?? []).map((plan) => (
                <div key={plan.id} className={`plan-card ${billing?.planId === plan.id ? "active" : ""}`}>
                  <strong>{plan.name}</strong>
                  <div className="price">${plan.priceMonthly}<span>/mo</span></div>
                  <p className="small muted">{plan.tagline}</p>
                  <ul className="small">
                    {plan.includes.map((item) => <li key={item}>{item}</li>)}
                  </ul>
                </div>
              ))}
            </div>
            <p className="small">Voice AI Add-On is ${billing?.voiceAddonPrice ?? 49}/mo on top of Base Operations.</p>
            <div className="row">
              <button className={billing?.planId === "base" ? "primary" : "ghost"} onClick={() => switchPlan("base")}>
                Demo: Base Operations
              </button>
              <button className={billing?.planId === "base_voice" ? "primary" : "ghost"} onClick={() => switchPlan("base_voice")}>
                Demo: Base + Voice AI Add-On
              </button>
            </div>
            <p className="small muted">
              Speech path: {billing?.sttProvider === "xai" ? "xAI Speech-to-Text is configured" : "browser Web Speech API fallback (add XAI_API_KEY to enable xAI STT)"}.
            </p>
          </div>
        </div>
      ) : null}

      {upgradeOpen ? (
        <div className="modal-backdrop" onClick={() => setUpgradeOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginTop: 0 }}>Upgrade to Voice AI Add-On</h2>
            <p>The Base Operations Plan keeps the 3-tab dashboard and text AI. Voice-to-text and hands-free copilot are the optional paid layer.</p>
            <div className="plan-grid">
              <div className="plan-card">
                <strong>Base Operations Plan</strong>
                <div className="price">$149<span>/mo</span></div>
                <p className="small muted">Dispatcher, Safety, Driver, and typed AI queries.</p>
              </div>
              <div className="plan-card active">
                <strong>Voice AI Add-On</strong>
                <div className="price">+$49<span>/mo</span></div>
                <p className="small muted">Push-to-talk agent queries and hands-free driver/dispatcher commands.</p>
              </div>
            </div>
            <div className="row">
              <button className="primary" onClick={async () => { await switchPlan("base_voice"); setUpgradeOpen(false); setBillingOpen(true); }}>
                Enable Voice AI Add-On (demo)
              </button>
              <button className="ghost" onClick={() => setUpgradeOpen(false)}>Stay on Base</button>
            </div>
          </div>
        </div>
      ) : null}

      {driversOpen ? (
        <DriversPanel fleet={fleet} onClose={() => setDriversOpen(false)} onChanged={loadFleet} />
      ) : null}

      {pickLoad ? (
        <PickEmailModal
          load={pickLoad}
          fleet={fleet}
          initialDriverId={pickDriverId}
          mailNote={mailNote}
          onClose={() => setPickLoad(null)}
          onPicked={async () => {
            await loadPicks();
          }}
        />
      ) : null}

      {reviewPick ? (
        <SentEmailModal
          pick={reviewPick}
          onClose={() => setReviewPick(null)}
          onConfirmed={async () => {
            await loadPicks();
            setReviewPick(null);
          }}
        />
      ) : null}

      {assignLoadId ? (
        <div className="panel assign-pop">
          <strong>Assign load</strong>
          <p className="small muted">Persists to Safety and Driver tabs.</p>
          <select value={assignDriver} onChange={(e) => setAssignDriver(e.target.value)}>
            {fleet.filter((item) => !item.id.startsWith("eld-")).map((item) => <option key={item.id} value={item.id}>{item.name} · {dutyLabel(item.dutyStatus)}</option>)}
          </select>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="primary" onClick={assignSelected}>Confirm assign</button>
            <button className="ghost" onClick={() => setAssignLoadId(null)}>Cancel</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
