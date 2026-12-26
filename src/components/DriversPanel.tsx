"use client";

import { useEffect, useState } from "react";
import {
  DUTY_STATUSES,
  EQUIPMENT_TYPES,
  INSURANCE_STATUSES,
  dutyLabel,
  insuranceLabel,
} from "@/lib/driver-labels";
import type { DriverRecord, InsuranceStatus, LiveDriver } from "@/lib/types";

type Draft = {
  name: string;
  truckNumber: string;
  equipment: string;
  homeBase: string;
  phone: string;
  email: string;
  dutyStatus: string;
  insuranceStatus: InsuranceStatus;
  insuranceCompany: string;
  insuranceAgentName: string;
  insuranceAgentPhone: string;
  insuranceAgentEmail: string;
  insurancePolicyNumber: string;
  insuranceExpires: string;
};

const emptyDraft = (): Draft => ({
  name: "",
  truckNumber: "",
  equipment: "Dry Van",
  homeBase: "",
  phone: "",
  email: "",
  dutyStatus: "available",
  insuranceStatus: "pending",
  insuranceCompany: "",
  insuranceAgentName: "",
  insuranceAgentPhone: "",
  insuranceAgentEmail: "",
  insurancePolicyNumber: "",
  insuranceExpires: "",
});

function draftFrom(driver: DriverRecord): Draft {
  return {
    name: driver.name,
    truckNumber: driver.truckNumber,
    equipment: driver.equipment,
    homeBase: driver.homeBase,
    phone: driver.phone,
    email: driver.email,
    dutyStatus: driver.dutyStatus,
    insuranceStatus: driver.insuranceStatus,
    insuranceCompany: driver.insuranceCompany,
    insuranceAgentName: driver.insuranceAgentName,
    insuranceAgentPhone: driver.insuranceAgentPhone,
    insuranceAgentEmail: driver.insuranceAgentEmail,
    insurancePolicyNumber: driver.insurancePolicyNumber,
    insuranceExpires: driver.insuranceExpires ?? "",
  };
}

function insuranceTone(status: InsuranceStatus): string {
  if (status === "active") return "ok";
  if (status === "expiring_soon") return "warning";
  if (status === "expired") return "critical";
  return "pending";
}

export function DriversPanel({
  fleet,
  onClose,
  onChanged,
}: {
  fleet: LiveDriver[];
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [drivers, setDrivers] = useState<DriverRecord[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  async function loadRoster() {
    const res = await fetch("/api/drivers");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not load drivers");
    setDrivers(data.drivers ?? []);
  }

  useEffect(() => {
    loadRoster().catch((error: unknown) => setNote(error instanceof Error ? error.message : "Could not load drivers"));
  }, []);

  function setField<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function refresh() {
    await loadRoster();
    await onChanged();
  }

  async function saveNew() {
    setBusy(true);
    setNote("");
    try {
      const res = await fetch("/api/drivers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not add driver");
      setAdding(false);
      setDraft(emptyDraft());
      setNote(`${data.driver.name} added to the fleet roster.`);
      await refresh();
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not add driver");
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(id: string) {
    setBusy(true);
    setNote("");
    try {
      const res = await fetch("/api/drivers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...draft }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save driver");
      setEditingId(null);
      setNote(`${data.driver.name} saved.`);
      await refresh();
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not save driver");
    } finally {
      setBusy(false);
    }
  }

  async function saveStatus(driver: DriverRecord, dutyStatus: string) {
    setBusy(true);
    setNote("");
    try {
      const res = await fetch("/api/drivers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: driver.id, dutyStatus }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not update status");
      setNote(`${driver.name} is now ${dutyLabel(dutyStatus)}.`);
      await refresh();
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not update status");
      await loadRoster().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  async function remove(driver: DriverRecord) {
    const active = fleet.find((item) => item.id === driver.id)?.assignment;
    if (active) {
      setNote(`${driver.name} is on active load ${active.loadId}. Deliver or clear that load before removing the driver.`);
      setConfirmId(null);
      return;
    }
    setBusy(true);
    setNote("");
    try {
      const res = await fetch("/api/drivers", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: driver.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not remove driver");
      setConfirmId(null);
      if (editingId === driver.id) setEditingId(null);
      setNote(`${driver.name} removed from the fleet roster.`);
      await refresh();
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not remove driver");
    } finally {
      setBusy(false);
    }
  }

  const form = (
    <div className="driver-form">
      <label className="field"><span>Name</span><input value={draft.name} onChange={(e) => setField("name", e.target.value)} /></label>
      <label className="field"><span>Truck #</span><input value={draft.truckNumber} onChange={(e) => setField("truckNumber", e.target.value)} /></label>
      <label className="field">
        <span>Equipment</span>
        <select value={draft.equipment} onChange={(e) => setField("equipment", e.target.value)}>
          {EQUIPMENT_TYPES.map((item) => <option key={item}>{item}</option>)}
        </select>
      </label>
      <label className="field"><span>Home city</span><input value={draft.homeBase} onChange={(e) => setField("homeBase", e.target.value)} placeholder="Chicago, IL" /></label>
      <label className="field"><span>Phone</span><input value={draft.phone} onChange={(e) => setField("phone", e.target.value)} /></label>
      <label className="field"><span>Email (optional)</span><input value={draft.email} onChange={(e) => setField("email", e.target.value)} placeholder="driver@example.com" /></label>
      <label className="field">
        <span>Status</span>
        <select value={draft.dutyStatus} onChange={(e) => setField("dutyStatus", e.target.value)}>
          {DUTY_STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <label className="field">
        <span>Insurance status</span>
        <select value={draft.insuranceStatus} onChange={(e) => setField("insuranceStatus", e.target.value as InsuranceStatus)}>
          {INSURANCE_STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <label className="field"><span>Insurance company</span><input value={draft.insuranceCompany} onChange={(e) => setField("insuranceCompany", e.target.value)} /></label>
      <label className="field"><span>Insurance agent</span><input value={draft.insuranceAgentName} onChange={(e) => setField("insuranceAgentName", e.target.value)} /></label>
      <label className="field"><span>Agent phone</span><input value={draft.insuranceAgentPhone} onChange={(e) => setField("insuranceAgentPhone", e.target.value)} /></label>
      <label className="field"><span>Agent email</span><input value={draft.insuranceAgentEmail} onChange={(e) => setField("insuranceAgentEmail", e.target.value)} /></label>
      <label className="field"><span>Policy number</span><input value={draft.insurancePolicyNumber} onChange={(e) => setField("insurancePolicyNumber", e.target.value)} /></label>
      <label className="field"><span>Policy expiration</span><input type="date" value={draft.insuranceExpires} onChange={(e) => setField("insuranceExpires", e.target.value)} /></label>
    </div>
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal driver-modal" onClick={(e) => e.stopPropagation()}>
        <div className="row">
          <div className="grow">
            <h2 style={{ margin: 0 }}>Manage Drivers</h2>
            <p className="small muted" style={{ margin: "4px 0 0" }}>Fleet roster for Base Operations. Changes save to Safety, Driver, and load assignment.</p>
          </div>
          <button className="ghost" onClick={onClose}>Close</button>
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="primary" onClick={() => { setAdding(true); setEditingId(null); setDraft(emptyDraft()); setNote(""); }}>Add driver</button>
        </div>
        {adding ? (
          <div className="source" style={{ marginTop: 12 }}>
            <strong>New driver</strong>
            {form}
            <div className="row" style={{ marginTop: 10 }}>
              <button className="primary" disabled={busy} onClick={() => saveNew()}>Save driver</button>
              <button className="ghost" onClick={() => setAdding(false)}>Cancel</button>
            </div>
          </div>
        ) : null}
        <div className="roster" style={{ marginTop: 12 }}>
          {drivers.map((driver) => {
            const active = fleet.find((item) => item.id === driver.id)?.assignment;
            return (
              <div className="driver-roster-row" key={driver.id}>
                <div className="driver-roster-main">
                  <strong>{driver.name}</strong>
                  <span className="small muted">{driver.truckNumber} · {driver.equipment} · {driver.homeBase} · {driver.phone}{driver.email ? ` · ${driver.email}` : ""}</span>
                  <span className="small muted">
                    {driver.insuranceCompany || "No insurance company"} · {driver.insurancePolicyNumber || "No policy"} · {driver.insuranceExpires || "No expiration"}
                  </span>
                </div>
                <span className={`badge insurance ${insuranceTone(driver.insuranceStatus)}`}>{insuranceLabel(driver.insuranceStatus)}</span>
                <label className="field driver-status-field">
                  <span>Status</span>
                  <select
                    value={driver.dutyStatus}
                    disabled={busy}
                    onChange={(e) => saveStatus(driver, e.target.value)}
                  >
                    {DUTY_STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                </label>
                <div className="row">
                  <button className="ghost" onClick={() => { setEditingId(driver.id); setAdding(false); setDraft(draftFrom(driver)); setConfirmId(null); setNote(""); }}>Edit</button>
                  <button className="ghost" onClick={() => setConfirmId(driver.id)}>Remove</button>
                </div>
                {editingId === driver.id ? (
                  <div className="driver-edit">
                    {form}
                    <div className="row" style={{ marginTop: 10 }}>
                      <button className="primary" disabled={busy} onClick={() => saveEdit(driver.id)}>Save changes</button>
                      <button className="ghost" onClick={() => setEditingId(null)}>Cancel</button>
                    </div>
                  </div>
                ) : null}
                {confirmId === driver.id ? (
                  <div className="driver-edit">
                    <p className="small">
                      {active
                        ? `${driver.name} is on active load ${active.loadId}. Deliver or clear that load before removing the driver.`
                        : `Remove ${driver.name} from the fleet roster?`}
                    </p>
                    <div className="row">
                      {active ? null : <button className="primary" disabled={busy} onClick={() => remove(driver)}>Confirm remove</button>}
                      <button className="ghost" onClick={() => setConfirmId(null)}>{active ? "Close" : "Cancel"}</button>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        {note ? <p className="small" style={{ marginBottom: 0 }}>{note}</p> : null}
      </div>
    </div>
  );
}
