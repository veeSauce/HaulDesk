"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  browserSpeechAvailable,
  recordClip,
  startBrowserSpeech,
  transcribeWithBackend,
  type SpeechHandle,
} from "@/lib/voice";
import type {
  AgentEvent,
  CarrierRecord,
  DriverMilestone,
  LiveDriver,
  LoadRecord,
  ScoutResult,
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

function mileageBreakdown(load: LoadRecord) {
  const loaded = load.loadedMiles;
  const deadhead = load.deadheadMiles;
  const total = loaded != null && deadhead != null ? loaded + deadhead : loaded;
  const rpm = load.allInRpm != null ? `$${load.allInRpm.toFixed(2)}/mi all-in` : "all-in rate unavailable";
  return `${loaded ?? "—"} loaded mi + ${deadhead ?? "—"} DH mi = ${total ?? "—"} mi · ${rpm}`;
}

function Badge({ kind }: { kind: string }) {
  const cls = kind.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return <span className={`badge ${cls}`}>{kind}</span>;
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

export function AppShell() {
  const [tab, setTab] = useState<Tab>("dispatcher");
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [origin, setOrigin] = useState("Chicago, IL");
  const [equipment, setEquipment] = useState("van");
  const [targetRpm, setTargetRpm] = useState("2.25");
  const [maxDeadhead, setMaxDeadhead] = useState("100");
  const [scout, setScout] = useState<ScoutResult | null>(null);
  const [scouting, setScouting] = useState(false);
  const [error, setError] = useState("");
  const [filterOrigin, setFilterOrigin] = useState("");
  const [filterEquip, setFilterEquip] = useState("all");
  const [filterRpm, setFilterRpm] = useState("");
  const [filterDh, setFilterDh] = useState("");
  const [filterSource, setFilterSource] = useState("all");
  const [search, setSearch] = useState("");
  const [carrierQ, setCarrierQ] = useState("44110");
  const [carrierType, setCarrierType] = useState<"usdot" | "mc">("usdot");
  const [carrier, setCarrier] = useState<CarrierRecord | null>(null);
  const [fleet, setFleet] = useState<LiveDriver[]>([]);
  const [selectedDriver, setSelectedDriver] = useState<string>("drv-maya");
  const [assignLoadId, setAssignLoadId] = useState<string | null>(null);
  const [assignDriver, setAssignDriver] = useState("drv-nina");
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [query, setQuery] = useState("");
  const [answer, setAnswer] = useState("");
  const [agentBusy, setAgentBusy] = useState(false);
  const [billing, setBilling] = useState<BillingState | null>(null);
  const [billingOpen, setBillingOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [datOpen, setDatOpen] = useState(false);
  const [datConnector, setDatConnector] = useState<DatConnector | null>(null);
  const [datTesting, setDatTesting] = useState(false);
  const [datTestNote, setDatTestNote] = useState("");
  const [listening, setListening] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [voiceNote, setVoiceNote] = useState("");
  const speechRef = useState<{ current: SpeechHandle | null }>({ current: null })[0];
  const handsFreeRef = useState<{ current: boolean }>({ current: false })[0];

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const loadScout = useCallback(async (refresh: boolean) => {
    setScouting(true);
    setError("");
    try {
      const params = new URLSearchParams({
        origin,
        equipment,
        targetRpm,
        maxDeadhead,
        refresh: refresh ? "1" : "0",
      });
      const res = await fetch(`/api/scout?${params}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Scout failed");
      setScout(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Scout failed");
    } finally {
      setScouting(false);
    }
  }, [origin, equipment, targetRpm, maxDeadhead]);

  const loadFleet = useCallback(async () => {
    const res = await fetch("/api/fleet");
    const data = await res.json();
    if (res.ok) setFleet(data.drivers ?? []);
  }, []);

  const loadEvents = useCallback(async () => {
    const res = await fetch("/api/agent");
    const data = await res.json();
    if (res.ok) setEvents(data.events ?? []);
  }, []);

  const loadBilling = useCallback(async () => {
    const res = await fetch("/api/billing");
    const data = await res.json();
    if (res.ok) setBilling(data);
  }, []);

  const loadDatConnector = useCallback(async () => {
    const res = await fetch("/api/connectors/status");
    const data = await res.json();
    if (res.ok) setDatConnector(data.dat ?? null);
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

  useEffect(() => {
    loadScout(true);
    loadFleet();
    loadEvents();
    loadBilling();
    loadDatConnector();
    // Initial live scout only; later refreshes use the Scout Live Loads button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      loadFleet();
      loadEvents();
    }, 8000);
    return () => clearInterval(id);
  }, [loadFleet, loadEvents]);

  const loads = useMemo(() => {
    const rows = scout?.loads ?? [];
    return rows.filter((load) => {
      if (filterOrigin && !`${load.originCity} ${load.originState}`.toLowerCase().includes(filterOrigin.toLowerCase())) return false;
      if (filterEquip !== "all" && load.equipmentGroup !== filterEquip && !(filterEquip === "van" && load.equipmentGroup === "van_or_reefer")) return false;
      if (filterRpm && (load.allInRpm ?? 0) < Number(filterRpm)) return false;
      if (filterDh && (load.deadheadMiles ?? 9999) > Number(filterDh)) return false;
      if (filterSource !== "all") {
        const boards = [load.source, ...(load.seenOn ?? []), ...(load.alsoOn ?? [])];
        if (!boards.includes(filterSource)) return false;
      }
      if (search) {
        const blob = `${load.originCity} ${load.destCity} ${load.broker} ${load.equipment} ${load.source} ${(load.seenOn ?? []).join(" ")}`.toLowerCase();
        if (!blob.includes(search.toLowerCase())) return false;
      }
      return true;
    });
  }, [scout, filterOrigin, filterEquip, filterRpm, filterDh, filterSource, search]);

  const topPicks = scout?.topPicks?.length
    ? scout.topPicks.slice(0, 5)
    : (scout?.loads ?? []).filter((l) => l.postedRate).slice(0, 5);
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
    loadEvents();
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
    await loadEvents();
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
      await loadEvents();
    }
  }

  async function submitAgentQuery(text: string) {
    const spoken = text.trim();
    if (!spoken) return;
    setQuery(spoken);
    setAgentBusy(true);
    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: spoken }),
      });
      const data = await res.json();
      setAnswer(data.answer || data.error || "No answer");
      setEvents(data.events ?? events);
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
      loadEvents();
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
          <span className="badge simulated">ELD simulated</span>
          <span className="badge live">NWS live</span>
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
              <section className="panel stack">
                <div className="row">
                  <div className="grow">
                    <h2 style={{ margin: 0 }}>Live load scouting</h2>
                    <p className="muted small" style={{ margin: "4px 0 0" }}>
                      Public boards plus DAT One when connected. Last refresh {fmtTime(scout?.fetchedAt)}. Cached results stay labeled.
                    </p>
                  </div>
                  <button className="primary" onClick={() => loadScout(true)} disabled={scouting}>
                    {scouting ? "Scouting…" : "Scout Live Loads"}
                  </button>
                </div>
                <div className="filters">
                  <input value={origin} onChange={(e) => setOrigin(e.target.value)} placeholder="Origin, ST" />
                  <select value={equipment} onChange={(e) => setEquipment(e.target.value)}>
                    <option value="van">Dry van</option>
                    <option value="reefer">Reefer</option>
                    <option value="flatbed">Flatbed</option>
                    <option value="any">Any equipment</option>
                  </select>
                  <input value={targetRpm} onChange={(e) => setTargetRpm(e.target.value)} placeholder="Target RPM" />
                  <input value={maxDeadhead} onChange={(e) => setMaxDeadhead(e.target.value)} placeholder="Max deadhead" />
                  <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search loads" />
                  <select value={filterSource} onChange={(e) => setFilterSource(e.target.value)}>
                    <option value="all">All sources</option>
                    <option>Trulos</option>
                    <option>TQL Carrier Dashboard</option>
                    <option>123Loadboard</option>
                    <option>DAT One</option>
                  </select>
                </div>
                <div className="kpis">
                  <div className="kpi"><b>{scout?.summary.total ?? "—"}</b><span>Loads in view cache</span></div>
                  <div className="kpi"><b>{scout?.summary.liveLoads ?? "—"}</b><span>Live public loads</span></div>
                  <div className="kpi"><b>{scout?.summary.topAllInRpm != null ? `$${scout.summary.topAllInRpm.toFixed(2)}` : "—"}</b><span>Top all-in RPM</span></div>
                  <div className="kpi"><b>{atRisk}</b><span>Drivers at risk / delayed</span></div>
                </div>
                <p className="small muted" style={{ margin: 0 }}>
                  {scout?.summary.duplicatesMerged ?? 0} cross-platform duplicates merged
                </p>
                <div className="sources">
                  {(scout?.sources ?? []).map((source) => (
                    <div className="source" key={source.id}>
                      <div className="row">
                        <strong>{source.board}</strong>
                        <Badge kind={source.id === "dat" ? (source.badge || datConnector?.badge || source.kind) : source.kind} />
                      </div>
                      <p className="small muted">{source.loads} loads · {source.withRate} with rate</p>
                      <p className="small muted">{source.note}</p>
                      {source.id === "dat" ? (
                        <div className="row" style={{ marginTop: 8 }}>
                          <button className="primary" onClick={() => setDatOpen(true)}>
                            {datConnector?.configured ? "DAT One settings" : "Connect DAT One"}
                          </button>
                          <button className="ghost" onClick={testDatConnection} disabled={datTesting}>
                            {datTesting ? "Testing…" : "Test Connection"}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                  {!(scout?.sources ?? []).some((source) => source.id === "dat") ? (
                    <div className="source">
                      <div className="row">
                        <strong>DAT One</strong>
                        <Badge kind={datConnector?.badge || "NOT CONNECTED"} />
                      </div>
                      <p className="small muted">{datConnector?.note || "DAT One is not connected."}</p>
                      <div className="row" style={{ marginTop: 8 }}>
                        <button className="primary" onClick={() => setDatOpen(true)}>Connect DAT One</button>
                        <button className="ghost" onClick={testDatConnection} disabled={datTesting}>
                          {datTesting ? "Testing…" : "Test Connection"}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              </section>

              <section className="panel stack">
                <h3 style={{ margin: 0 }}>AI-scored top picks</h3>
                <div className="picks">
                  {topPicks.map((load) => (
                    <div className="pick" key={load.id}>
                      <strong>{load.originCity}, {load.originState} → {load.destCity}, {load.destState}</strong>
                      <div className="pick-pay">
                        <b>{load.postedRate != null ? fmtTotalPrice(load.postedRate) : "Rate not posted"}</b>
                        <span>{mileageBreakdown(load)}</span>
                      </div>
                      <div className="small muted">{load.broker} · score {load.qualityScore}</div>
                      <div className="small muted">{load.source}{load.alsoOn?.length ? ` · also on ${load.alsoOn.join(", ")}` : ""}</div>
                      <div className="row" style={{ marginTop: 8 }}>
                        <Badge kind={load.sourceKind} />
                        <button className="ghost" onClick={() => setAssignLoadId(load.id)}>Assign</button>
                      </div>
                    </div>
                  ))}
                  {!topPicks.length ? <p className="muted">Scout live loads to score top picks.</p> : null}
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
                    <option value="van">Van</option>
                    <option value="reefer">Reefer</option>
                    <option value="flatbed">Flatbed</option>
                  </select>
                  <input value={filterRpm} onChange={(e) => setFilterRpm(e.target.value)} placeholder="Min all-in RPM" />
                  <input value={filterDh} onChange={(e) => setFilterDh(e.target.value)} placeholder="Max deadhead" />
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Score</th><th>Lane</th><th>Equip</th><th>Rate</th><th>All-in RPM</th>
                        <th>DH</th><th>Miles</th><th>Broker</th><th>Source</th><th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {loads.slice(0, 80).map((load) => (
                        <tr key={load.id}>
                          <td>{load.qualityScore}</td>
                          <td>{load.originCity}, {load.originState} → {load.destCity}, {load.destState}</td>
                          <td>{load.equipment}</td>
                          <td>{load.postedRate ? `$${load.postedRate}` : load.rateNote}</td>
                          <td>{load.allInRpm != null ? `$${load.allInRpm.toFixed(2)}` : "—"}</td>
                          <td>{load.deadheadMiles ?? "—"}</td>
                          <td>{load.loadedMiles ?? "—"}</td>
                          <td>{load.broker}</td>
                          <td>
                            {load.source} <Badge kind={load.sourceKind} />
                            {load.alsoOn?.length ? <span className="also-on">Also on {load.alsoOn.join(", ")}</span> : null}
                          </td>
                          <td><button className="ghost" onClick={() => setAssignLoadId(load.id)}>Assign</button></td>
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
                <div className="banner">
                  Live Simulated ELD Telemetry — ready for Motive/Samsara feed. Markers follow real U.S. interstate coordinates and are not a connected truck GPS account.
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
                      <p className="small muted">ETA {fmtTime(driver.etaIso)} · {driver.corridor.highways} · simulated position {driver.position.lat.toFixed(3)}, {driver.position.lon.toFixed(3)}</p>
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

        <aside className="panel agent">
          <header>
            <strong>AI Operations Agent</strong>
            <p className="small muted" style={{ margin: "4px 0 0" }}>
              Scouts loads, flags FMCSA issues, watches ETA risk, and reads live NWS corridor alerts.
            </p>
          </header>
          {answer ? <div className="answer small">{answer}</div> : null}
          <div className="log">
            {events.map((event) => (
              <div className="event" key={event.id}>
                <time>{fmtTime(event.createdAt)} · {event.kind}</time>
                <div className="small">{event.message}</div>
              </div>
            ))}
            {!events.length ? <p className="muted small">Agent log will fill as scouting and safety checks run.</p> : null}
          </div>
          <form onSubmit={askAgent}>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder='Ask: best dry van out of Chicago over $2.50/mi' />
            <button
              type="button"
              className={`ghost mic ${listening ? "hot" : ""} ${billing?.voiceEnabled ? "" : "locked"}`}
              onClick={startPushToTalk}
              title={billing?.voiceEnabled ? "Push to talk" : "Voice AI Add-On required"}
            >
              {listening ? "Listening" : "Mic"}
            </button>
            <button className="primary" disabled={agentBusy}>{agentBusy ? "…" : "Ask"}</button>
          </form>
          {voiceNote ? <p className="small muted" style={{ padding: "0 12px 10px" }}>{voiceNote}</p> : null}
        </aside>
      </div>

      {datOpen ? (
        <div className="modal-backdrop" onClick={() => setDatOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              <h2 style={{ margin: 0 }}>Connect DAT One</h2>
              <button className="ghost" onClick={() => setDatOpen(false)}>Close</button>
            </div>
            <p className="small muted">
              DAT credentials stay on the server. Add them in App Secrets; this screen never asks for a key or password.
            </p>
            <div className="row" style={{ margin: "10px 0" }}>
              <Badge kind={datConnector?.badge || "NOT CONNECTED"} />
              <span className="small muted">{datConnector?.note}</span>
            </div>
            <ul className="small">
              <li>Set <span className="mono">DAT_API_KEY</span>, or both <span className="mono">DAT_CLIENT_ID</span> and <span className="mono">DAT_CLIENT_SECRET</span>.</li>
              <li>Optional: <span className="mono">DAT_USER_EMAIL</span> when DAT requires a user token.</li>
              <li>After the secrets are saved, use Test Connection. Live DAT loads then merge into All sources, the unified table, summary counts, and AI Top Picks.</li>
            </ul>
            <div className="row">
              <button className="primary" onClick={testDatConnection} disabled={datTesting}>
                {datTesting ? "Testing…" : "Test Connection"}
              </button>
              <button className="ghost" onClick={() => setDatOpen(false)}>Done</button>
            </div>
            {datTestNote ? <p className="small">{datTestNote}</p> : null}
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

      {assignLoadId ? (
        <div className="panel" style={{ position: "fixed", right: 24, bottom: 24, width: 320, zIndex: 40 }}>
          <strong>Assign load</strong>
          <p className="small muted">Persists to Safety and Driver tabs.</p>
          <select value={assignDriver} onChange={(e) => setAssignDriver(e.target.value)}>
            {fleet.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.dutyStatus}</option>)}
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
