(() => {
  const VERSION = "1.0.16";
  if (window.__hauldeskDatHookVersion === VERSION) return;
  if (typeof window.__hauldeskDatOrigFetch === "function") window.fetch = window.__hauldeskDatOrigFetch;
  if (window.__hauldeskDatOrigOpen) XMLHttpRequest.prototype.open = window.__hauldeskDatOrigOpen;
  if (window.__hauldeskDatOrigSend) XMLHttpRequest.prototype.send = window.__hauldeskDatOrigSend;
  window.__hauldeskDatHookVersion = VERSION;
  window.__hauldeskDatHook = true;
  window.__hauldeskExtVersion = VERSION;

  function looksLikeSearch(url) {
    return /dat\.com/i.test(String(url || "")) && /search|match|load|freight/i.test(String(url || ""));
  }

  function publish(url, body) {
    if (!looksLikeSearch(url)) return;
    if (typeof body !== "string" || !body || body.length > 2000000) return;
    if (body[0] !== "{" && body[0] !== "[") return;
    window.postMessage({ source: "hauldesk-dat-page", type: "DAT_SEARCH_BODY", body }, window.location.origin);
  }

  const originalFetch = window.fetch;
  window.__hauldeskDatOrigFetch = originalFetch;
  window.fetch = async function (...args) {
    const response = await originalFetch.apply(this, args);
    try {
      const url = typeof args[0] === "string" ? args[0] : args[0] && args[0].url;
      if (looksLikeSearch(url)) {
        response.clone().text().then((body) => publish(url, body)).catch(() => undefined);
      }
    } catch {
      // keep the page request unchanged
    }
    return response;
  };

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  window.__hauldeskDatOrigOpen = originalOpen;
  window.__hauldeskDatOrigSend = originalSend;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__hauldeskUrl = String(url || "");
    return originalOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener("load", () => {
      try {
        publish(this.__hauldeskUrl, String(this.responseText || ""));
      } catch {
        // ignore unreadable responses
      }
    });
    return originalSend.apply(this, args);
  };
})();
