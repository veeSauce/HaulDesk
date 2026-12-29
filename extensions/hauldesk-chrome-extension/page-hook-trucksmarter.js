(() => {
  if (window.__hauldeskTsHook) return;
  window.__hauldeskTsHook = true;
  const originalFetch = window.fetch;
  let lastSearch = null;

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

  function searchUrl(url) {
    return /\/loads\/(searchV2Ungrouped|searchLoads|search)/i.test(String(url || ""));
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
    const text = unwrapBody(body);
    if (!text || text[0] !== "{") return;
    lastSearch = {
      url: String(url || ""),
      method: String(method || "POST").toUpperCase(),
      headers: headerObject(headers),
      body: text,
    };
  }

  function requestBody(input, init) {
    if (init && typeof init.body === "string") return Promise.resolve(init.body);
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
    if (hostAllowed(url) && loadPayloadUrl(url)) {
      requestBody(args[0], args[1]).then((body) => {
        rememberSearch(url, requestMethod(args[0], args[1]), requestHeaders(args[0], args[1]), body);
        publish("TS_SEARCH_REQUEST", url, body);
      }).catch(() => undefined);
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
  const originalSetHeader = XMLHttpRequest.prototype.setRequestHeader;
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
        publish("TS_SEARCH_REQUEST", this.__hauldeskUrl, args[0]);
      }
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

  const TRAILER_NAMES = {
    V: "Van",
    R: "Reefer",
    F: "Flatbed",
    O: "PowerOnly",
    PO: "PowerOnly",
    D: "StepDeck",
    SD: "StepDeck",
    N: "Conestoga",
    C: "Container",
    K: "GooseNeck",
    RGN: "GooseNeck",
    SB: "BoxTruck",
    CV: "CargoVan",
  };
  const TRAILER_CODES = {
    V: "V",
    R: "R",
    F: "F",
    O: "PO",
    PO: "PO",
    D: "SD",
    SD: "SD",
    N: "N",
    C: "C",
    K: "RGN",
    RGN: "RGN",
    SB: "SB",
    CV: "CV",
  };

  function equipmentCodes(filters) {
    if (filters.equipmentAll) return [];
    return String(filters.equipment || "").split(/[,\s|+]+/).map((part) => part.trim().toUpperCase()).filter(Boolean);
  }

  function trailerValues(filters, sample) {
    const codes = equipmentCodes(filters);
    if (!codes.length) return null;
    const sampleText = Array.isArray(sample) ? sample.join(" ") : "";
    const useCodes = !sampleText || /\b(V|R|F|PO|SD|SB|CV|RGN)\b/.test(sampleText);
    return codes.map((code) => (useCodes ? TRAILER_CODES[code] : TRAILER_NAMES[code])).filter(Boolean);
  }

  function cityLocation(filters, which) {
    const city = which === "origin" ? filters.originCity : filters.destCity;
    const state = which === "origin" ? filters.originState : filters.destState;
    const lat = which === "origin" ? filters.originLat : filters.destLat;
    const lon = which === "origin" ? filters.originLon : filters.destLon;
    if (!city || !state || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon))) return null;
    return {
      type: "city",
      city,
      state,
      latitude: Number(lat),
      longitude: Number(lon),
      countryCode: "US",
    };
  }

  function rewriteBody(raw, filters) {
    let body;
    try { body = JSON.parse(raw); } catch { return null; }
    if (!body || typeof body !== "object") return null;
    const sample = (body.filters && body.filters.trailerTypes) || body.trailerTypes;
    const trailers = trailerValues(filters, sample);
    if (trailers && trailers.length) {
      if (body.filters && typeof body.filters === "object") body.filters.trailerTypes = trailers;
      else body.trailerTypes = trailers;
    }
    if (filters.origin) {
      const pickup = cityLocation(filters, "origin");
      if (!pickup) return null;
      if ("pickupLocations" in body || !("origin" in body)) body.pickupLocations = [pickup];
      else body.origin = pickup;
    }
    if (filters.destination) {
      const delivery = cityLocation(filters, "destination");
      if (!delivery) return null;
      if ("deliveryLocations" in body || !("destination" in body)) body.deliveryLocations = [delivery];
      else body.destination = delivery;
    }
    if (filters.maxDeadhead && "pickupRadiusMiles" in body) body.pickupRadiusMiles = Number(filters.maxDeadhead);
    if (filters.destination && filters.destDeadhead && "deliveryRadiusMiles" in body) body.deliveryRadiusMiles = Number(filters.destDeadhead);
    if (!("pickupLocations" in body) && !("filters" in body) && !("trailerTypes" in body)) return null;
    return body;
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== "hauldesk-ts-board") return;
    if (event.data.type === "TS_TEMPLATE_STATUS") {
      window.postMessage({
        source: "hauldesk-ts-page",
        type: "TS_TEMPLATE_STATUS",
        requestId: event.data.requestId || "",
        ready: Boolean(lastSearch && lastSearch.body),
      }, window.location.origin);
      return;
    }
    if (event.data.type !== "TS_REPLAY_SEARCH") return;
    const requestId = event.data.requestId || "";
    const filters = event.data.filters || {};
    if (!lastSearch) {
      window.postMessage({ source: "hauldesk-ts-page", type: "TS_REPLAY_RESULT", requestId, ok: false, reason: "no-template" }, window.location.origin);
      return;
    }
    const body = rewriteBody(lastSearch.body, filters);
    if (!body) {
      window.postMessage({ source: "hauldesk-ts-page", type: "TS_REPLAY_RESULT", requestId, ok: false, reason: "filters-unmapped" }, window.location.origin);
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
      publish("TS_SEARCH_BODY", lastSearch.url, text);
      window.postMessage({
        source: "hauldesk-ts-page",
        type: "TS_REPLAY_RESULT",
        requestId,
        ok: response.ok,
        status: response.status,
        url: String(lastSearch.url || "").split("?")[0],
        body: text,
        reason: response.ok ? "" : `TruckSmarter search replay returned ${response.status}.`,
      }, window.location.origin);
    }).catch((error) => {
      window.postMessage({
        source: "hauldesk-ts-page",
        type: "TS_REPLAY_RESULT",
        requestId,
        ok: false,
        reason: error instanceof Error ? error.message : "TruckSmarter search replay failed.",
      }, window.location.origin);
    });
  });
})();
