(() => {
  const VERSION = "1.0.16";
  if (window.__hauldeskTsHookVersion === VERSION) return;
  if (typeof window.__hauldeskTsOrigFetch === "function") window.fetch = window.__hauldeskTsOrigFetch;
  if (window.__hauldeskTsOrigOpen) XMLHttpRequest.prototype.open = window.__hauldeskTsOrigOpen;
  if (window.__hauldeskTsOrigSend) XMLHttpRequest.prototype.send = window.__hauldeskTsOrigSend;
  if (window.__hauldeskTsOrigHeader) XMLHttpRequest.prototype.setRequestHeader = window.__hauldeskTsOrigHeader;
  if (typeof window.__hauldeskTsHookCleanup === "function") {
    try { window.__hauldeskTsHookCleanup(); } catch { /* previous hook listener already gone */ }
  }
  window.__hauldeskTsHookVersion = VERSION;
  window.__hauldeskTsHook = true;
  window.__hauldeskExtVersion = VERSION;
  const originalFetch = window.fetch;
  window.__hauldeskTsOrigFetch = originalFetch;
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
    return /\/loads\/(searchV2Ungrouped|searchLoads|search)/i.test(String(url || ""))
      || /\/(loadboard|search)\/.*(load|search)/i.test(String(url || ""));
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
  window.__hauldeskTsOrigOpen = originalOpen;
  window.__hauldeskTsOrigSend = originalSend;
  window.__hauldeskTsOrigHeader = originalSetHeader;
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

  function writeLocation(target, location) {
    if (!target || typeof target !== "object") return false;
    let wrote = false;
    if ("pickupLocations" in target) { target.pickupLocations = [location.pickup || target.pickupLocations]; wrote = true; }
    if ("deliveryLocations" in target) { target.deliveryLocations = location.delivery ? [location.delivery] : target.deliveryLocations; wrote = true; }
    if ("origin" in target && location.pickup) { target.origin = location.pickup; wrote = true; }
    if ("destination" in target && location.delivery) { target.destination = location.delivery; wrote = true; }
    if ("pickup" in target && location.pickup) { target.pickup = location.pickup; wrote = true; }
    if ("delivery" in target && location.delivery) { target.delivery = location.delivery; wrote = true; }
    if ("pickupLocation" in target && location.pickup) { target.pickupLocation = location.pickup; wrote = true; }
    if ("deliveryLocation" in target && location.delivery) { target.deliveryLocation = location.delivery; wrote = true; }
    return wrote;
  }

  function writeRadius(target, filters) {
    if (!target || typeof target !== "object") return;
    const originRadius = Number(filters.maxDeadhead) || 150;
    const destRadius = Number(filters.destDeadhead) || originRadius;
    for (const key of ["pickupRadiusMiles", "originRadius", "originRadiusMiles", "pickupRadius", "deadheadOrigin", "dhO", "originDeadhead"]) {
      if (key in target) target[key] = originRadius;
    }
    for (const key of ["deliveryRadiusMiles", "destinationRadius", "destinationRadiusMiles", "deliveryRadius", "deadheadDestination", "dhD", "destinationDeadhead"]) {
      if (key in target && filters.destination) target[key] = destRadius;
    }
  }

  function bodyMentions(body, filters, which) {
    const blob = JSON.stringify(body).toLowerCase();
    const city = String(which === "origin" ? filters.originCity : filters.destCity || "").toLowerCase();
    const lat = Number(which === "origin" ? filters.originLat : filters.destLat);
    const latText = Number.isFinite(lat) ? lat.toFixed(2) : "";
    return Boolean((city && blob.includes(city)) || (latText && blob.includes(latText)));
  }

  function rewriteBody(raw, filters) {
    let body;
    try { body = JSON.parse(raw); } catch { return null; }
    if (!body || typeof body !== "object") return null;
    const sample = (body.filters && body.filters.trailerTypes) || body.trailerTypes;
    const trailers = trailerValues(filters, sample);
    if (!filters.equipmentAll && equipmentCodes(filters).length && (!trailers || !trailers.length)) return null;
    if (trailers && trailers.length) {
      if (body.filters && typeof body.filters === "object") body.filters.trailerTypes = trailers;
      else body.trailerTypes = trailers;
    }
    const pickup = filters.origin ? cityLocation(filters, "origin") : null;
    const delivery = filters.destination ? cityLocation(filters, "destination") : null;
    if (filters.origin && !pickup) return null;
    if (filters.destination && !delivery) return null;
    const location = { pickup, delivery };
    writeLocation(body, location);
    if (body.filters && typeof body.filters === "object") writeLocation(body.filters, location);
    if (filters.origin && !("pickupLocations" in body) && !("origin" in body) && !(body.filters && ("pickupLocations" in body.filters || "origin" in body.filters))) {
      body.pickupLocations = [pickup];
    }
    if (filters.destination && !("deliveryLocations" in body) && !("destination" in body) && !(body.filters && ("deliveryLocations" in body.filters || "destination" in body.filters))) {
      body.deliveryLocations = [delivery];
    }
    writeRadius(body, filters);
    if (body.filters && typeof body.filters === "object") writeRadius(body.filters, filters);
    if (filters.origin && !bodyMentions(body, filters, "origin")) return null;
    if (filters.destination && !bodyMentions(body, filters, "destination")) return null;
    return body;
  }

  function onTsReplay(event) {
    if (event.source !== window || !event.data || event.data.source !== "hauldesk-ts-replay" || event.data.hookVersion !== VERSION) return;
    if (event.data.type === "TS_TEMPLATE_STATUS") {
      window.postMessage({
        source: "hauldesk-ts-page",
        type: "TS_TEMPLATE_STATUS",
        requestId: event.data.requestId || "",
        ready: Boolean(lastSearch && lastSearch.body),
      }, window.location.origin);
      return;
    }
    if (event.data.type === "TS_FILL_PLACE") {
      const requestId = event.data.requestId || "";
      const which = event.data.which === "destination" ? "destination" : "origin";
      const finish = (result) => {
        window.postMessage({
          source: "hauldesk-ts-page",
          type: "TS_FILL_PLACE_RESULT",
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
      window.__hauldeskPlace.fill("trucksmarter", which, event.data.value || "").then(finish).catch((error) => {
        finish({ ok: false, reason: error instanceof Error ? error.message : "place selection failed" });
      });
      return;
    }
    if (event.data.type === "TS_SET_TRAILER") {
      const requestId = event.data.requestId || "";
      const finish = (result) => {
        window.postMessage({
          source: "hauldesk-ts-page",
          type: "TS_SET_TRAILER_RESULT",
          requestId,
          ok: Boolean(result && result.ok),
          reason: result && result.reason ? String(result.reason) : "",
          selected: result && result.selected ? String(result.selected) : "",
          seen: Array.isArray(result && result.seen) ? result.seen : [],
        }, window.location.origin);
      };
      if (!window.__hauldeskPlace || typeof window.__hauldeskPlace.trailer !== "function") {
        finish({ ok: false, reason: "no trigger found" });
        return;
      }
      window.__hauldeskPlace.trailer(event.data.labels || []).then(finish).catch((error) => {
        finish({ ok: false, reason: error instanceof Error ? error.message : "menu did not open" });
      });
      return;
    }
    if (event.data.type === "TS_SET_DATE") {
      const requestId = event.data.requestId || "";
      const finish = (result) => {
        window.postMessage({
          source: "hauldesk-ts-page",
          type: "TS_SET_DATE_RESULT",
          requestId,
          ok: Boolean(result && result.ok),
          reason: result && result.reason ? String(result.reason) : "",
          value: result && result.value ? String(result.value) : "",
        }, window.location.origin);
      };
      if (!window.__hauldeskPlace || typeof window.__hauldeskPlace.dateRange !== "function") {
        finish({ ok: false, reason: "no Pickup Date input found" });
        return;
      }
      window.__hauldeskPlace.dateRange(event.data.start || "", event.data.end || "").then(finish).catch((error) => {
        finish({ ok: false, reason: error instanceof Error ? error.message : "Pickup Date did not apply" });
      });
      return;
    }
    if (event.data.type === "TS_SET_CHIPS") {
      const requestId = event.data.requestId || "";
      const finish = (result) => {
        window.postMessage({
          source: "hauldesk-ts-page",
          type: "TS_SET_CHIPS_RESULT",
          requestId,
          ok: Boolean(result && result.ok),
          reason: result && result.reason ? String(result.reason) : "",
        }, window.location.origin);
      };
      if (!window.__hauldeskPlace || typeof window.__hauldeskPlace.chipFilters !== "function") {
        finish({ ok: false, reason: "filter chips not found" });
        return;
      }
      window.__hauldeskPlace.chipFilters(event.data.filters || {}).then(finish).catch((error) => {
        finish({ ok: false, reason: error instanceof Error ? error.message : "filter chips did not apply" });
      });
      return;
    }
    if (event.data.type === "TS_CLOSE_PLACE") {
      const requestId = event.data.requestId || "";
      const finish = (result) => {
        window.postMessage({
          source: "hauldesk-ts-page",
          type: "TS_CLOSE_PLACE_RESULT",
          requestId,
          ok: Boolean(result && result.ok),
          reason: result && result.reason ? String(result.reason) : "",
        }, window.location.origin);
      };
      if (!window.__hauldeskPlace || typeof window.__hauldeskPlace.close !== "function") {
        finish({ ok: false, reason: "location editor stayed open" });
        return;
      }
      window.__hauldeskPlace.close("trucksmarter").then(finish).catch((error) => {
        finish({ ok: false, reason: error instanceof Error ? error.message : "location editor stayed open" });
      });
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
        requestBody: JSON.stringify(body),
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
  }
  window.addEventListener("message", onTsReplay);
  window.__hauldeskTsHookCleanup = () => window.removeEventListener("message", onTsReplay);
})();
