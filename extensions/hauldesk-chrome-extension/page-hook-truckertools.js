(() => {
  if (window.__hauldeskTtHook) return;
  window.__hauldeskTtHook = true;

  function publish(url, body) {
    if (!/\/loads\/search/i.test(String(url || ""))) return;
    if (typeof body !== "string" || !body || body.length > 2000000) return;
    window.postMessage({ source: "hauldesk-tt-page", type: "TT_SEARCH_BODY", body }, window.location.origin);
  }

  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await originalFetch.apply(this, args);
    try {
      const url = typeof args[0] === "string" ? args[0] : args[0] && args[0].url;
      if (/\/loads\/search/i.test(String(url || ""))) {
        response.clone().text().then((body) => publish(url, body)).catch(() => undefined);
      }
    } catch {
      // keep the page request unchanged
    }
    return response;
  };

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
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
