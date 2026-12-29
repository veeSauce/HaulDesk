(() => {
  if (window.__hauldeskTtHook) return;
  window.__hauldeskTtHook = true;

  function publish(type, url, body) {
    if (!/\/loads\/search/i.test(String(url || ""))) return;
    if (typeof body !== "string" || !body || body.length > 2000000) return;
    window.postMessage({ source: "hauldesk-tt-page", type, body }, window.location.origin);
  }

  function requestBody(input, init) {
    if (init && typeof init.body === "string") return Promise.resolve(init.body);
    if (input && typeof input === "object" && typeof input.clone === "function") {
      return input.clone().text().catch(() => "");
    }
    return Promise.resolve("");
  }

  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    const url = typeof args[0] === "string" ? args[0] : args[0] && args[0].url;
    if (/\/loads\/search/i.test(String(url || ""))) {
      requestBody(args[0], args[1]).then((body) => publish("TT_SEARCH_REQUEST", url, body)).catch(() => undefined);
    }
    const response = await originalFetch.apply(this, args);
    try {
      if (/\/loads\/search/i.test(String(url || ""))) {
        response.clone().text().then((body) => publish("TT_SEARCH_BODY", url, body)).catch(() => undefined);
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
    try {
      if (typeof args[0] === "string") publish("TT_SEARCH_REQUEST", this.__hauldeskUrl, args[0]);
    } catch {
      // ignore unreadable request bodies
    }
    this.addEventListener("load", () => {
      try {
        publish("TT_SEARCH_BODY", this.__hauldeskUrl, String(this.responseText || ""));
      } catch {
        // ignore unreadable responses
      }
    });
    return originalSend.apply(this, args);
  };
})();
