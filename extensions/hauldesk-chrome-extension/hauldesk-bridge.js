(() => {
  const VERSION = "1.0.13";
  let previousAlive = false;
  try {
    previousAlive = typeof window.__hauldeskBridgeLive === "function" && window.__hauldeskBridgeLive() === true;
  } catch {
    previousAlive = false;
  }
  if (window.__hauldeskBridgeVersion === VERSION && previousAlive) {
    window.postMessage({ source: "hauldesk-bridge", type: "HAULDESK_EXTENSION_READY" }, window.location.origin);
    return;
  }
  if (typeof window.__hauldeskBridgeCleanup === "function") {
    try { window.__hauldeskBridgeCleanup(); } catch { /* previous bridge listener already gone */ }
  }
  window.__hauldeskBridgeVersion = VERSION;
  window.__hauldeskExtVersion = VERSION;
  window.__hauldeskBridgeLive = () => {
    try { return Boolean(chrome.runtime && chrome.runtime.id); } catch { return false; }
  };
  document.documentElement.dataset.hauldeskBridge = VERSION;
  const PAGE = "hauldesk-page";
  const BRIDGE = "hauldesk-bridge";
  const STORE_KEY = "hauldeskLatestLoads";
  let lastDelivered = "";

  function announce() {
    window.postMessage({ source: BRIDGE, type: "HAULDESK_EXTENSION_READY" }, window.location.origin);
  }

  function deliver(type, payload) {
    const body = payload || {};
    const stamp = `${type}|${body.requestId || ""}|${body.pushedAt || ""}|${Array.isArray(body.loads) ? body.loads.length : ""}|${body.reason || ""}|${body.progress ? 1 : 0}|${body.error || ""}`;
    if (type === "HAULDESK_EXTENSION_LOADS" && stamp === lastDelivered) return;
    if (type === "HAULDESK_EXTENSION_LOADS") lastDelivered = stamp;
    window.postMessage({ source: BRIDGE, type, payload: body }, window.location.origin);
  }

  function readStoredLoads() {
    try {
      chrome.storage.local.get(STORE_KEY, (stored) => {
        if (chrome.runtime.lastError) return;
        const payload = stored && stored[STORE_KEY];
        if (!payload || typeof payload !== "object") return;
        deliver("HAULDESK_EXTENSION_LOADS", payload);
      });
    } catch {
      // extension context may be reloading
    }
  }

  function extensionInvalidated() {
    try {
      return !chrome.runtime || !chrome.runtime.id;
    } catch {
      return true;
    }
  }

  function scoutError(requestId, message) {
    return {
      error: message,
      loads: [],
      notes: [message],
      reason: "scout",
      requestId: requestId || "",
    };
  }

  function sendRuntime(message, attempt) {
    return new Promise((resolve) => {
      if (extensionInvalidated()) {
        resolve({ error: "HaulDesk Companion was reloaded. Refresh this HaulDesk tab, then click Scout Live Loads again." });
        return;
      }
      try {
        chrome.runtime.sendMessage(message, (response) => {
          const failure = chrome.runtime.lastError && chrome.runtime.lastError.message;
          if (failure && attempt < 3 && /Receiving end does not exist|message port closed|Extension context invalidated|Could not establish connection/i.test(failure)) {
            window.setTimeout(() => {
              sendRuntime(message, attempt + 1).then(resolve);
            }, 300);
            return;
          }
          if (failure) {
            const messageText = /invalidated/i.test(failure)
              ? "HaulDesk Companion reconnected. Click Scout Live Loads again."
              : `HaulDesk Companion did not receive the request: ${failure}`;
            resolve({ error: messageText });
            return;
          }
          resolve(response || {});
        });
      } catch (error) {
        const messageText = error instanceof Error ? error.message : "HaulDesk Companion could not be reached.";
        resolve({
          error: /invalidated/i.test(messageText)
            ? "HaulDesk Companion reconnected. Click Scout Live Loads again."
            : messageText,
        });
      }
    });
  }

  announce();
  window.addEventListener("DOMContentLoaded", announce);
  window.setTimeout(announce, 500);
  readStoredLoads();

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== PAGE) return;
    if (!window.__hauldeskBridgeLive()) return;
    const type = event.data.type;
    if (type !== "HAULDESK_SCOUT_REQUEST" && type !== "HAULDESK_STATUS_REQUEST") return;
    const requestId = event.data.payload && event.data.payload.requestId ? String(event.data.payload.requestId) : "";
    sendRuntime({ type, payload: event.data.payload || {} }, 0).then((response) => {
      if (response && response.error && !response.type) {
        window.postMessage({
          source: BRIDGE,
          type: type === "HAULDESK_SCOUT_REQUEST" ? "HAULDESK_EXTENSION_LOADS" : "HAULDESK_BOARD_STATUS",
          payload: type === "HAULDESK_SCOUT_REQUEST" ? scoutError(requestId, response.error) : { error: response.error },
        }, window.location.origin);
        return;
      }
      window.postMessage({
        source: BRIDGE,
        type: response && response.type ? response.type : "HAULDESK_BOARD_STATUS",
        payload: response && response.payload ? response.payload : response || {},
      }, window.location.origin);
    });
  }, true);

  function onBridgeMessage(message, _sender, sendResponse) {
    if (!message || (message.type !== "HAULDESK_EXTENSION_LOADS" && message.type !== "HAULDESK_BOARD_STATUS")) return;
    deliver(message.type, message.payload || {});
    sendResponse({ ok: true });
  }
  chrome.runtime.onMessage.addListener(onBridgeMessage);
  window.__hauldeskBridgeCleanup = () => {
    try { chrome.runtime.onMessage.removeListener(onBridgeMessage); } catch { /* extension context may already be gone */ }
  };

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[STORE_KEY] || !changes[STORE_KEY].newValue) return;
    deliver("HAULDESK_EXTENSION_LOADS", changes[STORE_KEY].newValue);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") readStoredLoads();
  });
  window.addEventListener("focus", readStoredLoads);
  window.addEventListener("pageshow", readStoredLoads);
})();
