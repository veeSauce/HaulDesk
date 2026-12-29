(() => {
  if (document.documentElement.dataset.hauldeskTsBoard === "1") return;
  document.documentElement.dataset.hauldeskTsBoard = "1";
  const SOURCE = "TruckSmarter";
  const BOARD_URL = "https://app.trucksmarter.com/loadboard";
  let lastBodies = [];
  let cachedLoads = [];
  let lastStatusKey = "";
  let lastCapture = { capturedVia: "none", rawCount: 0, urls: [], rowCount: 0, note: "" };
  let activeRequestId = "";
  let scoutArmed = false;

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== "hauldesk-ts-page") return;
    if ((event.data.type !== "TS_SEARCH_BODY" && event.data.type !== "TS_API_BODY") || typeof event.data.body !== "string") return;
    lastBodies.push({ url: String(event.data.url || ""), body: event.data.body });
    if (lastBodies.length > 12) lastBodies.shift();
    const parsed = loadsFromBodies([event.data.body]);
    if (parsed.length) {
      cachedLoads = parsed;
      if (scoutArmed) pushLoads(parsed, activeRequestId, "network");
    }
  });

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function visible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function controlLabel(el) {
    return [el.innerText, el.textContent, el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("placeholder")]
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
    const names = ["stytch_session", "stytch_session_jwt", "session", "auth_session"];
    return names.some((name) => storageHasKey(localStorage, name) || storageHasKey(sessionStorage, name));
  }

  function loginRoute() {
    return /\/(login|signup|signin|auth|broker\/login|broker\/signup)(?:\/|$|\?)/i.test(location.pathname);
  }

  function passwordVisible() {
    return [...document.querySelectorAll("input[type=password]")].some(visible);
  }

  function pageText() {
    return ((document.body && document.body.innerText) || "").replace(/\s+/g, " ");
  }

  function loginPromptPresent() {
    const text = pageText();
    if (/welcome back/i.test(text)) return true;
    if (/or use a one time code/i.test(text)) return true;
    if (/don'?t have an account yet/i.test(text)) return true;
    if (/sign up as a carrier/i.test(text)) return true;
    if (/create your free carrier account/i.test(text)) return true;
    return controls().some((el) => visible(el) && /^(log\s*in|sign\s*in|login)$/i.test(controlLabel(el)));
  }

  function authenticatedUi() {
    if (controls().some((el) => /log\s*out|sign\s*out/i.test(controlLabel(el)))) return true;
    const text = pageText();
    if (/\bload board\b/i.test(text) && /\b(search|edit search|new search|loads)\b/i.test(text)) return true;
    if (/\b(my account|dispatch|saved lanes)\b/i.test(text) && !loginPromptPresent()) return true;
    return /\/loadboard/i.test(location.pathname) && /\b(origin|pickup|destination|equipment)\b/i.test(text) && !loginPromptPresent();
  }

  function signedIn() {
    if (loginRoute() || passwordVisible() || loginPromptPresent()) return false;
    if (authenticatedUi() || authKeyPresent()) return true;
    return /(^|\.)app\.trucksmarter\.com$/i.test(location.hostname) && document.readyState !== "loading" && !loginPromptPresent() && Boolean(pageText());
  }

  function loginBlocked() {
    return loginRoute() || passwordVisible() || loginPromptPresent();
  }

  function status() {
    const live = signedIn();
    return {
      board: "trucksmarter",
      open: true,
      signedIn: live,
      live,
      url: location.href,
      note: live
        ? "TruckSmarter is signed in on this tab and standing by. Loads are read only when you scout or sync."
        : loginBlocked()
          ? "TruckSmarter is open, but a login form is blocking this tab. Sign in, then scout again."
          : "TruckSmarter is open, but this tab is not signed in.",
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
    if (value == null || value === "") return null;
    if (typeof value === "string" && /call|tbd|n\/?a/i.test(value)) return null;
    const n = Number(String(value).replace(/[^0-9.]/g, ""));
    return Number.isFinite(n) && n > 0 ? n : null;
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
    if (typeof value === "string") {
      const parts = placeParts(value);
      return { city: parts.city, state: parts.state, when: "" };
    }
    const row = asRecord(value);
    const nested = asRecord(row.location || row.address || row.place || row.geo);
    const city = titleCase(textField(row, ["city", "originCity", "destinationCity", "destCity", "pickupCity", "deliveryCity", "name"]) || textField(nested, ["city", "name"]));
    const state = stateCode(textField(row, ["state", "stateCode", "originState", "destinationState", "destState", "pickupState", "deliveryState", "province"]) || textField(nested, ["state", "stateCode"]));
    return { city, state, when: textField(row, ["scheduledAt", "pickupDate", "date", "when", "startDate", "appointmentStart"]) };
  }

  function stopKind(stop) {
    const row = asRecord(stop);
    return String(row.type || row.stopType || row.kind || row.locationType || "").toLowerCase();
  }

  function stopsOf(row) {
    if (Array.isArray(row.stops)) return row.stops;
    if (Array.isArray(row.stopList)) return row.stopList;
    if (Array.isArray(row.locations)) return row.locations;
    return [];
  }

  function looksLikeLoad(raw) {
    const row = asRecord(raw);
    if (!row || Array.isArray(raw)) return false;
    const stops = stopsOf(row);
    const pickupStop = stops.find((stop) => /pick|origin|pu/.test(stopKind(stop))) || stops[0];
    const dropStop = [...stops].reverse().find((stop) => /drop|dest|deliver|do/.test(stopKind(stop))) || stops[stops.length - 1];
    const origin = placeFrom(row.origin || row.pickup || row.pickupLocation || row.originLocation || pickupStop || row);
    const dest = placeFrom(row.destination || row.dropoff || row.delivery || row.dest || row.deliveryLocation || dropStop || {});
    const flatOrigin = titleCase(textField(row, ["originCity", "pickupCity", "origCity"]));
    const flatDest = titleCase(textField(row, ["destinationCity", "destCity", "dropCity", "deliveryCity"]));
    return Boolean((origin.city || flatOrigin) && (dest.city || flatDest));
  }

  function collectLoadRows(value, out, depth) {
    if (depth > 7 || value == null) return;
    if (Array.isArray(value)) {
      const loadLike = value.filter(looksLikeLoad);
      if (loadLike.length) {
        for (const row of loadLike) out.push(row);
        return;
      }
      for (const item of value.slice(0, 60)) collectLoadRows(item, out, depth + 1);
      return;
    }
    if (typeof value !== "object") return;
    const row = value;
    for (const key of ["data", "loads", "results", "items", "content", "records", "rows", "payload", "body", "ungroupedLoads", "searchResults"]) {
      if (key in row) collectLoadRows(row[key], out, depth + 1);
    }
  }

  function normalizeSearchLoad(raw) {
    const row = asRecord(raw);
    const stops = stopsOf(row);
    const pickupStop = stops.find((stop) => /pick|origin|pu/.test(stopKind(stop))) || stops[0];
    const dropStop = [...stops].reverse().find((stop) => /drop|dest|deliver|do/.test(stopKind(stop))) || stops[stops.length - 1];
    const originStop = placeFrom(pickupStop);
    const destStop = placeFrom(dropStop);
    const originNested = placeFrom(row.origin || row.pickup || row.pickupLocation || row.originLocation);
    const destNested = placeFrom(row.destination || row.dropoff || row.delivery || row.dest || row.deliveryLocation);
    const origin = {
      city: originStop.city || originNested.city || titleCase(textField(row, ["originCity", "pickupCity", "origCity"])),
      state: originStop.state || originNested.state || stateCode(textField(row, ["originState", "pickupState", "origState"])),
      when: originStop.when || originNested.when,
    };
    const dest = {
      city: destStop.city || destNested.city || titleCase(textField(row, ["destinationCity", "destCity", "dropCity", "deliveryCity"])),
      state: destStop.state || destNested.state || stateCode(textField(row, ["destinationState", "destState", "dropState", "deliveryState"])),
      when: destStop.when || destNested.when,
    };
    if (!origin.city || !dest.city || !origin.state || !dest.state) return null;
    const broker = asRecord(row.broker || row.brokerInfo || row.company);
    const id = textField(row, ["loadId", "id", "loadNumber", "uuid", "externalId"]) || `${origin.city}-${dest.city}`;
    const pickup = (origin.when || textField(row, ["pickupDate", "pickupStart", "availableDate", "pickupTime"])).slice(0, 10);
    const rate = money(row.price) ?? money(row.rate) ?? money(row.postedRate) ?? money(row.totalRate) ?? money(row.rateAmount) ?? money(asRecord(row.pricing).price);
    const weight = num(row.weight) ?? num(row.weightLbs) ?? num(row.weight_lbs);
    const miles = num(row.miles) ?? num(row.distance) ?? num(row.loadedMiles) ?? num(row.tripMiles) ?? num(row.totalMiles);
    const length = num(row.length) ?? num(row.lengthFt) ?? num(row.trailerLength) ?? num(row.trailer_length);
    const rpm = money(row.ratePerMile) ?? (rate && miles ? Math.round((rate / miles) * 100) / 100 : null);
    const href = textField(row, ["url", "loadUrl", "deepLink", "link"]);
    return {
      id: `ts-${id}`,
      source: SOURCE,
      sourceId: id,
      sourceUrl: href.startsWith("https://app.trucksmarter.com/") ? href : `${BOARD_URL}?loadId=${encodeURIComponent(id)}`,
      sourceKind: "live",
      originCity: origin.city,
      originState: origin.state,
      destCity: dest.city,
      destState: dest.state,
      equipment: textField(row, ["equipment", "equipmentType", "trailerType", "trailer_type", "truckType"]) || "Van",
      loadSize: textField(row, ["loadSize", "fullPartial"]),
      weightLbs: weight,
      lengthFt: length,
      lengthLabel: length ? `${length} ft` : "",
      commodity: textField(row, ["commodity", "comments", "description"]),
      pickupDate: pickup,
      loadedMiles: miles,
      loadedMilesBasis: miles ? "posted by TruckSmarter" : "",
      postedRate: rate,
      rateNote: rate ? "Posted" : "No rate posted",
      loadedRpm: rpm,
      broker: textField(broker, ["name", "companyName"]) || textField(row, ["brokerName", "companyName"]) || "TruckSmarter posting",
      brokerEmail: extractEmail(broker.email, row.brokerEmail, row.email),
      brokerPhone: textField(broker, ["phone", "phoneNumber"]) || textField(row, ["brokerPhone", "phone"]),
      brokerMc: textField(broker, ["mc", "mcNumber"]) || textField(row, ["brokerMc", "mcNumber", "mc"]),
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
        if (!load || seen.has(load.id)) continue;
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

  function loadsFromDom() {
    const loads = [];
    const seen = new Set();
    const pattern = /([A-Za-z .'-]+),\s*([A-Za-z]{2}|[A-Za-z][A-Za-z ]{2,20})[\s\S]{0,420}?([A-Za-z .'-]+),\s*([A-Za-z]{2}|[A-Za-z][A-Za-z ]{2,20})/;
    const cards = [...document.querySelectorAll("tr, article, li, [data-load-id], div")]
      .filter(visible)
      .map((card) => ({ card, text: (card.innerText || "").replace(/\s+/g, " ").trim() }))
      .filter((item) => item.text.length >= 18 && item.text.length <= 1800 && pattern.test(item.text) && /,\s*[A-Z]{2}\b/.test(item.text) && /(\$\s*[\d,]+|\bcall\b|\bmi\b|miles|broker|van|reefer|flatbed|lbs|mc\b)/i.test(item.text))
      .sort((a, b) => a.text.length - b.text.length);
    for (const { card, text } of cards) {
      const match = text.match(pattern);
      if (!match) continue;
      const origin = placeParts(`${match[1]}, ${match[2]}`);
      const dest = placeParts(`${match[3]}, ${match[4]}`);
      if (!origin.city || !dest.city || !origin.state || !dest.state) continue;
      const rateMatch = text.match(/\$\s*([\d,]+(?:\.\d+)?)/);
      const milesMatch = text.match(/([\d,]+)\s*(?:mi|miles)\b/i);
      const weightMatch = text.match(/([\d,]+)\s*lbs/i);
      const lengthMatch = text.match(/([\d.]+)\s*ft\b/i);
      const rpmMatch = text.match(/\$?\s*([\d.]+)\s*\/\s*mi/i);
      const mcMatch = text.match(/\bMC[#\s-]*(\d{4,8})\b/i);
      const phoneMatch = text.match(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/);
      const dateMatch = text.match(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:,\s*\d{4})?|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/i);
      const equipmentMatch = text.match(/\b(Van|Cargo Van|Flatbed|Reefer|Straight Box Truck|Conestoga|Container|Step Deck|Power Only|Tanker|Hotshot)\b/i);
      const brokerMatch = text.match(/\b(?:broker|company)\s*[:\-]\s*([^|\n]{2,60}?)(?=\s+(?:MC\b|DOT\b|Open load\b)|$)/i);
      const brokerName = brokerMatch ? brokerMatch[1].replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/ig, "").replace(/\s+/g, " ").trim() : "";
      const href = (card.querySelector("a[href]") && card.querySelector("a[href]").href) || location.href;
      const loadId = card.getAttribute("data-load-id") || "";
      const id = loadId || `${origin.city}-${origin.state}-${dest.city}-${dest.state}-${rateMatch ? rateMatch[1] : "na"}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const postedRate = rateMatch ? money(rateMatch[1]) : null;
      const miles = milesMatch ? num(milesMatch[1]) : null;
      loads.push({
        id: `ts-${id}`,
        source: SOURCE,
        sourceId: id,
        sourceUrl: href.startsWith("https://app.trucksmarter.com/") ? href : BOARD_URL,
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
        loadedMilesBasis: miles ? "posted by TruckSmarter" : "",
        postedRate,
        rateNote: postedRate ? "Posted" : "No rate posted",
        loadedRpm: rpmMatch ? num(rpmMatch[1]) : postedRate && miles ? Math.round((postedRate / miles) * 100) / 100 : null,
        broker: brokerName || "TruckSmarter posting",
        brokerEmail: extractEmail(text),
        brokerPhone: phoneMatch ? phoneMatch[0] : "",
        brokerMc: mcMatch ? mcMatch[1] : "",
      });
    }
    return loads.slice(0, 80);
  }

  function setNativeValue(input, value) {
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(input, value);
    else input.value = value;
  }

  function fieldNear(label) {
    const nodes = [...document.querySelectorAll("label, span, div, p, legend")].filter((el) => visible(el) && new RegExp(`^\\s*${label}\\s*$`, "i").test((el.innerText || "").replace(/\s+/g, " ").trim()));
    for (const node of nodes) {
      const root = node.closest("label, div, section, form") || node.parentElement;
      const input = root && [...root.querySelectorAll("input, textarea, select")].find((el) => visible(el) && !el.disabled);
      if (input) return input;
    }
    return [...document.querySelectorAll("input, textarea")].find((el) => visible(el) && !el.disabled && new RegExp(label, "i").test(`${el.placeholder || ""} ${el.getAttribute("aria-label") || ""} ${el.name || ""}`)) || null;
  }

  function fillLabeled(label, value) {
    if (value == null || value === "") return false;
    const input = fieldNear(label);
    if (!input) return false;
    input.focus();
    setNativeValue(input, String(value));
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: String(value), inputType: "insertText" }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.dispatchEvent(new Event("blur", { bubbles: true }));
    return true;
  }

  function clickNamed(label) {
    const button = controls().find((el) => visible(el) && new RegExp(label, "i").test(controlLabel(el)));
    if (!button) return false;
    button.click();
    return true;
  }

  function capturedLoads() {
    const network = loadsFromBodies(lastBodies);
    const dom = loadsFromDom();
    const loads = network.length ? network : (cachedLoads.length ? cachedLoads : dom);
    const urls = [...new Set(lastBodies.map((entry) => entry && entry.url).filter(Boolean))].slice(0, 6);
    lastCapture = {
      capturedVia: network.length ? "network" : loads.length ? "dom" : "none",
      rawCount: loads.length,
      urls,
      rowCount: dom.length,
      note: loads.length ? "" : `No loads parsed. API responses: ${urls.join(", ") || "none"}. Visible rows: ${dom.length}.`,
    };
    return loads;
  }

  function captureNote(loads, extra) {
    const via = lastCapture.capturedVia || "none";
    const base = loads.length
      ? `TruckSmarter: ${loads.length} live load${loads.length === 1 ? "" : "s"} synced via ${via}.`
      : `TruckSmarter: 0 live loads synced. ${lastCapture.note || "The search response and the visible load list were both empty."}`;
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
        board: "trucksmarter",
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

  async function fillFilters(filters) {
    const notes = [];
    if (!clickNamed("edit search") && !clickNamed("new search")) {
      // search fields may already be visible
    }
    await sleep(400);
    if (filters.origin && !(fillLabeled("origin", filters.origin) || fillLabeled("pickup", filters.origin) || fillLabeled("pickup location", filters.origin))) {
      notes.push("Origin could not be filled on TruckSmarter.");
    }
    if (filters.maxDeadhead && !(fillLabeled("dh-o", filters.maxDeadhead) || fillLabeled("origin radius", filters.maxDeadhead) || fillLabeled("pickup radius", filters.maxDeadhead) || fillLabeled("deadhead", filters.maxDeadhead))) {
      notes.push("DH-O stayed at the TruckSmarter default.");
    }
    if (filters.destination && !(fillLabeled("destination", filters.destination) || fillLabeled("delivery", filters.destination))) {
      notes.push("Destination could not be filled on TruckSmarter.");
    }
    if (filters.destination && filters.destDeadhead && !(fillLabeled("dh-d", filters.destDeadhead) || fillLabeled("destination radius", filters.destDeadhead) || fillLabeled("delivery radius", filters.destDeadhead))) {
      notes.push("DH-D stayed at the TruckSmarter default.");
    }
    const equipment = Array.isArray(filters.truckerToolsEquipment) ? filters.truckerToolsEquipment[0] : filters.equipment;
    if (equipment && !filters.equipmentAll && !(fillLabeled("equipment type", equipment) || fillLabeled("equipment", equipment) || fillLabeled("trailer", equipment))) {
      notes.push("Equipment Type stayed at the TruckSmarter default.");
    }
    if (filters.maxWeightLbs && !(fillLabeled("max weight", filters.maxWeightLbs) || fillLabeled("weight", filters.maxWeightLbs))) {
      notes.push("Max Weight stayed at the TruckSmarter default.");
    }
    if (filters.lengthFt && !(fillLabeled("max length", filters.lengthFt) || fillLabeled("length", filters.lengthFt) || fillLabeled("trailer length", filters.lengthFt))) {
      notes.push("Max Length stayed at the TruckSmarter default.");
    }
    if (filters.dateStart || filters.dateEnd) {
      const dated = fillLabeled("date range", filters.dateStart || filters.dateEnd) || fillLabeled("pickup date", filters.dateStart || filters.dateEnd) || fillLabeled("date", filters.dateStart || filters.dateEnd);
      if (!dated) notes.push("TruckSmarter date range stayed at the board default.");
    }
    return notes;
  }

  async function waitForLoads(previousCount) {
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      const network = loadsFromBodies(lastBodies.slice(previousCount));
      const dom = loadsFromDom();
      if (network.length || dom.length) return;
      await sleep(400);
    }
  }

  async function scout(filters) {
    if (loginBlocked() || !signedIn()) {
      const note = loginBlocked()
        ? "TruckSmarter is showing a login wall, so no loads were pulled. Sign in on that tab, then click Scout Live Loads again."
        : "TruckSmarter is open, but this tab is not signed in, so no loads were pulled.";
      pushLoads([], String(filters.requestId || ""), "none", "scout", note);
      return { loads: [], note };
    }
    window.focus();
    if (!/\/loadboard/i.test(location.pathname)) {
      location.assign(BOARD_URL);
      await sleep(2500);
    }
    const notes = await fillFilters(filters || {});
    lastBodies = [];
    cachedLoads = [];
    activeRequestId = String(filters.requestId || "");
    scoutArmed = true;
    const searched = clickNamed("^\\s*search\\s*$") || clickNamed("search loads") || clickNamed("find loads");
    if (!searched) notes.push("TruckSmarter Search was not found, so visible loads were read instead.");
    await waitForLoads(0);
    const loads = capturedLoads();
    const note = captureNote(loads, notes.join(" "));
    pushLoads(loads, activeRequestId, lastCapture.capturedVia, "scout", note);
    scoutArmed = false;
    return { loads, meta: lastCapture, note };
  }

  function visibleLoads() {
    if (loginBlocked() || !signedIn()) {
      return {
        loads: [],
        note: loginBlocked()
          ? "TruckSmarter is showing a login wall, so visible loads were not synced."
          : "TruckSmarter is not signed in, so visible loads were not synced.",
      };
    }
    const loads = capturedLoads();
    const note = loads.length ? captureNote(loads, "") : "TruckSmarter: 0 live loads synced. No visible loads were found.";
    pushLoads(loads, "", lastCapture.capturedVia, "sync", note);
    return { loads, meta: lastCapture, note };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return;
    if (message.type === "GET_STATUS") {
      sendResponse(status());
      return;
    }
    if (message.type === "HAULDESK_SCOUT_REQUEST") {
      scout(message.payload || {}).then(sendResponse).catch((error) => sendResponse({ loads: [], note: error instanceof Error ? error.message : "TruckSmarter scout failed." }));
      return true;
    }
    if (message.type === "SYNC_VISIBLE_LOADS") {
      sendResponse(visibleLoads());
    }
  });

  watchSession();
})();
