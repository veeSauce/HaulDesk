(() => {
  const VERSION = "1.0.15";
  const REVISION = "capture";
  const STORE = "hauldeskTtLastSearch";
  if (window.__hauldeskTtHookVersion === VERSION && window.__hauldeskTtHookRevision === REVISION) return;
  if (typeof window.__hauldeskTtOrigFetch === "function") window.fetch = window.__hauldeskTtOrigFetch;
  if (window.__hauldeskTtOrigOpen) XMLHttpRequest.prototype.open = window.__hauldeskTtOrigOpen;
  if (window.__hauldeskTtOrigSend) XMLHttpRequest.prototype.send = window.__hauldeskTtOrigSend;
  if (window.__hauldeskTtOrigHeader) XMLHttpRequest.prototype.setRequestHeader = window.__hauldeskTtOrigHeader;
  if (typeof window.__hauldeskTtHookCleanup === "function") {
    try { window.__hauldeskTtHookCleanup(); } catch { /* previous hook listener already gone */ }
  }
  window.__hauldeskTtHookVersion = VERSION;
  window.__hauldeskTtHookRevision = REVISION;
  window.__hauldeskTtHook = true;
  window.__hauldeskExtVersion = VERSION;
  const originalFetch = window.fetch;
  window.__hauldeskTtOrigFetch = originalFetch;
  let lastSearch = null;
  try {
    const saved = sessionStorage.getItem(STORE);
    const parsed = saved ? JSON.parse(saved) : null;
    if (parsed && typeof parsed.body === "string" && parsed.body[0] === "{") lastSearch = parsed;
  } catch {
    lastSearch = null;
  }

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

  function searchUrl(url) {
    return /\/loads\/search/i.test(String(url || ""));
  }

  function publish(type, url, body) {
    if (!hostAllowed(url) || authUrl(url)) return;
    if (typeof body !== "string" || !body || body.length > 4000000) return;
    const search = searchUrl(url);
    if (type === "TT_SEARCH_REQUEST" && !search) return;
    if (type === "TT_SEARCH_BODY" && !search && body[0] !== "{" && body[0] !== "[") return;
    window.postMessage({
      source: "hauldesk-tt-page",
      type: search || type === "TT_SEARCH_REQUEST" ? type : "TT_API_BODY",
      url: String(url || "").split("?")[0],
      body,
    }, window.location.origin);
  }

  function headerObject(headers) {
    const out = {};
    if (!headers) return out;
    try {
      if (typeof headers.forEach === "function") {
        headers.forEach((value, key) => {
          out[key] = value;
        });
        return out;
      }
    } catch {
      // fall through
    }
    if (Array.isArray(headers)) {
      for (const pair of headers) {
        if (pair && pair[0]) out[pair[0]] = pair[1];
      }
      return out;
    }
    if (typeof headers === "object") {
      for (const key of Object.keys(headers)) out[key] = headers[key];
    }
    return out;
  }

  function rememberSearch(url, method, headers, body) {
    if (!hostAllowed(url) || authUrl(url) || !searchUrl(url)) return;
    if (typeof body !== "string" || !body || body[0] !== "{") return;
    lastSearch = {
      url: String(url || ""),
      method: String(method || "POST").toUpperCase(),
      headers: headerObject(headers),
      body,
    };
    try { sessionStorage.setItem(STORE, JSON.stringify(lastSearch)); } catch { /* private mode */ }
  }

  function requestBody(input, init) {
    if (init && typeof init.body === "string") return Promise.resolve(init.body);
    if (init && init.body && typeof init.body === "object" && typeof init.body.clone !== "function") {
      try { return Promise.resolve(JSON.stringify(init.body)); } catch { return Promise.resolve(""); }
    }
    if (input && typeof input === "object" && typeof input.clone === "function") {
      return input.clone().text().catch(() => "");
    }
    return Promise.resolve("");
  }

  function requestHeaders(input, init) {
    if (init && init.headers) return init.headers;
    if (input && typeof input === "object" && input.headers) return input.headers;
    return null;
  }

  function requestMethod(input, init) {
    if (init && init.method) return init.method;
    if (input && typeof input === "object" && input.method) return input.method;
    return "GET";
  }

  window.fetch = async function (...args) {
    const url = typeof args[0] === "string" ? args[0] : args[0] && args[0].url;
    if (hostAllowed(url) && searchUrl(url)) {
      requestBody(args[0], args[1]).then((body) => {
        rememberSearch(url, requestMethod(args[0], args[1]), requestHeaders(args[0], args[1]), body);
        publish("TT_SEARCH_REQUEST", url, body);
      }).catch(() => undefined);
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
  const originalSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  window.__hauldeskTtOrigOpen = originalOpen;
  window.__hauldeskTtOrigSend = originalSend;
  window.__hauldeskTtOrigHeader = originalSetHeader;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__hauldeskUrl = String(url || "");
    this.__hauldeskMethod = String(method || "GET");
    this.__hauldeskHeaders = {};
    return originalOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    try {
      this.__hauldeskHeaders = this.__hauldeskHeaders || {};
      this.__hauldeskHeaders[name] = value;
    } catch {
      // keep the page request unchanged
    }
    return originalSetHeader.call(this, name, value);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    try {
      if (typeof args[0] === "string") {
        rememberSearch(this.__hauldeskUrl, this.__hauldeskMethod, this.__hauldeskHeaders, args[0]);
        publish("TT_SEARCH_REQUEST", this.__hauldeskUrl, args[0]);
      }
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

  function equipmentCodes(filters) {
    if (filters.equipmentAll) return [];
    return String(filters.equipment || "").split(/[,\s|+]+/).map((part) => part.trim().toUpperCase()).filter(Boolean);
  }

  function rewriteBody(raw, filters) {
    let body;
    try { body = JSON.parse(raw); } catch { return null; }
    if (!body || typeof body !== "object") return null;
    if (filters.origin) {
      if (!Number.isFinite(Number(filters.originLat)) || !Number.isFinite(Number(filters.originLon))) return null;
      body.origin = {
        geolocation: {
          latitude: Number(filters.originLat),
          longitude: Number(filters.originLon),
          searchRadius: Number(filters.maxDeadhead) || 150,
        },
      };
    }
    if (filters.destination) {
      if (!Number.isFinite(Number(filters.destLat)) || !Number.isFinite(Number(filters.destLon))) return null;
      body.destination = {
        geolocation: {
          latitude: Number(filters.destLat),
          longitude: Number(filters.destLon),
          searchRadius: Number(filters.destDeadhead) || Number(filters.maxDeadhead) || 150,
        },
      };
    } else {
      delete body.destination;
    }
    const originGeo = body.origin && body.origin.geolocation ? body.origin.geolocation : null;
    if (filters.origin && (!originGeo || Math.abs(Number(originGeo.latitude) - Number(filters.originLat)) > 0.05 || Math.abs(Number(originGeo.longitude) - Number(filters.originLon)) > 0.05)) return null;
    const destGeo = body.destination && body.destination.geolocation ? body.destination.geolocation : null;
    if (filters.destination && (!destGeo || Math.abs(Number(destGeo.latitude) - Number(filters.destLat)) > 0.05 || Math.abs(Number(destGeo.longitude) - Number(filters.destLon)) > 0.05)) return null;
    if (filters.dateStart || filters.dateEnd) {
      body.pickupDateTime = { from: filters.dateStart || filters.dateEnd, to: filters.dateEnd || filters.dateStart };
    }
    const codes = equipmentCodes(filters);
    if (filters.equipmentAll) delete body.truckTypes;
    else if (codes.length) body.truckTypes = codes;
    if (filters.maxWeightLbs) body.weight = Number(filters.maxWeightLbs);
    if (filters.lengthFt) body.length = Number(filters.lengthFt);
    if (body.page != null) body.page = 1;
    return body;
  }

  function onTtReplay(event) {
    if (event.source !== window || !event.data || event.data.source !== "hauldesk-tt-replay" || event.data.hookVersion !== VERSION) return;
    if (event.data.type === "TT_TEMPLATE_STATUS") {
      window.postMessage({
        source: "hauldesk-tt-page",
        type: "TT_TEMPLATE_STATUS",
        requestId: event.data.requestId || "",
        ready: Boolean(lastSearch && lastSearch.body),
      }, window.location.origin);
      return;
    }
    if (event.data.type === "TT_SET_RADIUS") {
      const requestId = event.data.requestId || "";
      const finish = (result) => {
        window.postMessage({
          source: "hauldesk-tt-page",
          type: "TT_SET_RADIUS_RESULT",
          requestId,
          ok: Boolean(result && result.ok),
          reason: result && result.reason ? String(result.reason) : "",
          origin: result && result.origin != null ? result.origin : null,
          destination: result && result.destination != null ? result.destination : null,
          seen: result && result.seen ? String(result.seen) : "",
        }, window.location.origin);
      };
      if (!window.__hauldeskPlace || typeof window.__hauldeskPlace.radius !== "function") {
        finish({ ok: false, reason: "radius helper missing (radius controls: none)" });
        return;
      }
      window.__hauldeskPlace.radius(event.data.filters || {}).then(finish).catch((error) => {
        finish({ ok: false, reason: error instanceof Error ? error.message : "radius selection failed" });
      });
      return;
    }
    if (event.data.type === "TT_FILL_PLACE") {
      const requestId = event.data.requestId || "";
      const which = event.data.which === "destination" ? "destination" : "origin";
      const finish = (result) => {
        window.postMessage({
          source: "hauldesk-tt-page",
          type: "TT_FILL_PLACE_RESULT",
          requestId,
          ok: Boolean(result && result.ok),
          reason: result && result.reason ? String(result.reason) : "",
          value: result && result.value ? String(result.value) : "",
        }, window.location.origin);
      };
      if (!window.__hauldeskPlace || typeof window.__hauldeskPlace.fill !== "function") {
        finish({ ok: false, reason: which === "origin" ? "no Origin input found" : "no Destination input found" });
        return;
      }
      window.__hauldeskPlace.fill("truckertools", which, event.data.value || "").then(finish).catch((error) => {
        finish({ ok: false, reason: error instanceof Error ? error.message : "place selection failed" });
      });
      return;
    }
    if (event.data.type !== "TT_REPLAY_SEARCH") return;
    const requestId = event.data.requestId || "";
    const filters = event.data.filters || {};
    if (!lastSearch) {
      window.postMessage({ source: "hauldesk-tt-page", type: "TT_REPLAY_RESULT", requestId, ok: false, reason: "no-template" }, window.location.origin);
      return;
    }
    const body = rewriteBody(lastSearch.body, filters);
    if (!body) {
      window.postMessage({ source: "hauldesk-tt-page", type: "TT_REPLAY_RESULT", requestId, ok: false, reason: "filters-unmapped" }, window.location.origin);
      return;
    }
    const headers = { ...(lastSearch.headers || {}) };
    if (!headers["Content-Type"] && !headers["content-type"]) headers["Content-Type"] = "application/json";
    originalFetch(lastSearch.url, {
      method: lastSearch.method || "POST",
      headers,
      body: JSON.stringify(body),
      credentials: "include",
    }).then(async (response) => {
      const text = await response.text();
      publish("TT_SEARCH_BODY", lastSearch.url, text);
      window.postMessage({
        source: "hauldesk-tt-page",
        type: "TT_REPLAY_RESULT",
        requestId,
        ok: response.ok,
        status: response.status,
        url: String(lastSearch.url || "").split("?")[0],
        body: text,
        requestBody: JSON.stringify(body),
        reason: response.ok ? "" : `Trucker Tools search replay returned ${response.status}.`,
      }, window.location.origin);
    }).catch((error) => {
      window.postMessage({
        source: "hauldesk-tt-page",
        type: "TT_REPLAY_RESULT",
        requestId,
        ok: false,
        reason: error instanceof Error ? error.message : "Trucker Tools search replay failed.",
      }, window.location.origin);
    });
  }
  window.addEventListener("message", onTtReplay);
  window.__hauldeskTtHookCleanup = () => window.removeEventListener("message", onTtReplay);
})();
