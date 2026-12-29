(() => {
  if (document.documentElement.dataset.hauldeskBridge === "1") return;
  document.documentElement.dataset.hauldeskBridge = "1";
  const PAGE = "hauldesk-page";
  const BRIDGE = "hauldesk-bridge";

  function announce() {
    window.postMessage({ source: BRIDGE, type: "HAULDESK_EXTENSION_READY" }, window.location.origin);
  }

  announce();
  window.addEventListener("DOMContentLoaded", announce);
  window.setTimeout(announce, 500);

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== PAGE) return;
    const type = event.data.type;
    if (type !== "HAULDESK_SCOUT_REQUEST" && type !== "HAULDESK_STATUS_REQUEST") return;
    chrome.runtime.sendMessage({ type, payload: event.data.payload || {} }, (response) => {
      if (chrome.runtime.lastError) {
        window.postMessage({
          source: BRIDGE,
          type: type === "HAULDESK_SCOUT_REQUEST" ? "HAULDESK_EXTENSION_LOADS" : "HAULDESK_BOARD_STATUS",
          payload: { error: chrome.runtime.lastError.message, loads: [] },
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
    window.postMessage({ source: BRIDGE, type: message.type, payload: message.payload || {} }, window.location.origin);
    sendResponse({ ok: true });
  });
})();
