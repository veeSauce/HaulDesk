"use client";

import { useState, type FormEvent } from "react";
import type { LoadBoard } from "@/lib/load-boards";

export function BoardConnectModal({
  board,
  note,
  onClose,
  onStatus,
}: {
  board: LoadBoard;
  note: string;
  onClose: () => void;
  onStatus: (note: string) => void;
}) {
  const [tab, setTab] = useState<"signin" | "register">("signin");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(note);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/boards/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: board.id, username, password }),
      });
      const data = await res.json();
      setPassword("");
      if (!res.ok) throw new Error(data.error || "Could not start that load board sign-in.");
      const next = data.status?.note || "The board stayed Not Connected.";
      setMessage(next);
      onStatus(next);
    } catch (error) {
      setPassword("");
      setMessage(error instanceof Error ? error.message : "Could not start that load board sign-in.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal board-modal" onClick={(event) => event.stopPropagation()}>
        <div className="row">
          <div className="grow">
            <h2 style={{ margin: 0 }}>Connect {board.name}</h2>
            <p className="small muted" style={{ margin: "4px 0 0" }}>{board.tier}</p>
          </div>
          <button type="button" className="ghost" onClick={onClose}>Close</button>
        </div>
        <div className="row board-tabs">
          <button type="button" className={tab === "signin" ? "primary" : "ghost"} onClick={() => setTab("signin")}>Sign In</button>
          <button type="button" className={tab === "register" ? "primary" : "ghost"} onClick={() => setTab("register")}>Register</button>
        </div>
        {tab === "signin" ? (
          <form className="dat-login" onSubmit={submit}>
            <p className="small muted">
              The password is sent to the HaulDesk server for this sign-in only. It is not saved in the browser and is not returned in the response.
            </p>
            <label className="field">
              <span>Email / Username</span>
              <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" required />
            </label>
            <label className="field">
              <span>Password</span>
              <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required />
            </label>
            <div className="row">
              <button className="primary" type="submit" disabled={busy}>{busy ? "Checking…" : "Connect"}</button>
              <button className="ghost" type="button" onClick={onClose}>Cancel</button>
            </div>
          </form>
        ) : (
          <div className="stack">
            <p className="small">{board.registerNote}</p>
            <a className="primary button-link" href={board.registerUrl} target="_blank" rel="noreferrer">
              Open {board.name} registration
            </a>
          </div>
        )}
        {message ? <p className="small">{message}</p> : null}
      </div>
    </div>
  );
}
