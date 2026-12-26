"use client";

import { useState } from "react";
import type { PickedLoad } from "@/lib/pick-email";

function fmt(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString();
}

export function SentEmailModal({
  pick,
  onClose,
  onConfirmed,
}: {
  pick: PickedLoad;
  onClose: () => void;
  onConfirmed: () => Promise<void>;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const confirmed = pick.lifecycle === "confirmed";

  async function markConfirmed() {
    setBusy(true);
    setNote("");
    try {
      const res = await fetch("/api/loads/confirm-broker", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loadId: pick.loadId, note: "Broker confirmed the terms." }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not mark broker confirmed");
      await onConfirmed();
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not mark broker confirmed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal pick-modal" onClick={(e) => e.stopPropagation()}>
        <div className="row">
          <div className="grow">
            <h2 style={{ margin: 0 }}>{confirmed ? "Confirmed" : "Sent · Awaiting Reply"}</h2>
            <p className="small muted" style={{ margin: "4px 0 0" }}>Exact broker email recorded for {pick.loadId}</p>
          </div>
          <button className="ghost" onClick={onClose}>Close</button>
        </div>
        <p className="small"><strong>To:</strong> {pick.recipients || "—"}</p>
        <p className="small"><strong>Sent:</strong> {fmt(pick.pickedAt)}</p>
        {confirmed ? <p className="small"><strong>Confirmed:</strong> {fmt(pick.confirmedAt)}</p> : null}
        <p className="small"><strong>Subject:</strong> {pick.subject}</p>
        <pre className="sent-body">{pick.body}</pre>
        {pick.sendNote ? <p className="small muted">{pick.sendNote}</p> : null}
        <div className="row" style={{ marginTop: 12 }}>
          {confirmed ? null : (
            <button className="primary" disabled={busy} onClick={() => markConfirmed()}>
              {busy ? "Saving…" : "Mark Broker Confirmed"}
            </button>
          )}
          <button className="ghost" onClick={onClose}>Done</button>
        </div>
        {note ? <p className="small">{note}</p> : null}
      </div>
    </div>
  );
}
