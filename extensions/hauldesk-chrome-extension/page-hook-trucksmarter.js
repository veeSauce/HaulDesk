(() => {
  if (window.__hauldeskTsHook) return;
  window.__hauldeskTsHook = true;

  function hostAllowed(url) {
    try {
      const host = new URL(String(url || ""), location.href).hostname;
      return /(^|\.)trucksmarter\.com$/i.test(host);
    } catch {
      return false;
    }
  }

  function authUrl(url) {
    return /\/(login|logout|oauth|token|password|signin|signup|otp|auth)\b/i.test(String(url || ""));
  }

  function loadPayloadUrl(url) {
    return /\/loads\//i.test(String(url || ""));
  }

  function unwrapBody(body) {
    let text = String(body || "").trim();
    for (let i = 0; i < 3 && text.startsWith("\"") && text.endsWith("\""); i += 1) {
      try {
        const parsed = JSON.parse(text);
        if (typeof parsed === "string") text = parsed.trim();
        else break;
      } catch {
        break;
      }
    }
    return text;
  }

  function publish(type, url, body) {
    if (!hostAllowed(url) || authUrl(url)) return;
    const text = unwrapBody(body);
    if (!text || text.length > 4000000) return;
    const loadPayload = loadPayloadUrl(url);
    if (type === "TS_SEARCH_REQUEST" && !loadPayload) return;
    if (type === "TS_SEARCH_BODY" && !loadPayload && text[0] !== "{" && text[0] !== "[") return;
    window.postMessage({
      source: "hauldesk-ts-page",
      type: loadPayload || type === "TS_SEARCH_REQUEST" ? (type === "TS_SEARCH_REQUEST" ? type : "TS_SEARCH_BODY") : "TS_API_BODY",
      url: String(url || "").split("?")[0],
      body: text,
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
    if (hostAllowed(url) && loadPayloadUrl(url)) {
      requestBody(args[0], args[1]).then((body) => publish("TS_SEARCH_REQUEST", url, body)).catch(() => undefined);
    }
    const response = await originalFetch.apply(this, args);
    try {
      if (hostAllowed(url)) {
        response.clone().text().then((body) => publish("TS_SEARCH_BODY", url, body)).catch(() => undefined);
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
      if (typeof args[0] === "string") publish("TS_SEARCH_REQUEST", this.__hauldeskUrl, args[0]);
    } catch {
      // ignore unreadable request bodies
    }
    this.addEventListener("load", () => {
      try {
        const body = typeof this.responseText === "string" ? this.responseText : "";
        publish("TS_SEARCH_BODY", this.__hauldeskUrl, body);
      } catch {
        // ignore unreadable responses
      }
    });
    return originalSend.apply(this, args);
  };
})();
