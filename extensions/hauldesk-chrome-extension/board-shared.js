(() => {
  const VERSION = "1.0.16";
  if (globalThis.HaulDeskBoard && globalThis.HaulDeskBoard.version === VERSION) return;

  const UI_WORDS = /\b(load board|my loads|broker directory|carrier team|refresh|search|filter|trailer type|sign in|log in|log out|sign out|pickup tbd|sort recommended|recommended)\b/i;
  const CITY_RE = /^[A-Za-z][A-Za-z .'-]{0,30}$/;
  const RATE_KEYS = [
    "postedRate", "rate", "price", "totalRate", "totalPrice", "allInRate", "linehaul", "linehaulRate",
    "bookNowPrice", "bookItNowPrice", "bookItNowRate", "offerPrice", "pay", "amount", "revenue",
    "estimatedRate", "maxRate", "minRate", "rateAmount", "postedPrice", "carrierRate",
  ];
  const CENT_KEYS = ["rateCents", "priceCents", "amountCents", "totalRateCents", "payCents"];
  const NESTED_RATE = ["pricing", "rateInfo", "quote", "bidding", "fullLoadDetails", "payment", "rateDetails"];
  const RPM_KEYS = ["ratePerMile", "rpm", "loadedRpm", "pricePerMile", "ratePerMi"];
  const MILE_KEYS = ["loadedMiles", "miles", "distance", "tripMiles", "totalMiles", "mileage"];

  function text(value) {
    return String(value ?? "").replace(/\s+/g, " ").trim();
  }

  function wordCount(city) {
    return text(city).split(" ").filter(Boolean).length;
  }

  function validCity(city, state) {
    const name = text(city);
    const st = text(state).toUpperCase();
    if (!CITY_RE.test(name) || wordCount(name) < 1 || wordCount(name) > 4) return false;
    if (!/^[A-Z]{2}$/.test(st)) return false;
    if (UI_WORDS.test(name) || UI_WORDS.test(`${name}, ${st}`)) return false;
    return true;
  }

  function validPlaceLabel(value) {
    const raw = text(value);
    const match = raw.match(/^([A-Za-z][A-Za-z .'-]{0,30}),\s*([A-Z]{2})$/);
    if (!match) return false;
    return validCity(match[1], match[2]);
  }

  function genericBroker(value) {
    return !text(value) || /posting$/i.test(text(value));
  }

  function realPickup(value) {
    const raw = text(value);
    if (!raw || /^(tbd|n\/?a|unknown|pickup tbd)$/i.test(raw)) return false;
    return /\d/.test(raw);
  }

  function hasLoadMetadata(load) {
    if (!load || typeof load !== "object") return false;
    if (Number(load.postedRate) > 0) return true;
    if (Number(load.loadedMiles) > 0) return true;
    if (Number(load.weightLbs) > 0) return true;
    if (realPickup(load.pickupDate)) return true;
    if (text(load.brokerEmail) || text(load.brokerPhone) || text(load.brokerMc)) return true;
    if (!genericBroker(load.broker)) return true;
    const equipment = text(load.equipment);
    if (equipment && !/^(van|v)$/i.test(equipment)) return true;
    return false;
  }

  function validLoad(load) {
    if (!load || typeof load !== "object") return false;
    if (!validCity(load.originCity, load.originState) || !validCity(load.destCity, load.destState)) return false;
    if (UI_WORDS.test(`${load.originCity} ${load.destCity} ${load.broker || ""}`)) return false;
    return hasLoadMetadata(load);
  }

  function parseMoney(value, cents) {
    if (value == null || value === "") return null;
    if (typeof value === "object") {
      const row = value;
      return parseMoney(row.amount ?? row.value ?? row.rate ?? row.price ?? row.total ?? row.usd, cents)
        ?? parseMoney(row.amountCents ?? row.priceCents ?? row.rateCents, true);
    }
    const raw = String(value).trim();
    if (!raw || /call|tbd|n\/?a/i.test(raw)) return null;
    const cleaned = raw.replace(/[^0-9.]/g, "");
    if (!cleaned) return null;
    let n = Number(cleaned);
    if (!Number.isFinite(n) || n <= 0) return null;
    if (cents) n = n / 100;
    return Math.round(n * 100) / 100;
  }

  function rateFromRecord(row, depth) {
    if (!row || typeof row !== "object" || depth > 3) return null;
    for (const key of CENT_KEYS) {
      const hit = parseMoney(row[key], true);
      if (hit) return hit;
    }
    for (const key of RATE_KEYS) {
      if (!(key in row)) continue;
      const hit = parseMoney(row[key], /cents$/i.test(key));
      if (hit) return hit;
    }
    for (const key of Object.keys(row)) {
      if (/cents$/i.test(key)) {
        const hit = parseMoney(row[key], true);
        if (hit) return hit;
      }
    }
    for (const key of NESTED_RATE) {
      if (row[key] && typeof row[key] === "object") {
        const hit = rateFromRecord(row[key], depth + 1);
        if (hit) return hit;
      }
    }
    return null;
  }

  function rpmFromRecord(row) {
    if (!row || typeof row !== "object") return null;
    for (const key of RPM_KEYS) {
      const hit = parseMoney(row[key], false);
      if (hit && hit < 30) return hit;
    }
    for (const key of NESTED_RATE) {
      if (row[key] && typeof row[key] === "object") {
        const hit = rpmFromRecord(row[key]);
        if (hit) return hit;
      }
    }
    return null;
  }

  function milesFromRecord(row) {
    if (!row || typeof row !== "object") return null;
    for (const key of MILE_KEYS) {
      const n = Number(String(row[key] ?? "").replace(/,/g, "").replace(/[^0-9.]/g, ""));
      if (Number.isFinite(n) && n > 0) return n;
    }
    return null;
  }

  function rateFromRow(row) {
    const direct = rateFromRecord(row, 0);
    const rpm = rpmFromRecord(row);
    const miles = milesFromRecord(row);
    if (direct && direct >= 50) return direct;
    if (rpm && miles) return Math.round(rpm * miles);
    return direct;
  }

  function rpmFromText(value) {
    const match = text(value).match(/\$\s*([\d,.]+)\s*\/\s*mi/i) || text(value).match(/([\d.]+)\s*\/\s*mi/i);
    if (!match) return null;
    const n = Number(String(match[1]).replace(/,/g, ""));
    return Number.isFinite(n) && n > 0 && n < 30 ? n : null;
  }

  function milesFromText(value) {
    const labeled = text(value).match(/(?:distance|trip|miles)\s*[:\-]?\s*([\d,]+)\s*(?:mi|miles)?/i);
    const plain = text(value).match(/([\d,]+)\s*(?:mi|miles)\b/i);
    const raw = (labeled && labeled[1]) || (plain && plain[1]) || "";
    const n = Number(String(raw).replace(/,/g, ""));
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  function rateFromText(value) {
    const raw = text(value);
    const labeled = raw.match(/(?:price|rate|total|pay|linehaul)\s*[:\-]?\s*\$\s*([\d,]+(?:\.\d+)?)/i);
    if (labeled) {
      const n = parseMoney(labeled[1], false);
      if (n && n >= 50) return n;
    }
    const amounts = [...raw.matchAll(/\$\s*([\d,]+(?:\.\d+)?)/g)]
      .map((match) => {
        const after = raw.slice(match.index + match[0].length, match.index + match[0].length + 4);
        const n = parseMoney(match[1], false);
        return { n, rpm: /^\s*\/\s*mi/i.test(after) };
      })
      .filter((item) => item.n && !item.rpm && item.n >= 50);
    if (amounts.length) return amounts.sort((a, b) => b.n - a.n)[0].n;
    const rpm = rpmFromText(raw);
    const miles = milesFromText(raw);
    if (rpm && miles) return Math.round(rpm * miles);
    return null;
  }

  function normCity(city) {
    return text(city)
      .toUpperCase()
      .replace(/[.'’]/g, "")
      .replace(/\bSAINT\b/g, "ST")
      .replace(/\bMOUNT\b/g, "MT")
      .replace(/\s+/g, " ")
      .trim();
  }

  function geocode(city, state) {
    const cities = globalThis.HaulDeskCities || {};
    const key = `${normCity(city)}|${text(state).toUpperCase()}`;
    const hit = cities[key];
    return hit ? { lat: hit[0], lon: hit[1] } : null;
  }

  function haversineMi(a, b) {
    const toRad = (n) => (n * Math.PI) / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLon = toRad(b.lon - a.lon);
    const lat1 = toRad(a.lat);
    const lat2 = toRad(b.lat);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function pointFor(load, which) {
    const lat = Number(which === "origin" ? load.originLat : load.destLat);
    const lon = Number(which === "origin" ? load.originLon : load.destLon);
    if (Number.isFinite(lat) && Number.isFinite(lon) && lat !== 0 && lon !== 0) return { lat, lon };
    return which === "origin" ? geocode(load.originCity, load.originState) : geocode(load.destCity, load.destState);
  }

  function laneLimit(filters, which) {
    const base = which === "origin"
      ? Number(filters.maxDeadhead) || 150
      : Number(filters.destDeadhead) || Number(filters.maxDeadhead) || 150;
    return base + 50;
  }

  function loadInLane(load, filters) {
    if (filters && filters.origin) {
      const origin = { lat: Number(filters.originLat), lon: Number(filters.originLon) };
      const point = pointFor(load, "origin");
      if (!Number.isFinite(origin.lat) || !Number.isFinite(origin.lon)) return false;
      if (!point) {
        if (String(load.originState || "").toUpperCase() !== String(filters.originState || "").toUpperCase()) return false;
      } else if (haversineMi(origin, point) > laneLimit(filters, "origin")) return false;
    }
    if (filters && filters.destination) {
      const dest = { lat: Number(filters.destLat), lon: Number(filters.destLon) };
      const point = pointFor(load, "dest");
      if (!Number.isFinite(dest.lat) || !Number.isFinite(dest.lon)) return false;
      if (!point) {
        if (String(load.destState || "").toUpperCase() !== String(filters.destState || "").toUpperCase()) return false;
      } else if (haversineMi(dest, point) > laneLimit(filters, "destination")) return false;
    }
    return true;
  }

  function equipmentWanted(filters) {
    if (!filters || filters.equipmentAll) return [];
    return String(filters.equipment || "").split(/[,\s|+]+/).map((part) => part.trim().toUpperCase()).filter(Boolean);
  }

  function equipmentMatches(load, filters) {
    const wanted = equipmentWanted(filters);
    if (!wanted.length) return true;
    const label = text(load && load.equipment).toLowerCase();
    if (!label) return true;
    const names = {
      V: ["van", "v"],
      R: ["reefer", "refrigerat", "r"],
      F: ["flatbed", "flat bed", "f"],
      SB: ["box"],
      SD: ["step"],
      D: ["step", "deck"],
    };
    return wanted.some((code) => (names[code] || [code.toLowerCase()]).some((name) => label === name || label.includes(name)));
  }

  function acceptLoads(loads, filters) {
    const valid = (Array.isArray(loads) ? loads : []).filter(validLoad).filter((load) => equipmentMatches(load, filters || {}));
    const kept = valid.filter((load) => loadInLane(load, filters || {}));
    return { valid, kept, rejectedOutsideLane: valid.length > 0 && kept.length === 0 && Boolean(filters && (filters.origin || filters.destination)) };
  }

  function inChrome(el) {
    if (!el || !el.closest) return true;
    if (el.closest("header, nav, form, [role=banner], [role=navigation], [role=search]")) return true;
    if (el.matches && el.matches("header, nav, form, input, select, textarea")) return true;
    if (el.querySelector && el.querySelector("header, nav, input, select, textarea, form")) return true;
    const label = text(el.innerText || el.textContent || "");
    if (/\b(trailer type|sort:\s*recommended|broker directory|my loads|load board|carrier team|enter address|edit search)\b/i.test(label)) return true;
    return false;
  }

  function resultRowText(value) {
    const label = text(value);
    if (label.length < 18 || label.length > 1800) return false;
    if (inChromeText(label)) return false;
    const cities = label.match(/[A-Za-z][A-Za-z .'-]{1,30},\s*[A-Z]{2}/g) || [];
    if (cities.length < 2) return false;
    return /\b(price|rate per mile|distance|broker|equipment|deadhead|\bdh\b|age|\$\s*[\d,]+|book it now|make offer|\bmi\b|miles)\b/i.test(label);
  }

  function inChromeText(label) {
    return /\b(trailer type|sort:\s*recommended|broker directory|my loads|load board|carrier team|enter address|edit search|sign in|log out)\b/i.test(label);
  }

  function fail(board, reason) {
    const error = `${board} error: ${reason} — no loads pulled from ${board}`;
    return { loads: [], error, note: error };
  }

  function coordsReady(filters, which) {
    const lat = Number(which === "origin" ? filters.originLat : filters.destLat);
    const lon = Number(which === "origin" ? filters.originLon : filters.destLon);
    return Number.isFinite(lat) && Number.isFinite(lon) && lat !== 0 && lon !== 0;
  }

  function claim(slot) {
    const versionKey = `${slot}Version`;
    const liveKey = `${slot}Live`;
    let previousAlive = false;
    try {
      previousAlive = typeof globalThis[liveKey] === "function" && globalThis[liveKey]() === true;
    } catch {
      previousAlive = false;
    }
    if (globalThis[versionKey] === VERSION && previousAlive) return false;
    globalThis[versionKey] = VERSION;
    globalThis.__hauldeskExtVersion = VERSION;
    globalThis[liveKey] = () => {
      try { return Boolean(chrome.runtime && chrome.runtime.id); } catch { return false; }
    };
    return true;
  }

  function installListener(handler) {
    if (typeof globalThis.__haulDeskBoardCleanup === "function") {
      try { globalThis.__haulDeskBoardCleanup(); } catch { /* previous listener already gone */ }
    }
    const token = `board-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const state = { tail: Promise.resolve(), results: new Map() };
    function listener(message, sender, sendResponse) {
      if (!message || !message.type) return;
      const requestId = message.payload && message.payload.requestId ? String(message.payload.requestId) : "";
      const retry = message.payload && message.payload.focusedRetry ? "retry" : "first";
      const key = `${message.type}|${requestId}|${retry}`;
      const scoutLike = message.type === "HAULDESK_SCOUT_REQUEST" || message.type === "SYNC_VISIBLE_LOADS";
      if (!scoutLike) {
        try {
          const result = handler(message, sender);
          if (result && typeof result.then === "function") {
            result.then(sendResponse).catch((error) => sendResponse({ loads: [], error: error instanceof Error ? error.message : "board request failed" }));
            return true;
          }
          if (result !== undefined) sendResponse(result);
        } catch (error) {
          sendResponse({ loads: [], error: error instanceof Error ? error.message : "board request failed" });
        }
        return;
      }
      const previous = state.tail;
      let release = () => {};
      const gate = new Promise((resolve) => { release = resolve; });
      state.tail = previous.then(() => gate, () => gate);
      previous.then(async () => {
        try {
          if (requestId && state.results.has(key)) return state.results.get(key);
          const result = await handler(message, sender);
          if (requestId) state.results.set(key, result);
          return result;
        } finally {
          release();
        }
      }).then(sendResponse).catch((error) => sendResponse({ loads: [], error: error instanceof Error ? error.message : "scout failed" }));
      return true;
    }
    chrome.runtime.onMessage.addListener(listener);
    globalThis.__haulDeskBoardToken = token;
    globalThis.__haulDeskBoardCleanup = () => {
      try { chrome.runtime.onMessage.removeListener(listener); } catch { /* extension context may already be gone */ }
      if (globalThis.__haulDeskBoardToken === token) {
        globalThis.__haulDeskBoardCleanup = null;
        globalThis.__haulDeskBoardToken = "";
      }
    };
    return token;
  }

  function fieldShown(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function fieldLeftClick(el) {
    if (!el) return false;
    const down = { bubbles: true, cancelable: true, view: window, button: 0, buttons: 1 };
    const up = { bubbles: true, cancelable: true, view: window, button: 0, buttons: 0 };
    el.dispatchEvent(new PointerEvent("pointerdown", down));
    el.dispatchEvent(new MouseEvent("mousedown", down));
    el.dispatchEvent(new PointerEvent("pointerup", up));
    el.dispatchEvent(new MouseEvent("mouseup", up));
    el.dispatchEvent(new MouseEvent("click", up));
    return true;
  }

  function setNativeFieldValue(input, value) {
    if (!input) return;
    const proto = input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : input instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(input, value);
    else input.value = value;
  }

  function clearInputValue(input) {
    if (!input) return false;
    input.focus();
    if (typeof input.select === "function") input.select();
    setNativeFieldValue(input, "");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: "", inputType: "deleteContentBackward" }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return String(input.value || "") === "";
  }

  function chipHost(el) {
    return el && el.closest("[class*='chip'], [class*='Chip'], [class*='tag'], [class*='Tag'], [class*='pill'], [class*='Pill'], .MuiChip-root");
  }

  function chipRemoveControl(chip) {
    if (!chip) return null;
    const nodes = [...chip.querySelectorAll("button, [role=button], [aria-label], svg")];
    for (const node of nodes) {
      const clickable = node.closest("button, [role=button]") || node;
      if (!fieldShown(clickable)) continue;
      const label = `${clickable.getAttribute("aria-label") || ""} ${clickable.getAttribute("title") || ""} ${(clickable.innerText || clickable.textContent || "")}`.replace(/\s+/g, " ").trim();
      if (/clear|remove|delete|close|×/i.test(label) || /^[×x]$/i.test(label) || clickable.tagName === "SVG" || /deleteIcon|removeTag/i.test(String(clickable.className || ""))) {
        return clickable;
      }
    }
    return null;
  }

  function chipClearControls(root) {
    if (!root) return [];
    const found = [];
    const chips = [...root.querySelectorAll(".chip, [class*='chip'], [class*='Chip'], [class*='tag'], [class*='Tag'], [class*='pill'], [class*='Pill'], .MuiChip-root")];
    for (const chip of chips) {
      if (!fieldShown(chip)) continue;
      const control = chipRemoveControl(chip);
      if (control && !found.includes(control)) found.push(control);
    }
    const nodes = [...root.querySelectorAll("button, [role=button], [aria-label]")];
    for (const node of nodes) {
      const clickable = node.closest("button, [role=button]") || node;
      if (!fieldShown(clickable) || found.includes(clickable)) continue;
      const chip = chipHost(clickable);
      if (chip && clickable === chip) continue;
      const label = `${clickable.getAttribute("aria-label") || ""} ${clickable.getAttribute("title") || ""} ${(clickable.innerText || clickable.textContent || "")}`.replace(/\s+/g, " ").trim();
      const clearish = /clear|remove|delete|×/i.test(label) || /removeTagButton|clearIndicator/i.test(String(clickable.className || ""));
      if (clearish) found.push(clickable);
    }
    return found;
  }

  async function clearFieldChips(root, pause) {
    const wait = typeof pause === "function" ? pause : async () => {};
    for (let step = 0; step < 8; step += 1) {
      const controls = chipClearControls(root);
      if (!controls.length) return true;
      fieldLeftClick(controls[0]);
      await wait(120);
    }
    return chipClearControls(root).length === 0;
  }

  function inputHasStrayText(input, selectedPresent) {
    const value = String(input && input.value || "").replace(/\s+/g, " ").trim();
    if (!value) return false;
    return Boolean(selectedPresent);
  }

  globalThis.HaulDeskBoard = {
    version: VERSION,
    fieldLeftClick,
    setNativeFieldValue,
    clearInputValue,
    chipClearControls,
    clearFieldChips,
    inputHasStrayText,
    validCity,
    validPlaceLabel,
    validLoad,
    hasLoadMetadata,
    parseMoney,
    rateFromRow,
    rpmFromRecord,
    rateFromText,
    rpmFromText,
    milesFromText,
    acceptLoads,
    loadInLane,
    inChrome,
    resultRowText,
    fail,
    coordsReady,
    claim,
    installListener,
    geocode,
  };
})();
