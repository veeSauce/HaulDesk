(() => {
  if (window.__hauldeskTtHook) return;
  window.__hauldeskTtHook = true;

  function hostAllowed(url) {
    try {
      const host = new URL(String(url || ""), location.href).hostname;
      return /(^|\.)truckertools\.com$/i.test(host) || /(^|\.)amazonaws\.com$/i.test(host);
    } catch {
      return false;
    }
  }

  function authUrl(url) {
    return /\/(login|logout|oauth|token|refresh|password|signin|signup)\b/i.test(String(url || ""));
  }

  function publish(type, url, body) {
    if (!hostAllowed(url) || authUrl(url)) return;
    if (typeof body !== "string" || !body || body.length > 4000000) return;
    const search = /\/loads\/search/i.test(String(url || ""));
    if (type === "TT_SEARCH_REQUEST" && !search) return;
    if (type === "TT_SEARCH_BODY" && !search && body[0] !== "{" && body[0] !== "[") return;
    window.postMessage({
      source: "hauldesk-tt-page",
      type: search || type === "TT_SEARCH_REQUEST" ? type : "TT_API_BODY",
      url: String(url || "").split("?")[0],
      body,
    }, window.location.origin);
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
    if (hostAllowed(url) && /\/loads\/search/i.test(String(url || ""))) {
      requestBody(args[0], args[1]).then((body) => publish("TT_SEARCH_REQUEST", url, body)).catch(() => undefined);
    }
    const response = await originalFetch.apply(this, args);
    try {
      if (hostAllowed(url)) {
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
        const body = typeof this.responseText === "string" ? this.responseText : "";
        publish("TT_SEARCH_BODY", this.__hauldeskUrl, body);
      } catch {
        // ignore unreadable responses
      }
    });
    return originalSend.apply(this, args);
  };
})();
