(() => {
  if (document.documentElement.dataset.hauldeskBridge === "1") return;
  document.documentElement.dataset.hauldeskBridge = "1";
  const PAGE = "hauldesk-page";
  const BRIDGE = "hauldesk-bridge";
  const STORE_KEY = "hauldeskLatestLoads";
  let lastDelivered = "";

  function announce() {
    window.postMessage({ source: BRIDGE, type: "HAULDESK_EXTENSION_READY" }, window.location.origin);
  }

  function deliver(type, payload) {
    const body = payload || {};
    const stamp = `${type}|${body.requestId || ""}|${body.pushedAt || ""}|${Array.isArray(body.loads) ? body.loads.length : ""}|${body.reason || ""}`;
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

  announce();
  window.addEventListener("DOMContentLoaded", announce);
  window.setTimeout(announce, 500);
  readStoredLoads();

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== PAGE) return;
    const type = event.data.type;
    if (type !== "HAULDESK_SCOUT_REQUEST" && type !== "HAULDESK_STATUS_REQUEST") return;
    chrome.runtime.sendMessage({ type, payload: event.data.payload || {} }, (response) => {
      if (chrome.runtime.lastError) {
        if (type === "HAULDESK_SCOUT_REQUEST") readStoredLoads();
        window.postMessage({
          source: BRIDGE,
          type: type === "HAULDESK_SCOUT_REQUEST" ? "HAULDESK_EXTENSION_LOADS" : "HAULDESK_BOARD_STATUS",
          payload: { error: chrome.runtime.lastError.message, loads: [], requestId: event.data.payload && event.data.payload.requestId },
        }, window.location.origin);
        return;
      }
      window.postMessage({
        source: BRIDGE,
        type: response && response.type ? response.type : "HAULDESK_BOARD_STATUS",
        payload: response && response.payload ? response.payload : response || {},
      }, window.location.origin);
    });
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || (message.type !== "HAULDESK_EXTENSION_LOADS" && message.type !== "HAULDESK_BOARD_STATUS")) return;
    deliver(message.type, message.payload || {});
    sendResponse({ ok: true });
  });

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
