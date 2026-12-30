export type ExtensionBoardStatus = {
  hauldeskOpen?: boolean;
  truckerToolsOpen?: boolean;
  truckSmarterOpen?: boolean;
  datOpen?: boolean;
  truckerToolsLive?: boolean;
  truckSmarterLive?: boolean;
  datLive?: boolean;
  truckerToolsNote?: string;
  truckSmarterNote?: string;
  datNote?: string;
  error?: string;
};

export type ExtensionLoadPayload = {
  loads?: unknown[];
  notes?: string[];
  boardErrors?: string[];
  reason?: string;
  error?: string;
  requestId?: string;
  pushedAt?: number;
  board?: string;
  progress?: boolean;
  meta?: { note?: string; capturedVia?: string; rawCount?: number };
  status?: ExtensionBoardStatus;
};

const TT_EQUIPMENT: Record<string, string> = {
  V: "Van",
  F: "Flatbed",
  R: "Reefer",
  S: "Van Insulated",
  SB: "Straight Box Truck",
  N: "Conestoga",
  C: "Container",
  D: "Step Deck",
  K: "Removable GooseNeck",
  B: "Hopper Bottom",
  Z: "Van Hazmat",
  O: "Power Only",
  T: "Tanker Aluminum",
};

const DAT_EQUIPMENT: Record<string, string> = {
  V: "Vans (Standard)",
  F: "Flatbeds",
  R: "Reefers",
  S: "Vans (Specialized)",
  SB: "Box Truck",
  N: "Conestoga",
  C: "Containers",
  D: "Decks (Standard)",
  K: "Decks (Specialized)",
  B: "Dry Bulk",
  Z: "Hazardous Materials",
  O: "Other Equipment",
  T: "Tankers",
};

export function equipmentLabelsForBoards(codes: string[]) {
  return {
    truckerToolsEquipment: codes.map((code) => TT_EQUIPMENT[code] || code),
    datEquipment: codes.map((code) => DAT_EQUIPMENT[code] || code),
    equipmentAll: codes.length === 0 || codes.length >= 13,
  };
}

function staleCompanionReply(payload: { error?: string; notes?: string[] } | undefined) {
  const text = [payload?.error, ...(Array.isArray(payload?.notes) ? payload.notes : [])].filter(Boolean).join(" ");
  return /Companion was reloaded|Refresh this HaulDesk tab|Extension context invalidated/i.test(text);
}

function requestBridge<T>(type: string, payload: Record<string, unknown>, responseType: string, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(new Error("The HaulDesk extension did not answer."));
    }, timeoutMs);
    function onMessage(event: MessageEvent) {
      if (event.source !== window || !event.data || event.data.source !== "hauldesk-bridge") return;
      if (event.data.type !== responseType) return;
      const body = (event.data.payload || {}) as T & { error?: string; notes?: string[] };
      if (staleCompanionReply(body)) return;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(body);
    }
    window.addEventListener("message", onMessage);
    window.postMessage({ source: "hauldesk-page", type, payload }, window.location.origin);
  });
}

export function requestExtensionStatus() {
  return requestBridge<ExtensionBoardStatus>("HAULDESK_STATUS_REQUEST", {}, "HAULDESK_BOARD_STATUS", 8000);
}

export function requestExtensionScout(payload: Record<string, unknown>, onProgress?: (payload: ExtensionLoadPayload) => void) {
  const requestId = String(payload.requestId || `scout-${Date.now()}`);
  return new Promise<ExtensionLoadPayload>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(new Error("Scout Live Loads timed out before Trucker Tools and TruckSmarter finished."));
    }, 90000);
    function onMessage(event: MessageEvent) {
      if (event.source !== window || !event.data || event.data.source !== "hauldesk-bridge") return;
      if (event.data.type !== "HAULDESK_EXTENSION_LOADS") return;
      const body = (event.data.payload || {}) as ExtensionLoadPayload & { progress?: boolean };
      if (staleCompanionReply(body)) return;
      if (body.requestId && body.requestId !== requestId) return;
      if (body.reason === "sync") return;
      if (body.progress || body.board) {
        onProgress?.(body);
        return;
      }
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(body);
    }
    window.addEventListener("message", onMessage);
    window.postMessage({ source: "hauldesk-page", type: "HAULDESK_SCOUT_REQUEST", payload: { ...payload, requestId } }, window.location.origin);
  });
}

export async function syncExtensionLoads(loads: unknown[], sources?: Array<"DAT One" | "Trucker Tools" | "TruckSmarter">) {
  const res = await fetch("/api/loads/extension-sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ loads, sources, extensionActive: true }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Could not merge extension loads.");
  return data;
}

export async function clearExtensionLoads() {
  await fetch("/api/loads/extension-sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ extensionActive: false }),
  }).catch(() => undefined);
}

export async function clearDisplayedExtensionLoads() {
  await fetch("/api/loads/extension-sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clearLoads: true }),
  }).catch(() => undefined);
}
