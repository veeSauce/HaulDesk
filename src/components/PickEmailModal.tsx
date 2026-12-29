"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { SAMPLE_DISPATCHER_PROFILE, buildPickEmail, mailtoHref, originalPostingAction, type DispatcherProfile, type PickRecipientMode } from "@/lib/pick-email";
import type { LiveDriver, LoadRecord } from "@/lib/types";

const emptyProfile = (): DispatcherProfile => ({ ...SAMPLE_DISPATCHER_PROFILE });

export function PickEmailModal({
  load,
  fleet,
  initialDriverId,
  mailNote,
  onClose,
  onPicked,
}: {
  load: LoadRecord;
  fleet: LiveDriver[];
  initialDriverId: string;
  mailNote: string;
  onClose: () => void;
  onPicked: (loadId: string) => Promise<void>;
}) {
  const roster = fleet.filter((driver) => !driver.id.startsWith("eld-"));
  const [driverId, setDriverId] = useState(initialDriverId || roster.find((item) => item.dutyStatus === "available")?.id || roster[0]?.id || "");
  const driver = roster.find((item) => item.id === driverId) ?? null;
  const [profile, setProfile] = useState<DispatcherProfile>(emptyProfile);
  const [profileReady, setProfileReady] = useState(false);
  const draft = useMemo(() => buildPickEmail(load, driver, roster, profile), [load, driver, roster, profile]);
  const [mode, setMode] = useState<PickRecipientMode>("broker");
  const [brokerEmail, setBrokerEmail] = useState(load.brokerEmail ?? "");
  const [driverEmail, setDriverEmail] = useState(driver?.email ?? "");
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [bodyEdited, setBodyEdited] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [checklist, setChecklist] = useState<Array<{ name: string; label: string; set: boolean }>>([]);
  const [mailConfigured, setMailConfigured] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [mailto, setMailto] = useState("");
  const posting = originalPostingAction(load);
  const brokerEmailInput = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      brokerEmailInput.current?.scrollIntoView({ block: "center" });
    }, 40);
    return () => window.clearTimeout(timer);
  }, [load.id]);

  useEffect(() => {
    Promise.all([
      fetch("/api/dispatcher-profile").then((res) => res.json()),
      fetch("/api/loads/picks").then((res) => res.json()),
    ]).then(([profileData, pickData]) => {
      if (profileData.profile) setProfile(profileData.profile);
      setChecklist(pickData.mailChecklist ?? []);
      setMailConfigured(Boolean(pickData.mailConfigured));
      setProfileReady(true);
    }).catch(() => setProfileReady(true));
  }, []);

  useEffect(() => {
    if (!profileReady || bodyEdited) return;
    setSubject(draft.subject);
    setBody(draft.body);
  }, [draft, profileReady, bodyEdited]);

  function recipientsFor(nextMode: PickRecipientMode, broker: string, driverTo: string): string[] {
    if (nextMode === "broker") return broker.trim() ? [broker.trim()] : [];
    if (nextMode === "driver") return driverTo.trim() ? [driverTo.trim()] : [];
    return [broker.trim(), driverTo.trim()].filter(Boolean);
  }

  function applyDriver(nextId: string) {
    const next = roster.find((item) => item.id === nextId) ?? null;
    setDriverId(nextId);
    setDriverEmail(next?.email ?? "");
    setBodyEdited(false);
  }

  function updateProfile<K extends keyof DispatcherProfile>(key: K, value: string) {
    setProfile((current) => ({ ...current, [key]: value }));
    setBodyEdited(false);
  }

  const recipients = recipientsFor(mode, brokerEmail, driverEmail);
  const copyText = `To: ${recipients.join(", ")}\nSubject: ${subject}\n\n${body}`;

  async function saveProfile() {
    setBusy(true);
    setNote("");
    try {
      const res = await fetch("/api/dispatcher-profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profile),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save profile");
      setProfile(data.profile);
      setNote("Company profile saved. Broker emails will use these details.");
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not save profile");
    } finally {
      setBusy(false);
    }
  }

  async function copyEmail() {
    await navigator.clipboard.writeText(copyText);
    setNote("Email copied.");
  }

  async function sendTest() {
    setBusy(true);
    setNote("");
    try {
      await saveProfileQuiet();
      const res = await fetch("/api/loads/pick-email/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ load, driverId, testEmail, subject, body }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not send test email");
      if (data.checklist) setChecklist(data.checklist);
      setMailConfigured(Boolean(data.mailConfigured));
      setNote(data.note || "Test email finished.");
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not send test email");
    } finally {
      setBusy(false);
    }
  }

  async function saveProfileQuiet() {
    const res = await fetch("/api/dispatcher-profile", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.profile) setProfile(data.profile);
    }
  }

  async function pickAndSend() {
    setBusy(true);
    setNote("");
    try {
      await saveProfileQuiet();
      const res = await fetch("/api/loads/pick-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          load,
          driverId,
          mode,
          recipients,
          subject,
          body,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not pick load");
      setMailto(data.mailto || mailtoHref(recipients.join(","), subject, body));
      setNote(data.note || "Broker email recorded. Awaiting reply.");
      await onPicked(load.id);
      onClose();
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not pick load");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal pick-modal" onClick={(e) => e.stopPropagation()}>
        <div className="row">
          <div className="grow">
            <h2 style={{ margin: 0 }}>Pick Load & Send Email</h2>
            <p className="small muted" style={{ margin: "4px 0 0" }}>
              Broker outreach for {load.broker || "the listing brokerage"} · {load.originCity}, {load.originState} → {load.destCity}, {load.destState}
            </p>
          </div>
          <button className="ghost" onClick={onClose}>Close</button>
        </div>

        <div className="source posting-link">
          <strong>Original load posting</strong>
          <div className="row" style={{ marginTop: 8 }}>
            {posting.href ? (
              <a className="button-link" href={posting.href} target="_blank" rel="noreferrer">{posting.label}</a>
            ) : null}
            {posting.loginNote ? <span className="small muted">{posting.loginNote}</span> : null}
          </div>
          {posting.sampleNote ? <p className="small muted" style={{ margin: "8px 0 0" }}>{posting.sampleNote}</p> : null}
        </div>

        <div className="source" style={{ marginTop: 12 }}>
          <strong>My Company / Dispatcher Profile</strong>
          <p className="small muted">Sample values are pre-filled for testing. Edit them and save your real company details.</p>
          <div className="driver-form profile-form">
            <label className="field"><span>Dispatcher Name</span><input value={profile.dispatcherName} onChange={(e) => updateProfile("dispatcherName", e.target.value)} /></label>
            <label className="field"><span>Company Name</span><input value={profile.companyName} onChange={(e) => updateProfile("companyName", e.target.value)} /></label>
            <label className="field profile-span"><span>Company Address</span><input value={profile.companyAddress} onChange={(e) => updateProfile("companyAddress", e.target.value)} /></label>
            <label className="field"><span>Company Phone</span><input value={profile.companyPhone} onChange={(e) => updateProfile("companyPhone", e.target.value)} /></label>
            <label className="field"><span>USDOT #</span><input value={profile.usdot} onChange={(e) => updateProfile("usdot", e.target.value)} /></label>
            <label className="field"><span>MC #</span><input value={profile.mcNumber} onChange={(e) => updateProfile("mcNumber", e.target.value)} /></label>
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="ghost" disabled={busy} onClick={() => saveProfile()}>Save profile</button>
          </div>
        </div>

        <p className="small muted">{mailNote}</p>
        {!mailConfigured ? (
          <ul className="small mail-checklist">
            {(checklist.length ? checklist : [
              { name: "SMTP_PASS", label: "16-character Gmail App Password for vjabbal2018@gmail.com", set: false },
              { name: "RESEND_API_KEY", label: "Optional Resend API key fallback", set: false },
            ]).map((item) => (
              <li key={item.name}>
                <span className="mono">{item.name}</span> · {item.label} · {item.set ? "Set" : "Missing"}
              </li>
            ))}
          </ul>
        ) : null}

        <label className="field">
          <span>Assigned driver</span>
          <select value={driverId} onChange={(e) => applyDriver(e.target.value)}>
            {roster.map((item) => (
              <option key={item.id} value={item.id}>{item.name} · {item.truckNumber}</option>
            ))}
          </select>
        </label>
        <div className="row" style={{ marginTop: 10 }}>
          <span className="small muted">Recipient</span>
          {(["broker", "driver", "both"] as PickRecipientMode[]).map((item) => (
            <button
              key={item}
              type="button"
              className={mode === item ? "primary" : "ghost"}
              onClick={() => setMode(item)}
            >
              {item === "broker" ? "Broker" : item === "driver" ? "Assigned Driver" : "Both"}
            </button>
          ))}
        </div>
        {mode !== "driver" ? (
          <label className="field" style={{ marginTop: 10 }}>
            <span>Broker email</span>
            <input ref={brokerEmailInput} value={brokerEmail} onChange={(e) => setBrokerEmail(e.target.value)} placeholder="Broker email, or your test email while testing" />
          </label>
        ) : null}
        {mode !== "broker" ? (
          <label className="field" style={{ marginTop: 10 }}>
            <span>Driver email</span>
            <input value={driverEmail} onChange={(e) => setDriverEmail(e.target.value)} placeholder="Driver email from the roster" />
          </label>
        ) : null}
        <label className="field" style={{ marginTop: 10 }}>
          <span>Subject</span>
          <input value={subject} onChange={(e) => { setSubject(e.target.value); setBodyEdited(true); }} />
        </label>
        <label className="field" style={{ marginTop: 10 }}>
          <span>Body</span>
          <textarea value={body} onChange={(e) => { setBody(e.target.value); setBodyEdited(true); }} rows={16} />
        </label>

        <div className="source" style={{ marginTop: 12 }}>
          <strong>Test Email</strong>
          <p className="small muted">Send a copy of this broker email to yourself before emailing the broker. A test copy does not change the load status. To run the Pick workflow against your own inbox, put that address in Broker email and send.</p>
          <div className="row">
            <label className="field grow">
              <span>Your email</span>
              <input value={testEmail} onChange={(e) => setTestEmail(e.target.value)} placeholder="you@company.com" />
            </label>
            <button className="ghost" disabled={busy} onClick={() => sendTest()}>Test Email</button>
          </div>
        </div>

        <div className="row" style={{ marginTop: 12 }}>
          <button className="primary" disabled={busy} onClick={() => pickAndSend()}>
            {busy ? "Saving…" : "Send broker email"}
          </button>
          <a className="ghost button-link" href={mailto || mailtoHref(recipients.join(","), subject, body)}>Open in Email App</a>
          <button className="ghost" type="button" onClick={() => copyEmail().catch(() => setNote("Could not copy the email."))}>Copy Email</button>
          <button className="ghost" onClick={onClose}>Done</button>
        </div>
        {note ? <p className="small">{note}</p> : null}
      </div>
    </div>
  );
}
