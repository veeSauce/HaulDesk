(() => {
  const shared = globalThis.HaulDeskBoard;
  if (!shared || !shared.claim("hauldeskTtBoard")) {
    return;
  }
  document.documentElement.dataset.hauldeskTtBoard = shared.version;
  const SOURCE = "Trucker Tools";
  const LOADS_URL = "https://bookaload.truckertools.com/loads";
  let lastBodies = [];

  let cachedLoads = [];
  let lastStatusKey = "";

  let lastSearchRequest = null;
  let lastCapture = { capturedVia: "none", rawCount: 0, urls: [], rowCount: 0, note: "" };
  let activeRequestId = "";
  let scoutArmed = false;

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== "hauldesk-tt-page") return;
    if (event.data.type === "TT_SEARCH_REQUEST" && typeof event.data.body === "string") {
      try { lastSearchRequest = JSON.parse(event.data.body); } catch { lastSearchRequest = null; }
      return;
    }
    if ((event.data.type !== "TT_SEARCH_BODY" && event.data.type !== "TT_API_BODY") || typeof event.data.body !== "string") return;
    lastBodies.push({ url: String(event.data.url || ""), body: event.data.body });
    if (lastBodies.length > 12) lastBodies.shift();
    const parsed = loadsFromBodies([event.data.body]);
    if (parsed.length) {
      cachedLoads = parsed;
    }
  });

  function sleep(ms) {
    const wait = Math.max(0, Number(ms) || 0);
    if (document.visibilityState === "visible" || wait >= 1000) {
      return new Promise((resolve) => setTimeout(resolve, wait));
    }
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      const started = performance.now();
      channel.port1.onmessage = () => {
        if (performance.now() - started >= wait) {
          channel.port1.close();
          resolve();
          return;
        }
        channel.port2.postMessage(0);
      };
      channel.port2.postMessage(0);
    });
  }

  function visible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function controlLabel(el) {
    return [el.innerText, el.textContent, el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("data-component")]
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function controls() {
    return [...document.querySelectorAll("a, button, [role=button], [role=menuitem], [role=link]")];
  }

  function storageHasKey(store, name) {
    try {
      for (let index = 0; index < store.length; index += 1) {
        if (store.key(index) === name) return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  function authKeyPresent() {
    return storageHasKey(localStorage, "token")
      || storageHasKey(localStorage, "selected_account")
      || storageHasKey(sessionStorage, "token");
  }

  function loginRoute() {
    return /auth\.truckertools\.com/i.test(location.href) || /\/(login|signin|signup)(?:\/|$|\?)/i.test(location.pathname);
  }

  function passwordVisible() {
    return [...document.querySelectorAll("input[type=password]")].some(visible);
  }

  function loginControlVisible() {
    return controls().some((el) => visible(el) && /^(log\s*in|sign\s*in|login)$/i.test(controlLabel(el)));
  }

  function loginPromptPresent() {
    const text = (document.body && document.body.textContent) || "";
    if (/please\s+log\s*in\s+to access broker/i.test(text)) return true;
    return controls().some((el) => visible(el) && /^(log\s*in|sign\s*in|login)$/i.test((el.textContent || "").replace(/\s+/g, " ").trim()));
  }

  function loadsBoardVisible() {
    if (loginRoute() || passwordVisible()) return false;
    if (!/\/loads/i.test(location.pathname)) return false;
    const text = ((document.body && document.body.innerText) || "").replace(/\s+/g, " ");
    const hasSearch = [...document.querySelectorAll("button")].some((el) => visible(el) && /^\s*search\s*$/i.test(el.innerText || el.textContent || ""));
    return hasSearch && /\borigin\b/i.test(text) && /\bdestination\b/i.test(text);
  }

  function carrierSessionPresent() {
    try {
      const raw = sessionStorage.getItem("persist:root");
      if (!raw) return false;
      const root = JSON.parse(raw);
      const profile = typeof root.Profile === "string" ? JSON.parse(root.Profile) : root.Profile;
      const data = profile && profile.profileData;
      if (!data || typeof data !== "object") return false;
      return Boolean(data.id || data.email || data.mcNumber || data.dotNumber || data.companyName || data.carrierId);
    } catch {
      return false;
    }
  }

  function signedIn() {
    if (loginRoute() || passwordVisible() || loginPromptPresent()) return false;
    if (authKeyPresent() || carrierSessionPresent()) return true;
    if (controls().some((el) => visible(el) && /log\s*out|sign\s*out/i.test(controlLabel(el)))) return true;
    if (loginControlVisible()) return false;
    return false;
  }

  function loginBlocked() {
    if (signedIn()) return false;
    return loginRoute() || passwordVisible() || loginControlVisible() || loginPromptPresent() || loadsBoardVisible();
  }

  function status() {
    const live = signedIn();
    return {
      board: "truckertools",
      open: true,
      signedIn: live,
      live,
      url: location.href,
      note: live
        ? "Trucker Tools is signed in on this tab and standing by. Loads are read only when you scout or sync."
        : loginBlocked()
          ? "Trucker Tools is open, but a login form is blocking this tab. Sign in, then scout again."
          : "Trucker Tools is open, but this tab is not signed in.",
    };
  }

  function publishStatus() {
    const next = status();
    const key = `${next.live ? 1 : 0}|${next.url}|${next.note}`;
    if (key === lastStatusKey) return;
    lastStatusKey = key;
    try {
      chrome.runtime.sendMessage({ type: "BOARD_STATUS_CHANGED", payload: next }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // background may be restarting
    }
  }

  function watchSession() {
    let timer = 0;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(publishStatus, 250);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    window.addEventListener("popstate", schedule);
    window.addEventListener("hashchange", schedule);
    window.addEventListener("login", schedule);
    window.addEventListener("logout", schedule);
    document.addEventListener("visibilitychange", schedule);
    const wrap = (method) => {
      const original = history[method];
      history[method] = function (...args) {
        const result = original.apply(this, args);
        schedule();
        return result;
      };
    };
    wrap("pushState");
    wrap("replaceState");
    window.setInterval(schedule, 2000);
    schedule();
  }

  function titleCase(value) {
    return String(value || "").toLowerCase().replace(/\b[a-z]/g, (ch) => ch.toUpperCase()).trim();
  }

  function money(value) {
    return shared.parseMoney(value, false);
  }

  function num(value) {
    if (value == null || value === "") return null;
    const n = Number(String(value).replace(/,/g, "").replace(/[^0-9.]/g, ""));
    return Number.isFinite(n) ? n : null;
  }

  function asRecord(value) {
    return value && typeof value === "object" ? value : {};
  }

  function textField(row, keys) {
    for (const key of keys) {
      const value = row[key];
      if (typeof value === "string" && value.trim()) return value.trim();
      if (typeof value === "number") return String(value);
    }
    return "";
  }

  function extractEmail(...values) {
    for (const value of values) {
      const match = String(value || "").match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
      if (match) return match[0];
    }
    return "";
  }

  const STATE_CODES = {
    alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO",
    connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID",
    illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA",
    maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS",
    missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ",
    "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH",
    oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC",
    "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA",
    washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY", "district of columbia": "DC",
  };

  function stateCode(value) {
    const raw = String(value || "").trim();
    if (/^[A-Za-z]{2}$/.test(raw)) return raw.toUpperCase();
    return STATE_CODES[raw.toLowerCase().replace(/[^a-z]+/g, " ").trim()] || "";
  }

  function placeFrom(value) {
    const row = asRecord(value);
    const city = titleCase(textField(row, ["city", "originCity", "destinationCity", "destCity", "name"]));
    const state = stateCode(textField(row, ["state", "stateCode", "originState", "destinationState", "destState", "province"]));
    return { city, state, when: textField(row, ["scheduledAt", "scheduledAtLatest", "pickupDate", "date", "when"]) };
  }

  function stopPlace(stop) {
    return placeFrom(stop);
  }

  function looksLikeLoad(raw) {
    const row = asRecord(raw);
    if (!row || Array.isArray(raw)) return false;
    const stops = Array.isArray(row.stops) ? row.stops : [];
    const origin = placeFrom(row.origin || row.pickup || row.originLocation || stops[0] || row);
    const dest = placeFrom(row.destination || row.dropoff || row.dest || row.delivery || stops[stops.length - 1] || {});
    const flatOrigin = titleCase(textField(row, ["originCity", "pickupCity", "origCity"]));
    const flatDest = titleCase(textField(row, ["destinationCity", "destCity", "dropCity"]));
    return Boolean((origin.city || flatOrigin) && (dest.city || flatDest));
  }

  function collectLoadRows(value, out, depth) {
    if (depth > 6 || value == null) return;
    if (Array.isArray(value)) {
      const loadLike = value.filter(looksLikeLoad);
      if (loadLike.length) {
        for (const row of loadLike) out.push(row);
        return;
      }
      for (const item of value.slice(0, 40)) collectLoadRows(item, out, depth + 1);
      return;
    }
    if (typeof value !== "object") return;
    const row = value;
    for (const key of ["data", "loads", "results", "items", "content", "records", "rows", "payload", "body"]) {
      if (key in row) collectLoadRows(row[key], out, depth + 1);
    }
  }

  function normalizeSearchLoad(raw) {
    const row = asRecord(raw);
    const stops = Array.isArray(row.stops) ? row.stops : [];
    const originStop = stopPlace(stops[0]);
    const destStop = stopPlace(stops[stops.length - 1]);
    const originNested = placeFrom(row.origin || row.pickup || row.originLocation);
    const destNested = placeFrom(row.destination || row.dropoff || row.dest || row.delivery);
    const origin = {
      city: originStop.city || originNested.city || titleCase(textField(row, ["originCity", "pickupCity", "origCity"])),
      state: originStop.state || originNested.state || stateCode(textField(row, ["originState", "pickupState", "origState"])),
      when: originStop.when || originNested.when,
    };
    const dest = {
      city: destStop.city || destNested.city || titleCase(textField(row, ["destinationCity", "destCity", "dropCity"])),
      state: destStop.state || destNested.state || stateCode(textField(row, ["destinationState", "destState", "dropState"])),
      when: destStop.when || destNested.when,
    };
    if (!origin.city || !dest.city || !origin.state || !dest.state) return null;
    const broker = asRecord(row.broker);
    const id = textField(row, ["loadId", "id", "loadNumber"]) || `${origin.city}-${dest.city}`;
    const pickup = (origin.when || textField(row, ["pickupTimeUTC"])).slice(0, 10);
    const rate = shared.rateFromRow(row);
    const weight = num(row.weight) ?? num(row.weightLbs) ?? num(asRecord(row.fullLoadDetails).weight);
    const miles = num(row.miles) ?? num(row.loadedMiles) ?? num(asRecord(row.fullLoadDetails).miles);
    const length = num(row.length) ?? num(row.lengthFt);
    const rpm = shared.rpmFromRecord(row) ?? (rate && miles ? Math.round((rate / miles) * 100) / 100 : null);
    return {
      id: `tt-${id}`,
      source: SOURCE,
      sourceId: id,
      sourceUrl: `${LOADS_URL}?loadId=${encodeURIComponent(id)}`,
      sourceKind: "live",
      originCity: origin.city,
      originState: origin.state,
      destCity: dest.city,
      destState: dest.state,
      equipment: textField(row, ["truckType", "equipment", "equipmentType"]) || "Van",
      loadSize: textField(row, ["loadSize", "fullPartial"]),
      weightLbs: weight,
      lengthFt: length,
      lengthLabel: length ? `${length} ft` : "",
      commodity: textField(row, ["commodity", "comments"]),
      pickupDate: pickup,
      loadedMiles: miles,
      loadedMilesBasis: miles ? "posted by Trucker Tools" : "",
      postedRate: rate,
      rateNote: rate ? "Posted" : "No rate posted",
      loadedRpm: rpm,
      broker: textField(broker, ["name"]) || textField(row, ["brokerName"]) || "Trucker Tools posting",
      brokerEmail: extractEmail(broker.email, row.brokerEmail, row.email),
      brokerPhone: textField(broker, ["phone", "phoneNumber"]) || textField(row, ["brokerPhone", "phone"]),
      brokerMc: textField(broker, ["mc", "mcNumber"]) || textField(row, ["brokerMc", "mcNumber"]),
      brokerDot: textField(broker, ["dot", "usdot", "dotNumber"]) || textField(row, ["brokerDot", "usdot"]),
      contact: textField(broker, ["contact", "contactName"]) || textField(row, ["contact"]),
    };
  }

  function loadsFromBodies(bodies) {
    const loads = [];
    const seen = new Set();
    for (const entry of bodies) {
      const body = typeof entry === "string" ? entry : entry && entry.body;
      let payload = null;
      try { payload = JSON.parse(body); } catch { continue; }
      const rows = [];
      collectLoadRows(payload, rows, 0);
      for (const row of rows) {
        const load = normalizeSearchLoad(row);
        if (!load || !shared.validLoad(load) || seen.has(load.id)) continue;
        seen.add(load.id);
        loads.push(load);
      }
    }
    return loads.slice(0, 80);
  }

  function placeParts(value) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    const code = text.match(/^(.+?),\s*([A-Za-z]{2})\b/);
    if (code) return { city: titleCase(code[1]), state: code[2].toUpperCase() };
    const named = text.match(/^(.+?),\s*([A-Za-z][A-Za-z ]+)$/);
    if (!named) return { city: "", state: "" };
    return { city: titleCase(named[1]), state: stateCode(named[2]) };
  }

  function spinnerVisible() {
    return [...document.querySelectorAll("[role=progressbar], .MuiCircularProgress-root, .MuiSkeleton-root")].some(visible)
      || /\bloading loads\b|\bsearching loads\b/i.test((document.body && document.body.innerText) || "");
  }

  function loadsFromDom() {
    const loads = [];
    const seen = new Set();
    const pattern = /([A-Za-z .'-]+),\s*([A-Za-z]{2}|[A-Za-z][A-Za-z ]{2,20})[\s\S]{0,420}?([A-Za-z .'-]+),\s*([A-Za-z]{2}|[A-Za-z][A-Za-z ]{2,20})/;
    const cards = [...document.querySelectorAll("table tbody tr, article, li, [data-load-id], div")]
      .filter(visible)
      .filter((card) => !shared.inChrome(card))
      .map((card) => ({ card, text: (card.innerText || "").replace(/\s+/g, " ").trim() }))
      .filter((item) => shared.resultRowText(item.text) && pattern.test(item.text) && /book it now|book now|make offer|quote|reloads|\bstops?\b|broker|@|\(\d{3}\)|\d{3}[-.\s]\d{3}[-.\s]\d{4}/i.test(item.text))
      .sort((a, b) => a.text.length - b.text.length);
    for (const { card, text } of cards) {
      const match = text.match(pattern);
      if (!match) continue;
      if (!/,\s*[A-Z]{2}\b/.test(text)) continue;
      const origin = placeParts(`${match[1]}, ${match[2]}`);
      const dest = placeParts(`${match[3]}, ${match[4]}`);
      if (!shared.validCity(origin.city, origin.state) || !shared.validCity(dest.city, dest.state)) continue;
      const postedFromText = shared.rateFromText(text);
      const milesFromText = shared.milesFromText(text);
      const rpmFromText = shared.rpmFromText(text);
      const rateMatch = postedFromText ? [null, String(postedFromText)] : null;
      const milesMatch = milesFromText ? [null, String(milesFromText)] : text.match(/([\d,]+)\s*(?:mi|miles)\b/i);
      const weightMatch = text.match(/([\d,]+)\s*lbs/i);
      const lengthMatch = text.match(/([\d.]+)\s*ft\b/i);
      const rpmMatch = text.match(/\$?\s*([\d.]+)\s*\/\s*mi/i);
      const mcMatch = text.match(/\bMC[#\s-]*(\d{4,8})\b/i);
      const phoneMatch = text.match(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/);
      const dateMatch = text.match(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:,\s*\d{4})?|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/i);
      const equipmentMatch = text.match(/\b(Van(?: Insulated| Hazmat)?|Flatbed|Reefer|Straight Box Truck|Conestoga|Container|Step Deck|Removable GooseNeck|Hopper Bottom|Power Only|Tanker(?: Aluminum)?)\b/i);
      const href = (card.querySelector("a[href]") && card.querySelector("a[href]").href) || location.href;
      const id = `${origin.city}-${origin.state}-${dest.city}-${dest.state}-${rateMatch ? rateMatch[1] : "na"}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const postedRate = postedFromText;
      const miles = milesMatch ? num(milesMatch[1]) : null;
      const candidate = {
        originCity: origin.city,
        originState: origin.state,
        destCity: dest.city,
        destState: dest.state,
        postedRate,
        loadedMiles: miles,
        weightLbs: weightMatch ? num(weightMatch[1]) : null,
        pickupDate: dateMatch ? dateMatch[0] : "",
        broker: "Trucker Tools posting",
        brokerPhone: phoneMatch ? phoneMatch[0] : "",
        brokerMc: mcMatch ? mcMatch[1] : "",
        equipment: equipmentMatch ? equipmentMatch[1] : "Van",
      };
      if (!shared.validLoad(candidate)) continue;
      loads.push({
        id: `tt-${id}`,
        source: SOURCE,
        sourceId: id,
        sourceUrl: href.startsWith("https://bookaload.truckertools.com/") ? href : LOADS_URL,
        sourceKind: "live",
        originCity: origin.city,
        originState: origin.state,
        destCity: dest.city,
        destState: dest.state,
        equipment: equipmentMatch ? equipmentMatch[1] : "Van",
        loadSize: /partial/i.test(text) ? "Partial" : /full/i.test(text) ? "Full" : "",
        weightLbs: weightMatch ? num(weightMatch[1]) : null,
        lengthFt: lengthMatch ? num(lengthMatch[1]) : null,
        lengthLabel: lengthMatch ? `${lengthMatch[1]} ft` : "",
        commodity: "",
        pickupDate: dateMatch ? dateMatch[0] : "",
        loadedMiles: miles,
        loadedMilesBasis: miles ? "posted by Trucker Tools" : "",
        postedRate,
        rateNote: postedRate ? "Posted" : "No rate posted",
        loadedRpm: rpmFromText ?? (rpmMatch ? num(rpmMatch[1]) : postedRate && miles ? Math.round((postedRate / miles) * 100) / 100 : null),
        broker: "Trucker Tools posting",
        brokerEmail: extractEmail(text),
        brokerPhone: phoneMatch ? phoneMatch[0] : "",
        brokerMc: mcMatch ? mcMatch[1] : "",
      });
    }
    return loads.slice(0, 80);
  }

  const TT_EQUIPMENT = {
    V: "Van",
    F: "Flatbed",
    R: "Reefer",
    S: "Van Insulated",
    SB: "Straight Box Truck",
    N: "Conestoga",
    C: "Container",
    D: "Step Deck",
    K: "Removable Gooseneck",
    B: "Hopper Bottom",
    Z: "Van Hazmat",
    O: "Power Only",
    T: "Tanker Aluminum",
  };

  function setNativeValue(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(input, value);
    else input.value = value;
  }

  function setInput(input, value) {
    if (!input) return false;
    input.focus();
    if (String(input.value || "") !== String(value)) {
      shared.clearInputValue(input);
      if (input.value) return false;
    }
    setNativeValue(input, value);
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: String(value), inputType: "insertText" }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return String(input.value || "") === String(value);
  }

  function pressKey(input, key) {
    input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    input.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
  }

  function laneRoot(which) {
    const label = which === "origin" ? /^origin\s*:/i : /^destination\s*:/i;
    const boxes = [...document.querySelectorAll(".MuiBox-root")].filter((el) => {
      if (!visible(el)) return false;
      const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
      return label.test(text) && text.length <= 220 && el.querySelector(".MuiSelect-select");
    });
    boxes.sort((a, b) => ((a.innerText || "").length - (b.innerText || "").length));
    return boxes[0] || null;
  }

  function visibleFieldSummary() {
    const bits = [];
    for (const el of document.querySelectorAll(".MuiSelect-select, input, [role=combobox]")) {
      if (!visible(el)) continue;
      const box = el.closest(".MuiBox-root");
      const heading = box ? (((box.innerText || "").replace(/\s+/g, " ").trim().match(/^(Origin|Destination)\s*:/i) || [""])[0] || "").replace(/:$/, "") : "";
      const label = el.tagName === "INPUT"
        ? (el.getAttribute("placeholder") || el.getAttribute("aria-label") || el.value || ((el.parentElement && el.parentElement.innerText) || "input"))
        : ((el.innerText || el.textContent || "").replace(/\s+/g, " ").trim() || "field");
      const item = [heading, String(label).replace(/\s+/g, " ").trim()].filter(Boolean).join(": ").slice(0, 70);
      if (item && !bits.includes(item)) bits.push(item);
      if (bits.length >= 8) break;
    }
    return bits.join("; ") || "none";
  }

  function missingPlaceReason(which) {
    return `no ${which === "origin" ? "Origin" : "Destination"} input found (visible fields: ${visibleFieldSummary()})`;
  }

  async function setPlaceMode(which) {
    const root = laneRoot(which);
    const select = (root && root.querySelector(".MuiSelect-select"))
      || [...document.querySelectorAll(".MuiSelect-select")][which === "origin" ? 0 : 1];
    if (!select) return Boolean(placeInput(which));
    if (/^\s*address\s*$/i.test(select.innerText || select.textContent || "") && placeInput(which)) return true;
    select.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
    const deadline = Date.now() + 2500;
    let option = null;
    while (Date.now() < deadline) {
      option = [...document.querySelectorAll("[role=option], .MuiMenuItem-root")].find((el) => {
        if (!visible(el)) return false;
        const rect = el.getBoundingClientRect();
        return rect.height > 2 && /^\s*address\s*$/i.test(el.innerText || el.textContent || "");
      });
      if (option) break;
      await sleep(150);
    }
    if (option) {
      option.click();
      await sleep(300);
    }
    const inputDeadline = Date.now() + 2000;
    while (Date.now() < inputDeadline) {
      if (placeInput(which)) return true;
      await sleep(150);
    }
    return Boolean(placeInput(which));
  }

  function placeInput(which) {
    const root = laneRoot(which);
    if (root) {
      return [...root.querySelectorAll('input[role="combobox"]')].find((el) => {
        if (!visible(el) || el.disabled) return false;
        if (el.closest(".MuiSelect-root") || /MuiSelect/.test(el.className || "")) return false;
        const label = `${el.placeholder || ""} ${el.getAttribute("aria-label") || ""} ${(el.parentElement && el.parentElement.innerText) || ""}`;
        if (/equipment|select states|select zones/i.test(label)) return false;
        return /enter address|city,\s*state|pickup location|delivery location/i.test(label) || Boolean(el.closest(".MuiAutocomplete-root"));
      }) || null;
    }
    const inputs = [...document.querySelectorAll("input")].filter((el) => {
      if (!visible(el) || el.disabled) return false;
      const label = `${el.placeholder || ""} ${el.getAttribute("aria-label") || ""} ${(el.parentElement && el.parentElement.innerText) || ""} ${(el.closest("div") && el.closest("div").innerText) || ""}`;
      if (/equipment/i.test(label)) return false;
      if (el.closest(".MuiSelect-root") || /MuiSelect/.test(el.className || "")) return false;
      if (el.getAttribute("role") !== "combobox") return false;
      return /enter address|city,\s*state|pickup location|delivery location|destination|drop-?off/i.test(label);
    });
    return which === "origin" ? inputs[0] || null : inputs[1] || null;
  }

  function placeStuck(which, city, state) {
    const input = placeInput(which);
    const root = input && (input.closest(".MuiAutocomplete-root") || input.parentElement);
    const value = `${input && input.value ? input.value : ""} ${root ? root.innerText || "" : ""}`.toLowerCase();
    const stateName = { IL: "illinois", GA: "georgia", TX: "texas", CA: "california", FL: "florida", NY: "new york", OH: "ohio", PA: "pennsylvania", NC: "north carolina", TN: "tennessee", MO: "missouri", IN: "indiana", WI: "wisconsin", MI: "michigan" }[String(state || "").toUpperCase()] || "";
    return Boolean(value && value.includes(city) && (!state || value.includes(state) || (stateName && value.includes(stateName))));
  }

  function askPlace(which, value) {
    const requestId = `tt-place-${which}-${Date.now()}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        window.removeEventListener("message", onMessage);
        resolve(null);
      }, 12000);
      function onMessage(event) {
        if (event.source !== window || !event.data || event.data.source !== "hauldesk-tt-page") return;
        if (event.data.type !== "TT_FILL_PLACE_RESULT" || event.data.requestId !== requestId) return;
        window.clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        resolve(event.data);
      }
      window.addEventListener("message", onMessage);
      window.postMessage({
        source: "hauldesk-tt-replay",
        hookVersion: "1.0.16",
        type: "TT_FILL_PLACE",
        requestId,
        which,
        value,
      }, window.location.origin);
    });
  }

  async function typeText(input, value) {
    input.focus();
    if (String(input.value || "") !== String(value)) {
      shared.clearInputValue(input);
      if (input.value) return;
    }
    shared.fieldLeftClick(input);
    input.select();
    document.execCommand("selectAll", false);
    const inserted = document.execCommand("insertText", false, String(value));
    if (!inserted || input.value !== String(value)) {
      setNativeValue(input, "");
      input.dispatchEvent(new InputEvent("input", { bubbles: true, data: "", inputType: "deleteContentBackward" }));
      let typed = "";
      for (const ch of String(value)) {
        typed += ch;
        setNativeValue(input, typed);
        input.dispatchEvent(new KeyboardEvent("keydown", { key: ch, bubbles: true, cancelable: true }));
        input.dispatchEvent(new InputEvent("input", { bubbles: true, data: ch, inputType: "insertText" }));
        input.dispatchEvent(new KeyboardEvent("keyup", { key: ch, bubbles: true }));
        if (document.visibilityState === "visible") await sleep(20);
      }
    }
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function suggestionScore(text, city, state) {
    const value = String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
    const cityName = city.toLowerCase();
    const stateCode = state.toLowerCase();
    if (!value || /airport|street|avenue|road|hospital|institute|temple|pizza/.test(value)) return -1;
    const stateHit = !stateCode || new RegExp(`\\b${stateCode}\\b`).test(value);
    if (value.startsWith(cityName) && stateHit) return 2;
    if (value.includes(cityName) && stateHit) return 1;
    return -1;
  }

  async function fillPlace(which, value) {
    if (!value) return { ok: false, reason: missingPlaceReason(which) };
    const hooked = await askPlace(which, value);
    const city = String(value).split(",")[0].trim().toLowerCase();
    const state = (String(value).split(",")[1] || "").trim().slice(0, 2).toLowerCase();
    if (hooked && hooked.ok) {
      const input = placeInput(which);
      const root = input && (input.closest(".MuiAutocomplete-root") || input.parentElement);
      if (input && root && shared.inputHasStrayText(input, Boolean(root.querySelector(".MuiChip-root, .MuiAutocomplete-tag")))) {
        shared.clearInputValue(input);
      }
      if (placeStuck(which, city, state)) return { ok: true, reason: "" };
    }
    if (placeStuck(which, city, state) && !(placeInput(which) && /(.+)\1/.test(String(placeInput(which).value || "").replace(/\s+/g, "")))) return { ok: true, reason: "" };
    const domOk = await fillPlaceDom(which, value);
    if (domOk) return { ok: true, reason: "" };
    const reason = (hooked && hooked.reason) || (!placeInput(which) ? missingPlaceReason(which) : `dropdown options did not match "${value}"`);
    return { ok: false, reason };
  }

  async function fillPlaceDom(which, value) {
    if (!value) return false;
    if (!(await setPlaceMode(which))) return false;
    await sleep(400);
    let input = placeInput(which);
    if (!input) return false;
    const city = String(value).split(",")[0].trim();
    const state = (String(value).split(",")[1] || "").trim().slice(0, 2);
    const root = input.closest(".MuiAutocomplete-root") || input.parentElement;
    if (placeStuck(which, city.toLowerCase(), state.toLowerCase()) && String(input.value || "").toLowerCase().split(city.toLowerCase()).length <= 2) {
      return true;
    }
    if (root) await shared.clearFieldChips(root, sleep);
    const clear = root && root.querySelector('button[aria-label="Clear"]');
    if (clear) {
      shared.fieldLeftClick(clear);
      await sleep(250);
      input = placeInput(which) || input;
    }
    if (input && input.value) shared.clearInputValue(input);
    if (!input || input.value) return false;
    await typeText(input, state ? `${city}, ${state}` : city);
    const deadline = Date.now() + 5000;
    let match = null;
    while (Date.now() < deadline && !match) {
      const options = [...document.querySelectorAll("[role=option], .MuiAutocomplete-option")].filter((el) => visible(el));
      const ranked = options
        .map((el) => ({ el, score: suggestionScore(el.innerText || el.textContent || "", city, state) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score);
      match = ranked[0] ? ranked[0].el : null;
      if (!match) await sleep(250);
    }
    if (match) {
      shared.fieldLeftClick(match);
    } else {
      pressKey(input, "ArrowDown");
      await sleep(250);
      pressKey(input, "Enter");
    }
    await sleep(500);
    if (!placeStuck(which, city.toLowerCase(), state.toLowerCase())) {
      input = placeInput(which) || input;
      pressKey(input, "ArrowDown");
      await sleep(250);
      pressKey(input, "Enter");
      await sleep(400);
    }
    return placeStuck(which, city.toLowerCase(), state.toLowerCase());
  }

  function setNumberField(label, value) {
    const input = [...document.querySelectorAll("input")].find((el) => {
      if (!visible(el) || el.disabled) return false;
      const labelled = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
      const blob = `${labelled ? labelled.innerText || "" : ""} ${el.getAttribute("aria-label") || ""} ${(el.closest(".MuiFormControl-root, div") && el.closest(".MuiFormControl-root, div").innerText) || ""}`;
      return new RegExp(label, "i").test(blob);
    });
    if (!input || value == null || value === "") return false;
    const ok = setInput(input, String(value));
    input.dispatchEvent(new Event("blur", { bubbles: true }));
    return ok;
  }

  function radiusControlSummary() {
    const bits = [];
    for (const el of document.querySelectorAll("input, select, button")) {
      if (!visible(el)) continue;
      const labelled = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
      const label = el.tagName === "INPUT" || el.tagName === "SELECT"
        ? `${(labelled && labelled.innerText) || el.getAttribute("aria-label") || ""}=${el.value || ""}`.replace(/\s+/g, " ").trim()
        : (el.innerText || "").replace(/\s+/g, " ").trim();
      if (!/radius|deadhead|dh-?o|dh-?d|advanced search/i.test(label)) continue;
      if (label && !bits.includes(label)) bits.push(label.slice(0, 70));
      if (bits.length >= 6) break;
    }
    return bits.join("; ") || "none";
  }

  function ttDraftRadii() {
    try {
      let raw = String(location.hash || "").replace(/^#load-search=/, "");
      if (!raw) return null;
      raw = decodeURIComponent(raw);
      let parsed = JSON.parse(raw);
      if (typeof parsed === "string") parsed = JSON.parse(parsed);
      const state = parsed && parsed.state ? parsed.state : parsed;
      const draft = state && state.loadSearchDraft ? state.loadSearchDraft : null;
      if (!draft) return null;
      return { origin: draft.originSearchRadius, destination: draft.destinationSearchRadius };
    } catch {
      return null;
    }
  }

  async function waitForDraftRadii(originMiles, destMiles) {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const draft = ttDraftRadii();
      const originOk = originMiles == null || (draft && Number(draft.origin) === Number(originMiles));
      const destOk = destMiles == null || (draft && Number(draft.destination) === Number(destMiles));
      if (originOk && destOk) return true;
      await sleep(150);
    }
    return false;
  }

  function askRadius(filters) {
    const requestId = `tt-radius-${Date.now()}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        window.removeEventListener("message", onMessage);
        resolve(null);
      }, 18000);
      function onMessage(event) {
        if (event.source !== window || !event.data || event.data.source !== "hauldesk-tt-page") return;
        if (event.data.type !== "TT_SET_RADIUS_RESULT" || event.data.requestId !== requestId) return;
        window.clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        resolve(event.data);
      }
      window.addEventListener("message", onMessage);
      window.postMessage({
        source: "hauldesk-tt-replay",
        hookVersion: "1.0.16",
        type: "TT_SET_RADIUS",
        requestId,
        filters: filters || {},
      }, window.location.origin);
    });
  }

  function equipmentInput() {
    return [...document.querySelectorAll("input")].find((el) => visible(el) && !el.disabled && /equipment type/i.test((el.parentElement && el.parentElement.innerText) || (el.closest("div") && el.closest("div").innerText) || ""));
  }

  async function clearEquipment() {
    const icons = [...document.querySelectorAll(".MuiAutocomplete-tag .MuiChip-deleteIcon, .MuiChip-deleteIcon")];
    for (const icon of icons) {
      icon.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      icon.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await sleep(120);
    }
    const input = equipmentInput();
    if (!input) return;
    input.focus();
    setNativeValue(input, "");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: "", inputType: "deleteContentBackward" }));
  }

  async function chooseEquipment(label) {
    const input = equipmentInput();
    if (!input) return false;
    if (new RegExp(String(label).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(document.body.innerText || "") && /equipment type/i.test(document.body.innerText || "")) {
      const selected = [...document.querySelectorAll(".MuiChip-root, .MuiAutocomplete-tag, [class*='chip']")].some((el) => visible(el) && new RegExp(String(label).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(el.innerText || ""));
      if (selected) return true;
    }
    input.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    input.click();
    input.focus();
    setInput(input, label);
    await sleep(700);
    const wanted = String(label).toLowerCase();
    const options = [...document.querySelectorAll("[role=option], .MuiAutocomplete-option")].filter((el) => visible(el));
    const match = options.find((el) => (el.innerText || "").trim().toLowerCase() === wanted)
      || options.find((el) => (el.innerText || "").trim().toLowerCase().startsWith(wanted));
    if (!match) return false;
    match.click();
    await sleep(250);
    return /equipment type/i.test(document.body.innerText || "") && new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(document.body.innerText || "");
  }

  function equipmentLabels(filters) {
    if (filters.equipmentAll) return [];
    const labels = Array.isArray(filters.truckerToolsEquipment) ? filters.truckerToolsEquipment.filter(Boolean) : [];
    if (labels.length) return labels;
    return String(filters.equipment || "").split(",").map((code) => TT_EQUIPMENT[code.trim().toUpperCase()] || "").filter(Boolean);
  }

  function searchCheck() {
    const payload = lastSearchRequest && typeof lastSearchRequest === "object" ? lastSearchRequest : null;
    if (!payload) return null;
    const origin = payload.origin && payload.origin.geolocation ? payload.origin.geolocation : {};
    const destination = payload.destination && payload.destination.geolocation ? payload.destination.geolocation : {};
    const dates = payload.pickupDateTime || {};
    return {
      originSet: Number.isFinite(Number(origin.latitude)) && Number(origin.latitude) !== 0 && Number.isFinite(Number(origin.longitude)) && Number(origin.longitude) !== 0,
      destinationSet: Number.isFinite(Number(destination.latitude)) && Number(destination.latitude) !== 0 && Number.isFinite(Number(destination.longitude)) && Number(destination.longitude) !== 0,
      originRadius: origin.searchRadius ?? null,
      destinationRadius: destination.searchRadius ?? null,
      dateStart: dates.from || "",
      dateEnd: dates.to || "",
      truckTypes: Array.isArray(payload.truckTypes) ? payload.truckTypes : [],
      weight: payload.weight ?? null,
      length: payload.length ?? null,
    };
  }

  function clickNamed(label) {
    const button = [...document.querySelectorAll("button")].find((el) => visible(el) && new RegExp(label, "i").test(el.innerText || ""));
    if (!button) return false;
    button.click();
    return true;
  }

  async function setDateRange(start, end) {
    if (!start && !end) return false;
    if (dateInputShows(start || end) && dateInputShows(end || start)) return true;
    const input = [...document.querySelectorAll("input")].find((el) => /MM\/DD\/YYYY/.test(el.placeholder || ""));
    if (!input) return false;
    input.click();
    input.focus();
    await sleep(500);
    const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const clickDay = async (iso) => {
      const [year, month, day] = iso.split("-").map(Number);
      const label = `${months[month - 1]} ${year}`;
      for (let step = 0; step < 14; step += 1) {
        const heading = [...document.querySelectorAll("div, span, p")].map((el) => (el.innerText || "").trim()).find((text) => text === label);
        if (heading) break;
        const current = [...document.querySelectorAll("div, span, p")].map((el) => (el.innerText || "").trim()).find((text) => months.some((name) => text === `${name} ${text.slice(-4)}` || text.startsWith(`${name} `)));
        const currentIndex = current ? months.findIndex((name) => current.startsWith(name)) + Number(current.slice(-4)) * 12 : 0;
        const targetIndex = month - 1 + year * 12;
        const buttons = [...document.querySelectorAll("button")];
        const next = buttons.find((el) => /next month/i.test(el.getAttribute("aria-label") || ""));
        const prev = buttons.find((el) => /previous month/i.test(el.getAttribute("aria-label") || ""));
        if (targetIndex > currentIndex && next) next.click();
        else if (targetIndex < currentIndex && prev) prev.click();
        else break;
        await sleep(200);
      }
      const dayButton = [...document.querySelectorAll("button.MuiPickersDay-root")].find((el) => (el.innerText || "").trim() === String(day) && !el.disabled && visible(el));
      if (!dayButton) return false;
      dayButton.click();
      await sleep(200);
      return true;
    };
    const startOk = await clickDay(start || end);
    const endOk = await clickDay(end || start);
    const ok = [...document.querySelectorAll("button")].find((el) => /^\s*ok\s*$/i.test(el.innerText || ""));
    if (ok) ok.click();
    return Boolean(startOk && endOk);
  }

  function mergeDomRates(loads, domLoads) {
    if (!loads.length || !domLoads.length) return loads;
    return loads.map((load) => {
      const match = domLoads.find((item) => item.originCity === load.originCity && item.originState === load.originState && item.destCity === load.destCity && item.destState === load.destState);
      if (!match) return load;
      const postedRate = load.postedRate || match.postedRate || null;
      const loadedMiles = load.loadedMiles || match.loadedMiles || null;
      return {
        ...load,
        postedRate,
        loadedMiles,
        loadedRpm: load.loadedRpm || match.loadedRpm || (postedRate && loadedMiles ? Math.round((postedRate / loadedMiles) * 100) / 100 : null),
        rateNote: postedRate ? "Posted" : load.rateNote,
        brokerEmail: load.brokerEmail || match.brokerEmail || "",
        brokerPhone: load.brokerPhone || match.brokerPhone || "",
        brokerMc: load.brokerMc || match.brokerMc || "",
      };
    });
  }

  function capturedLoads(filters) {
    const network = loadsFromBodies(lastBodies).filter((load) => shared.validLoad(load));
    const dom = loadsFromDom().filter((load) => shared.validLoad(load));
    const cached = cachedLoads.filter((load) => shared.validLoad(load));
    const base = network.length ? mergeDomRates(network, dom) : (cached.length ? cached : dom);
    const accepted = shared.acceptLoads(base, filters || {});
    const loads = accepted.kept;
    const urls = [...new Set(lastBodies.map((entry) => entry && entry.url).filter(Boolean))].slice(0, 6);
    lastCapture = {
      capturedVia: network.length ? "network" : loads.length ? "dom" : "none",
      rawCount: loads.length,
      urls,
      rowCount: dom.length,
      outsideLane: accepted.rejectedOutsideLane,
      note: loads.length
        ? ""
        : accepted.rejectedOutsideLane
          ? "Parsed loads were outside the requested Origin/Destination radius."
          : `No loads parsed. API responses: ${urls.join(", ") || "none"}. Visible rows: ${dom.length}.`,
    };
    return loads;
  }

  function captureNote(loads, extra) {
    const via = lastCapture.capturedVia || "none";
    const base = loads.length
      ? `Trucker Tools: ${loads.length} live load${loads.length === 1 ? "" : "s"} synced via ${via}.`
      : `Trucker Tools: 0 live loads synced. ${lastCapture.note || "The search response and the visible load list were both empty."}`;
    return extra ? `${base} ${extra}` : base;
  }

  function pushLoads(loads, requestId, via, reason, note) {
    const meta = {
      capturedVia: via || lastCapture.capturedVia || "none",
      rawCount: loads.length,
      urls: lastCapture.urls || [],
      rowCount: lastCapture.rowCount || 0,
      note: note || captureNote(loads, ""),
    };
    try {
      chrome.runtime.sendMessage({
        type: "HAULDESK_PUSH_LOADS",
        board: "truckertools",
        requestId: requestId || activeRequestId || "",
        loads,
        meta,
        note: meta.note,
        reason: reason || "scout",
        focus: false,
      }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // background may be restarting; the scout response still carries the loads
    }
  }

  function radiusInputValue(label) {
    const input = [...document.querySelectorAll("input")].find((el) => {
      if (!visible(el) || el.disabled) return false;
      const labelled = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
      const blob = `${labelled ? labelled.innerText || "" : ""} ${el.getAttribute("aria-label") || ""} ${(el.closest(".MuiFormControl-root, div") && el.closest(".MuiFormControl-root, div").innerText) || ""}`;
      return new RegExp(label, "i").test(blob);
    });
    return input && input.value !== "" ? Number(input.value) : null;
  }

  function radiusMatches(captured, requested, applied, domValue) {
    if (!requested) return true;
    if (domValue != null && Number(domValue) === Number(requested)) return true;
    if (captured == null || captured === "") return false;
    if (Number(captured) === Number(requested)) return true;
    if (applied != null && Number(captured) === Number(applied)) return true;
    return false;
  }

  function dateInputShows(iso) {
    if (!iso) return true;
    const input = [...document.querySelectorAll("input")].find((el) => /MM\/DD\/YYYY/.test(el.placeholder || "") || /\d{1,2}\/\d{1,2}\/\d{4}/.test(el.value || ""));
    if (!input) return false;
    const [year, month, day] = String(iso).split("-");
    const shown = String(input.value || "");
    return shown.includes(`${month}/${day}/${year}`) || shown.includes(`${Number(month)}/${Number(day)}/${year}`);
  }

  function filterMismatch(filters, check, applied) {
    if (!check) return "Trucker Tools search request was not captured.";
    const misses = [];
    if (filters.origin && !check.originSet) misses.push("origin");
    if (filters.destination && !check.destinationSet) misses.push("destination");
    if (filters.origin && filters.maxDeadhead && !radiusMatches(check.originRadius, filters.maxDeadhead, applied && applied.origin, radiusInputValue("origin search radius"))) misses.push("DH-O");
    if (filters.destination && filters.destDeadhead && !radiusMatches(check.destinationRadius, filters.destDeadhead, applied && applied.destination, radiusInputValue("destination search radius"))) misses.push("DH-D");
    if (filters.dateStart && check.dateStart !== filters.dateStart && !dateInputShows(filters.dateStart)) misses.push("start date");
    if (filters.dateEnd && check.dateEnd !== filters.dateEnd && !dateInputShows(filters.dateEnd)) misses.push("end date");
    if (filters.maxWeightLbs && Number(check.weight) !== Number(filters.maxWeightLbs) && Number(radiusInputValue("max weight")) !== Number(filters.maxWeightLbs)) misses.push("weight");
    if (filters.lengthFt && Number(check.length) !== Number(filters.lengthFt) && Number(radiusInputValue("max length")) !== Number(filters.lengthFt)) misses.push("length");
    const labels = equipmentLabels(filters);
    if (labels.length && (!check.truckTypes || !check.truckTypes.length)) misses.push("equipment");
    if (filters.equipmentAll && check.truckTypes && check.truckTypes.length) misses.push("equipment");
    return misses.length ? `Trucker Tools search did not apply ${misses.join(", ")}.` : "";
  }

  async function waitForLoads(previousCount) {
    const deadline = Date.now() + 15000;
    let sawSpinner = false;
    while (Date.now() < deadline) {
      if (spinnerVisible()) sawSpinner = true;
      const network = loadsFromBodies(lastBodies.slice(previousCount));
      const dom = spinnerVisible() ? [] : loadsFromDom();
      if ((network.length || dom.length) && (!spinnerVisible() || network.length)) return;
      if (sawSpinner && !spinnerVisible() && lastBodies.length > previousCount && Date.now() > deadline - 12000) {
        await sleep(500);
        if (!spinnerVisible()) return;
      }
      await sleep(400);
    }
    const settle = Date.now() + 1500;
    while (Date.now() < settle && spinnerVisible()) await sleep(250);
  }

  function askPage(type, resultType, filters, timeoutMs) {
    const requestId = `tt-${type}-${Date.now()}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        window.removeEventListener("message", onMessage);
        resolve(null);
      }, timeoutMs);
      function onMessage(event) {
        if (event.source !== window || !event.data || event.data.source !== "hauldesk-tt-page") return;
        if (event.data.type !== resultType || event.data.requestId !== requestId) return;
        window.clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        resolve(event.data);
      }
      window.addEventListener("message", onMessage);
      window.postMessage({
        source: "hauldesk-tt-replay",
        hookVersion: "1.0.16",
        type,
        requestId,
        filters: filters || {},
      }, window.location.origin);
    });
  }

  async function replayCapturedSearch(filters) {
    const status = await askPage("TT_TEMPLATE_STATUS", "TT_TEMPLATE_STATUS", filters, 400);
    if (!status || !status.ready) return null;
    return askPage("TT_REPLAY_SEARCH", "TT_REPLAY_RESULT", filters, 12000);
  }

  function noteSearchClicked(filters) {
    if (!(filters && filters.focusedRetry)) return;
    try {
      chrome.runtime.sendMessage({ type: "HAULDESK_BOARD_SEARCHED", board: "truckertools" }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // HaulDesk focus is restored by the background timeout even if this notice is missed
    }
  }

  async function scout(filters) {
    if (loginBlocked() || !signedIn()) {
      const note = loginBlocked()
        ? "Trucker Tools is showing a login wall, so no loads were pulled. Sign in on that tab, then click Scout Live Loads again."
        : "Trucker Tools is open, but this tab is not signed in, so no loads were pulled.";
      pushLoads([], String(filters.requestId || ""), "none", "scout", note);
      return { loads: [], note };
    }
    if (!/\/loads/i.test(location.pathname)) {
      location.assign(LOADS_URL);
      await sleep(2500);
    }
    if (filters.origin && !shared.coordsReady(filters, "origin")) {
      const failed = shared.fail("Trucker Tools", `could not locate Origin "${filters.origin}"`);
      pushLoads([], String(filters.requestId || ""), "none", "scout", failed.note);
      return failed;
    }
    if (filters.destination && !shared.coordsReady(filters, "destination")) {
      const failed = shared.fail("Trucker Tools", `could not locate Destination "${filters.destination}"`);
      pushLoads([], String(filters.requestId || ""), "none", "scout", failed.note);
      return failed;
    }
    const replay = await replayCapturedSearch(filters || {});
    if (replay && replay.ok && typeof replay.body === "string") {
      lastBodies = [{ url: String(replay.url || ""), body: replay.body }];
      lastSearchRequest = null;
      try { lastSearchRequest = replay.requestBody ? JSON.parse(replay.requestBody) : null; } catch { lastSearchRequest = null; }
      const loads = capturedLoads(filters || {});
      if (lastCapture.outsideLane) {
        const failed = shared.fail("Trucker Tools", "search replay returned loads outside the requested lane");
        pushLoads([], String(filters.requestId || ""), "none", "scout", failed.note);
        return failed;
      }
      const note = captureNote(loads, "Trucker Tools search replayed in the background tab.");
      pushLoads(loads, String(filters.requestId || ""), "network", "scout", note);
      return { loads, meta: lastCapture, note };
    }
    const replayNote = replay && replay.reason && replay.reason !== "no-template" && replay.reason !== "filters-unmapped"
      ? String(replay.reason)
      : "";
    if (![...document.querySelectorAll("button")].some((el) => visible(el) && /^\s*search\s*$/i.test(el.innerText || el.textContent || ""))) {
      clickNamed("edit search");
      await sleep(800);
    }
    const notes = replayNote ? [replayNote] : [];
    const originFill = filters.origin ? await fillPlace("origin", filters.origin) : { ok: true, reason: "" };
    const originFilled = originFill.ok;
    if (!originFilled && document.visibilityState !== "visible" && !(filters && filters.focusedRetry)) {
      return {
        loads: [],
        needsFocus: true,
        note: "Trucker Tools autocomplete did not open in the background tab.",
      };
    }
    if (!originFilled) {
      const failed = shared.fail("Trucker Tools", `could not select Origin "${filters.origin}" (${originFill.reason || missingPlaceReason("origin")})`);
      pushLoads([], String(filters.requestId || ""), "none", "scout", failed.note);
      return failed;
    }
    await sleep(400);
    let destinationFill = { ok: true, reason: "" };
    if (filters.destination) {
      destinationFill = await fillPlace("destination", filters.destination);
      await sleep(400);
    }
    const destinationFilled = destinationFill.ok;
    if ((!originFilled || !destinationFilled) && document.visibilityState !== "visible" && !(filters && filters.focusedRetry)) {
      return {
        loads: [],
        needsFocus: true,
        note: "Trucker Tools autocomplete did not open in the background tab.",
      };
    }
    if (filters.destination && !destinationFilled) {
      const failed = shared.fail("Trucker Tools", `could not select Destination "${filters.destination}" (${destinationFill.reason || missingPlaceReason("destination")})`);
      pushLoads([], String(filters.requestId || ""), "none", "scout", failed.note);
      return failed;
    }
    if (filters.dateStart || filters.dateEnd) {
      const dated = await setDateRange(filters.dateStart || filters.dateEnd, filters.dateEnd || filters.dateStart);
      if (!dated) {
        const failed = shared.fail("Trucker Tools", "could not apply the pickup date range");
        pushLoads([], String(filters.requestId || ""), "none", "scout", failed.note);
        return failed;
      }
      await sleep(400);
    }
    const labels = equipmentLabels(filters);
    await clearEquipment();
    if (labels.length) {
      for (const label of labels) {
        if (!(await chooseEquipment(label))) {
          const failed = shared.fail("Trucker Tools", `could not select equipment "${label}"`);
          pushLoads([], String(filters.requestId || ""), "none", "scout", failed.note);
          return failed;
        }
        await sleep(300);
      }
    }
    const radiusResult = await askRadius(filters || {});
    if (!radiusResult || !radiusResult.ok) {
      clickNamed("show advanced search");
      await sleep(600);
      const originOk = !(filters.origin && filters.maxDeadhead) || setNumberField("origin search radius", String(filters.maxDeadhead));
      const destOk = !(filters.destination && filters.destDeadhead) || setNumberField("destination search radius", String(filters.destDeadhead));
      if (filters.maxWeightLbs) setNumberField("max weight", String(filters.maxWeightLbs));
      if (filters.lengthFt) setNumberField("max length", String(filters.lengthFt));
      if (!originOk || !destOk) {
        const seen = (radiusResult && radiusResult.seen) || radiusControlSummary();
        const detail = (radiusResult && radiusResult.reason) || `radius controls: ${seen}`;
        const failed = shared.fail("Trucker Tools", `could not apply DH-O, DH-D (${detail})`);
        pushLoads([], String(filters.requestId || ""), "none", "scout", failed.note);
        return failed;
      }
    }
    await sleep(400);
    if (labels.some((label) => /hazmat/i.test(label))) {
      const input = [...document.querySelectorAll("input")].find((el) => visible(el) && el.type === "checkbox" && /hazmat/i.test(el.value || (el.parentElement && el.parentElement.innerText) || ""));
      if (input && !input.checked) input.click();
    }
    lastSearchRequest = null;
    lastBodies = [];
    cachedLoads = [];
    activeRequestId = String(filters.requestId || "");
    scoutArmed = true;
    const previousCount = 0;
    const searched = clickNamed("^\\s*search\\s*$");
    if (searched) noteSearchClicked(filters);
    if (!searched) {
      scoutArmed = false;
      const failed = shared.fail("Trucker Tools", "Search was not found");
      pushLoads([], activeRequestId, "none", "scout", failed.note);
      return failed;
    }
    await waitForLoads(previousCount);
    const loads = capturedLoads(filters || {});
    const check = searchCheck();
    const mismatch = filterMismatch(filters, check, radiusResult);
    scoutArmed = false;
    if (mismatch || lastCapture.outsideLane) {
      const radiusDetail = /DH-O|DH-D/.test(mismatch || "")
        ? ` (requested ${filters.maxDeadhead || "none"}/${filters.destDeadhead || "none"}, captured ${check && check.originRadius != null ? check.originRadius : "missing"}/${check && check.destinationRadius != null ? check.destinationRadius : "missing"}; radius controls: ${(radiusResult && radiusResult.seen) || radiusControlSummary()})`
        : "";
      const failed = shared.fail("Trucker Tools", mismatch ? `${mismatch.replace(/^Trucker Tools search did not apply /, "could not apply ").replace(/\.$/, "")}${radiusDetail}` : "results were outside the requested lane");
      pushLoads([], activeRequestId, "none", "scout", failed.note);
      return failed;
    }
    if (!loads.length && !loadsFromBodies(lastBodies).length && !loadsFromDom().length) {
      const note = captureNote(loads, notes.join(" "));
      pushLoads(loads, activeRequestId, lastCapture.capturedVia, "scout", note);
      return { loads, searchCheck: check, meta: lastCapture, note };
    }
    const note = captureNote(loads, notes.join(" "));
    pushLoads(loads, activeRequestId, lastCapture.capturedVia, "scout", note);
    return {
      loads,
      searchCheck: check,
      meta: lastCapture,
      note,
    };
  }

  function visibleLoads() {
    if (loginBlocked() || !signedIn()) {
      return {
        loads: [],
        note: loginBlocked()
          ? "Trucker Tools is showing a login wall, so visible loads were not synced."
          : "Trucker Tools is not signed in, so visible loads were not synced.",
      };
    }
    const loads = capturedLoads({});
    const note = loads.length ? captureNote(loads, "") : "Trucker Tools: 0 live loads synced. No visible loads were found.";
    pushLoads(loads, "", lastCapture.capturedVia, "sync", note);
    return {
      loads,
      meta: lastCapture,
      note,
    };
  }

  shared.installListener((message) => {
    if (message.type === "GET_STATUS") return status();
    if (message.type === "HAULDESK_SCOUT_REQUEST") {
      return scout(message.payload || {}).catch((error) => shared.fail("Trucker Tools", error instanceof Error ? error.message : "scout failed"));
    }
    if (message.type === "SYNC_VISIBLE_LOADS") return visibleLoads();
    if (message.type === "GET_LAST_SEARCH") return { searchCheck: searchCheck() };
    return undefined;
  });

  watchSession();
})();
