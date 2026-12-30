"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LOAD_BOARD_GROUPS, LOAD_BOARDS, type LoadBoard } from "@/lib/load-boards";
import type { SourceStatus } from "@/lib/types";

export type BoardRowStatus = {
  live: boolean;
  label: string;
  note: string;
};

export function LoadBoardsMenu({
  sources,
  datLive,
  datNote,
  datLabel,
  truckerToolsLive,
  truckerToolsNote,
  truckerToolsLabel,
  truckSmarterLive,
  truckSmarterNote,
  truckSmarterLabel,
  boardNotes,
  extensionConnected,
  browserAvailable,
  onDat,
  onBoard,
  onDisconnectDat,
  onDisconnectTruckerTools,
  onDisconnectTruckSmarter,
  onDisconnectBoard,
  onDownloadExtension,
  onInstallGuide,
}: {
  sources: SourceStatus[];
  datLive: boolean;
  datNote: string;
  datLabel?: string;
  truckerToolsLive: boolean;
  truckerToolsNote: string;
  truckerToolsLabel?: string;
  truckSmarterLive: boolean;
  truckSmarterNote: string;
  truckSmarterLabel?: string;
  boardNotes: Record<string, string>;
  extensionConnected: boolean;
  browserAvailable: boolean;
  onDat: () => void;
  onBoard: (board: LoadBoard) => void;
  onDisconnectDat: () => void;
  onDisconnectTruckerTools: () => void;
  onDisconnectTruckSmarter: () => void;
  onDisconnectBoard: (id: string) => void;
  onDownloadExtension: () => void;
  onInstallGuide: () => void;
}) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState({ top: 56, left: 12, width: 360, maxHeight: 480 });

  function statusFor(board: LoadBoard): BoardRowStatus {
    if (board.id === "dat") {
      return { live: datLive, label: datLabel || (datLive ? "Live" : "Not Connected"), note: datNote };
    }
    if (board.id === "truckertools") {
      return { live: truckerToolsLive, label: truckerToolsLabel || (truckerToolsLive ? "Live" : "Not Connected"), note: truckerToolsNote };
    }
    if (board.id === "trucksmarter") {
      return { live: truckSmarterLive, label: truckSmarterLabel || (truckSmarterLive ? "Live" : "Not Connected"), note: truckSmarterNote };
    }
    if (board.scoutId) {
      const source = sources.find((item) => item.id === board.scoutId);
      const live = Boolean(source && source.kind === "live" && source.ok);
      return {
        live,
        label: live ? "Live" : "Not Connected",
        note: boardNotes[board.id] || source?.note || "",
      };
    }
    return {
      live: false,
      label: "Not Connected",
      note: boardNotes[board.id] || (board.access === "public" ? "Public search is not returning loads to HaulDesk." : "Sign in to connect this board."),
    };
  }

  const liveCount = LOAD_BOARDS.filter((board) => statusFor(board).live).length;

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = buttonRef.current?.getBoundingClientRect();
      const gutterRight = window.innerWidth <= 700 ? 56 : 12;
      const width = Math.min(380, window.innerWidth - 12 - gutterRight);
      const left = Math.min(Math.max(12, (rect?.right ?? window.innerWidth - gutterRight) - width), window.innerWidth - width - gutterRight);
      const top = Math.min((rect?.bottom ?? 48) + 8, window.innerHeight - 160);
      const maxHeight = Math.max(180, window.innerHeight - top - 12);
      setBox({ top, left, width, maxHeight });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="load-boards">
      <button
        ref={buttonRef}
        type="button"
        className={`dat-pill load-boards-trigger ${liveCount ? "connected" : "not-connected"}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((current) => !current)}
      >
        {liveCount ? <span className="live-dot" aria-hidden="true" /> : null}
        Load Boards · {liveCount} Live
      </button>
      {open ? createPortal(
        <div
          ref={menuRef}
          className="load-boards-menu"
          role="dialog"
          aria-label="Load Boards"
          style={{ top: box.top, left: box.left, width: box.width, maxHeight: box.maxHeight }}
        >
          <section className="load-board-group extension-status">
            <h3>Extension Status</h3>
            <div className="load-board-row">
              <div className="load-board-main">
                <span>
                  <strong>{extensionConnected ? "Chrome Extension: Connected" : "Chrome Extension: Not Installed"}</strong>
                  <span className="small muted">
                    {extensionConnected
                      ? "Trucker Tools, TruckSmarter, and DAT One use the signed-in board tabs."
                      : browserAvailable
                        ? "Playwright Chromium is available, so Connect and Scout Live Loads use the server-side runner. The extension stays available as an optional fallback."
                        : "This server has no browser. Download the extension to sync Trucker Tools, TruckSmarter, and DAT One."}
                  </span>
                </span>
                <span className={`badge ${extensionConnected ? "live" : "not-connected"}`}>{extensionConnected ? "Connected" : "Not Installed"}</span>
              </div>
              {!extensionConnected ? (
                <div className="row extension-actions">
                  <button type="button" className="primary" onClick={() => { setOpen(false); onDownloadExtension(); }}>Download Chrome Extension (.zip)</button>
                  <button type="button" className="ghost" onClick={() => { setOpen(false); onInstallGuide(); }}>Install guide</button>
                </div>
              ) : null}
            </div>
          </section>
          {LOAD_BOARD_GROUPS.map((group) => (
            <section key={group.id} className="load-board-group">
              <h3>{group.label}</h3>
              {LOAD_BOARDS.filter((board) => board.group === group.id).map((board) => {
                const status = statusFor(board);
                return (
                  <div className="load-board-row" key={board.id}>
                    <button
                      type="button"
                      className="load-board-main"
                      onClick={() => {
                        setOpen(false);
                        if (board.access === "dat") onDat();
                        else if (board.access === "login") onBoard(board);
                        else window.open(board.url, "_blank", "noopener,noreferrer");
                      }}
                    >
                      <span>
                        <strong>{board.name}</strong>
                        <span className="small muted">{board.tier}</span>
                      </span>
                      <span className={`badge ${status.live ? "live" : status.label === "Session Expired" ? "auth-failed" : "not-connected"}`}>{status.label}</span>
                    </button>
                    {board.id === "dat" && datLive && !extensionConnected ? (
                      <button type="button" className="ghost load-board-disconnect" onClick={onDisconnectDat}>Disconnect</button>
                    ) : null}
                    {board.id === "truckertools" && truckerToolsLive && !extensionConnected ? (
                      <button type="button" className="ghost load-board-disconnect" onClick={onDisconnectTruckerTools}>Disconnect</button>
                    ) : null}
                    {board.id === "trucksmarter" && truckSmarterLive && !extensionConnected ? (
                      <button type="button" className="ghost load-board-disconnect" onClick={onDisconnectTruckSmarter}>Disconnect</button>
                    ) : null}
                    {board.access === "login" && board.id !== "truckertools" && board.id !== "trucksmarter" && boardNotes[board.id] ? (
                      <button type="button" className="ghost load-board-disconnect" onClick={() => onDisconnectBoard(board.id)}>Disconnect</button>
                    ) : null}
                    {status.note ? <p className="small muted load-board-note">{status.note}</p> : null}
                  </div>
                );
              })}
            </section>
          ))}
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
