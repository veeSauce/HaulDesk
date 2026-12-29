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
  let lastTrailerReport = { seen: [], selected: [], wanted: [] };

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== "hauldesk-ts-page") return;
    if ((event.data.type !== "TS_SEARCH_BODY" && event.data.type !== "TS_API_BODY") || typeof event.data.body !== "string") return;
    lastBodies.push({ url: String(event.data.url || ""), body: event.data.body });
    if (lastBodies.length > 40) lastBodies.shift();
    const parsed = loadsFromBodies(lastBodies);
    if (parsed.length) {
      cachedLoads = mergeDomContacts(parsed, loadsFromDom());
      if (scoutArmed) pushLoads(cachedLoads, activeRequestId, "network");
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

  function normKey(key) {
    return String(key || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function fieldValue(row, keys) {
    const record = asRecord(row);
    const wanted = keys.map(normKey);
    for (const key of keys) {
      if (record[key] != null && record[key] !== "") return record[key];
    }
    for (const [key, value] of Object.entries(record)) {
      if (value == null || value === "") continue;
      if (wanted.includes(normKey(key))) return value;
    }
    return "";
  }

  function textField(row, keys) {
    const value = fieldValue(row, keys);
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
    return "";
  }

  const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
  const EMAIL_KEYS = ["brokerEmail", "contactEmail", "email", "dispatchEmail", "biddingEmail", "bookingEmail", "posterEmail", "replyEmail", "bidEmail", "emailAddress", "contactEmailAddress"];
  const PHONE_KEYS = ["brokerPhone", "contactPhone", "phone", "phoneNumber", "dispatchPhone", "biddingPhone", "bookingPhone", "posterPhone", "mobile", "cell"];
  const CONTACT_KEY_RE = /broker|contact|poster|dispatch|booking|bid|email|phone/i;
  const USER_KEY_RE = /^(user|account|profile|carrier|driver|session|auth|viewer)/i;
  const BLOCKED_KEY_RE = /password|passwd|token|authorization|cookie|secret|refresh|session/i;
  const PLATFORM_EMAIL_RE = /@(?:[a-z0-9-]+\.)*trucksmarter\.com$/i;

  function unwrapValue(value) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      if (value.value != null && value.value !== "") return value.value;
      if (typeof value.email === "string") return value.email;
      if (typeof value.phone === "string") return value.phone;
    }
    return value;
  }

  function extractEmail(...values) {
    for (const value of values) {
      const match = String(unwrapValue(value) || "").match(EMAIL_RE);
      if (!match) continue;
      if (PLATFORM_EMAIL_RE.test(match[0])) continue;
      return match[0];
    }
    return "";
  }

  function emailFromUnknown(value) {
    const raw = unwrapValue(value);
    if (typeof raw === "string") return extractEmail(raw);
    if (raw && typeof raw === "object") {
      return extractEmail(fieldValue(raw, EMAIL_KEYS), raw.email, raw.value);
    }
    return "";
  }

  function attributeLabel(row) {
    return String(fieldValue(row, ["name", "key", "type", "attribute", "field", "label"]) || "");
  }

  function extractEmailDeep(value, depth, seen, contactScope) {
    if (depth > 8 || value == null) return "";
    if (typeof value === "string") return contactScope ? extractEmail(value) : "";
    if (typeof value !== "object") return "";
    if (seen.has(value)) return "";
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) {
        const record = asRecord(item);
        const label = attributeLabel(record);
        if (label && (EMAIL_KEYS.map(normKey).includes(normKey(label)) || /email/i.test(label))) {
          const found = extractEmail(record.value, record.email, record.text) || extractEmailDeep(item, depth + 1, seen, true);
          if (found) return found;
        }
        const found = extractEmailDeep(item, depth + 1, seen, contactScope);
        if (found) return found;
      }
      return "";
    }
    const direct = extractEmail(fieldValue(value, EMAIL_KEYS));
    if (direct && contactScope) return direct;
    if (direct && EMAIL_KEYS.some((key) => fieldValue(value, [key]))) return direct;
    for (const [key, nested] of Object.entries(value)) {
      if (BLOCKED_KEY_RE.test(key) || USER_KEY_RE.test(key)) continue;
      const nextScope = contactScope || CONTACT_KEY_RE.test(key);
      if (EMAIL_KEYS.map(normKey).includes(normKey(key)) || /email/i.test(key)) {
        const found = emailFromUnknown(nested) || extractEmailDeep(nested, depth + 1, seen, true);
        if (found) return found;
      }
      if (nextScope) {
        const found = emailFromUnknown(nested) || extractEmailDeep(nested, depth + 1, seen, true);
        if (found) return found;
      } else if (nested && typeof nested === "object") {
        const found = extractEmailDeep(nested, depth + 1, seen, false);
        if (found) return found;
      }
    }
    return "";
  }

  function brokerEmailFrom(row) {
    const record = asRecord(row);
    return extractEmail(
      fieldValue(record, EMAIL_KEYS),
      fieldValue(asRecord(record.broker || record.brokerInfo), EMAIL_KEYS),
      fieldValue(asRecord(record.contact || record.contactInfo), EMAIL_KEYS),
      fieldValue(asRecord(record.poster), EMAIL_KEYS),
      fieldValue(asRecord(asRecord(record.broker).contact), EMAIL_KEYS),
    ) || extractEmailDeep(record, 0, new Set(), false);
  }

  function phoneFrom(value) {
    const text = String(unwrapValue(value) || "").trim();
    if (!text) return "";
    const match = text.match(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/);
    return match ? match[0] : (/^\+?[\d().\-\s]{7,20}$/.test(text) ? text : "");
  }

  function extractPhoneDeep(value, depth, seen, contactScope) {
    if (depth > 8 || value == null) return "";
    if (typeof value === "string" || typeof value === "number") return contactScope ? phoneFrom(value) : "";
    if (typeof value !== "object") return "";
    if (seen.has(value)) return "";
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) {
        const record = asRecord(item);
        const label = attributeLabel(record);
        if (label && (PHONE_KEYS.map(normKey).includes(normKey(label)) || /phone|mobile|cell/i.test(label))) {
          const found = phoneFrom(record.value ?? record.phone ?? record.text);
          if (found) return found;
        }
        const found = extractPhoneDeep(item, depth + 1, seen, contactScope);
        if (found) return found;
      }
      return "";
    }
    for (const [key, nested] of Object.entries(value)) {
      if (BLOCKED_KEY_RE.test(key) || USER_KEY_RE.test(key)) continue;
      const nextScope = contactScope || CONTACT_KEY_RE.test(key);
      if (PHONE_KEYS.map(normKey).includes(normKey(key)) || /phone|mobile|cell/i.test(key)) {
        const found = phoneFrom(nested) || extractPhoneDeep(nested, depth + 1, seen, true);
        if (found) return found;
      } else if (nextScope) {
        const found = phoneFrom(nested) || extractPhoneDeep(nested, depth + 1, seen, true);
        if (found) return found;
      } else if (nested && typeof nested === "object") {
        const found = extractPhoneDeep(nested, depth + 1, seen, false);
        if (found) return found;
      }
    }
    return "";
  }

  function brokerPhoneFrom(row) {
    const record = asRecord(row);
    return phoneFrom(fieldValue(record, PHONE_KEYS))
      || phoneFrom(fieldValue(asRecord(record.broker || record.brokerInfo || record.company), PHONE_KEYS))
      || phoneFrom(fieldValue(asRecord(record.contact || record.contactInfo), PHONE_KEYS))
      || phoneFrom(fieldValue(asRecord(record.poster), PHONE_KEYS))
      || phoneFrom(fieldValue(asRecord(asRecord(record.broker).contact), PHONE_KEYS))
      || extractPhoneDeep(record, 0, new Set(), false);
  }

  function brokerNameFrom(row) {
    const record = asRecord(row);
    const broker = record.broker || record.brokerInfo || record.company;
    if (typeof broker === "string" && broker.trim() && !EMAIL_RE.test(broker)) return broker.trim();
    return textField(asRecord(broker), ["name", "companyName", "displayName", "brokerName"])
      || textField(record, ["brokerName", "companyName", "displayName"])
      || textField(asRecord(record.poster), ["name", "companyName", "displayName"])
      || "";
  }

  function brokerMcFrom(row) {
    const record = asRecord(row);
    return textField(asRecord(record.broker || record.brokerInfo || record.company), ["mc", "mcNumber"])
      || textField(record, ["brokerMc", "mcNumber", "mc"])
      || textField(asRecord(record.contact || record.contactInfo), ["mc", "mcNumber"]);
  }

  function loadIdFrom(row) {
    return textField(row, ["loadId", "id", "loadNumber", "uuid", "externalId", "displayLoadId"]);
  }

  function loadUrl(id, href) {
    const raw = String(href || "");
    if (raw.startsWith("https://app.trucksmarter.com/load/")) return raw.split("?")[0];
    if (id) return `https://app.trucksmarter.com/load/${encodeURIComponent(id)}`;
    return BOARD_URL;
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
    return { city, state, when: textField(row, ["scheduledAt", "pickupDate", "date", "when", "startDate", "appointmentStart", "appointmentStartTime"]) };
  }

  function stopKind(stop) {
    const row = asRecord(stop);
    return String(row.type || row.stopType || row.kind || row.locationType || "").toLowerCase();
  }

  function isPickupStop(stop) {
    const kind = stopKind(stop);
    return kind === "p" || /pick|origin|pu/.test(kind);
  }

  function isDropStop(stop) {
    const kind = stopKind(stop);
    return kind === "d" || /drop|dest|deliver/.test(kind);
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
    const pickupStop = stops.find(isPickupStop) || stops[0];
    const dropStop = [...stops].reverse().find(isDropStop) || stops[stops.length - 1];
    const origin = placeFrom(row.origin || row.pickup || row.pickupLocation || row.originLocation || pickupStop || row);
    const dest = placeFrom(row.destination || row.dropoff || row.delivery || row.dest || row.deliveryLocation || dropStop || {});
    const flatOrigin = titleCase(textField(row, ["originCity", "pickupCity", "origCity"]));
    const flatDest = titleCase(textField(row, ["destinationCity", "destCity", "dropCity", "deliveryCity"]));
    return Boolean((origin.city || flatOrigin) && (dest.city || flatDest));
  }

  function collectLoadRows(value, out, depth) {
    if (depth > 8 || value == null) return;
    if (Array.isArray(value)) {
      const loadLike = value.filter(looksLikeLoad);
      if (loadLike.length) {
        for (const row of loadLike) out.push(row);
        return;
      }
      for (const item of value.slice(0, 80)) collectLoadRows(item, out, depth + 1);
      return;
    }
    if (typeof value !== "object") return;
    if (looksLikeLoad(value)) {
      out.push(value);
      return;
    }
    const row = value;
    for (const nested of Object.values(row)) collectLoadRows(nested, out, depth + 1);
  }

  function normalizeSearchLoad(raw) {
    const row = asRecord(raw);
    const stops = stopsOf(row);
    const pickupStop = stops.find(isPickupStop) || stops[0];
    const dropStop = [...stops].reverse().find(isDropStop) || stops[stops.length - 1];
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
    const id = loadIdFrom(row) || `${origin.city}-${dest.city}`;
    const pickup = (origin.when || textField(row, ["pickupDate", "pickupStart", "availableDate", "pickupTime"])).slice(0, 10);
    const rate = money(row.price) ?? money(row.rate) ?? money(row.postedRate) ?? money(row.totalRate) ?? money(row.rateAmount) ?? money(asRecord(row.pricing).price);
    const weight = num(row.weight) ?? num(row.weightLbs) ?? num(row.weight_lbs);
    const miles = num(row.miles) ?? num(row.distance) ?? num(row.loadedMiles) ?? num(row.tripMiles) ?? num(row.totalMiles);
    const length = num(row.length) ?? num(row.lengthFt) ?? num(row.trailerLength) ?? num(row.trailer_length);
    const rpm = money(row.ratePerMile) ?? (rate && miles ? Math.round((rate / miles) * 100) / 100 : null);
    const href = textField(row, ["url", "loadUrl", "deepLink", "link"]);
    const contact = asRecord(row.contact);
    const poster = asRecord(row.poster);
    return {
      id: `ts-${id}`,
      source: SOURCE,
      sourceId: id,
      sourceUrl: loadUrl(id, href),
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
      broker: brokerNameFrom(row) || textField(poster, ["name", "companyName"]) || "TruckSmarter posting",
      brokerEmail: brokerEmailFrom(row),
      brokerPhone: brokerPhoneFrom(row),
      brokerMc: brokerMcFrom(row),
      brokerDot: textField(broker, ["dot", "usdot", "dotNumber"]) || textField(row, ["brokerDot", "usdot"]) || textField(contact, ["dot", "usdot"]),
      contact: textField(broker, ["contact", "contactName"]) || textField(contact, ["name", "contactName"]) || textField(row, ["contactName"]),
    };
  }

  function parsePayload(body) {
    let payload = body;
    for (let i = 0; i < 3 && typeof payload === "string"; i += 1) {
      try { payload = JSON.parse(payload); } catch { return null; }
    }
    return payload;
  }

  function mergeLoadContacts(existing, next) {
    if (!existing || !next) return existing;
    existing.brokerEmail = existing.brokerEmail || next.brokerEmail || "";
    existing.brokerPhone = existing.brokerPhone || next.brokerPhone || "";
    existing.brokerMc = existing.brokerMc || next.brokerMc || "";
    if ((!existing.broker || existing.broker === "TruckSmarter posting") && next.broker && next.broker !== "TruckSmarter posting") {
      existing.broker = next.broker;
    }
    if (!/\/load\//i.test(existing.sourceUrl || "") && next.sourceUrl) existing.sourceUrl = next.sourceUrl;
    return existing;
  }

  function contactPatchId(row) {
    const explicit = textField(row, ["loadId", "loadNumber", "uuid", "externalId", "displayLoadId"]);
    if (explicit) return explicit;
    if (looksLikeLoad(row)) return textField(row, ["id"]);
    return "";
  }

  function contactPatchFrom(row) {
    const id = contactPatchId(row);
    if (!id) return null;
    const email = brokerEmailFrom(row);
    const phone = brokerPhoneFrom(row);
    const mc = brokerMcFrom(row);
    const name = brokerNameFrom(row);
    if (!email && !phone && !mc && !name) return null;
    return {
      id: `ts-${id}`,
      sourceId: id,
      broker: name,
      brokerEmail: email,
      brokerPhone: phone,
      brokerMc: mc,
      sourceUrl: loadUrl(id, textField(row, ["url", "loadUrl", "deepLink", "link"])),
    };
  }

  function collectContactRows(value, out, depth, seen) {
    if (depth > 8 || value == null) return;
    if (typeof value !== "object") return;
    if (seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 80)) collectContactRows(item, out, depth + 1, seen);
      return;
    }
    const patch = contactPatchFrom(value);
    if (patch) out.push(patch);
    for (const [key, nested] of Object.entries(value)) {
      if (BLOCKED_KEY_RE.test(key) || USER_KEY_RE.test(key)) continue;
      collectContactRows(nested, out, depth + 1, seen);
    }
  }

  function loadsFromBodies(bodies) {
    const loads = [];
    const byId = new Map();
    for (const entry of bodies) {
      const body = typeof entry === "string" ? entry : entry && entry.body;
      const payload = parsePayload(body);
      if (payload == null) continue;
      const rows = [];
      collectLoadRows(payload, rows, 0);
      for (const row of rows) {
        const load = normalizeSearchLoad(row);
        if (!load) continue;
        const existing = byId.get(load.id);
        if (existing) {
          mergeLoadContacts(existing, load);
          continue;
        }
        byId.set(load.id, load);
        loads.push(load);
      }
      const patches = [];
      collectContactRows(payload, patches, 0, new Set());
      for (const patch of patches) {
        const existing = byId.get(patch.id);
        if (existing) mergeLoadContacts(existing, patch);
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
      const mailto = mailtoFrom(card);
      const tel = telFrom(card);
      const loadLink = [...card.querySelectorAll("a[href]")].map((link) => link.href).find((href) => /\/load\//i.test(href)) || "";
      const href = loadLink || ((card.querySelector("a[href]") && card.querySelector("a[href]").href) || location.href);
      const loadId = card.getAttribute("data-load-id") || ((href.match(/\/load\/([^/?#]+)/i) || [])[1] || "");
      const id = loadId || `${origin.city}-${origin.state}-${dest.city}-${dest.state}-${rateMatch ? rateMatch[1] : "na"}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const postedRate = rateMatch ? money(rateMatch[1]) : null;
      const miles = milesMatch ? num(milesMatch[1]) : null;
      loads.push({
        id: `ts-${id}`,
        source: SOURCE,
        sourceId: id,
        sourceUrl: loadUrl(loadId, href),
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
        brokerEmail: extractEmail(mailto, card.getAttribute("data-email"), card.querySelector("[data-email]") && card.querySelector("[data-email]").getAttribute("data-email"), text),
        brokerPhone: tel || (phoneMatch ? phoneMatch[0] : ""),
        brokerMc: mcMatch ? mcMatch[1] : "",
      });
    }
    const detail = detailDomContact();
    if (detail) {
      const existing = loads.find((load) => load.sourceId === detail.sourceId);
      if (existing) mergeLoadContacts(existing, detail);
    }
    return loads.slice(0, 80);
  }

  function mailtoFrom(root) {
    return [...(root || document).querySelectorAll('a[href^="mailto:"]')]
      .map((link) => extractEmail(decodeURIComponent(String(link.getAttribute("href") || "").replace(/^mailto:/i, "").split("?")[0])))
      .find(Boolean) || "";
  }

  function telFrom(root) {
    const link = [...(root || document).querySelectorAll('a[href^="tel:"]')][0];
    return link ? phoneFrom(decodeURIComponent(String(link.getAttribute("href") || "").replace(/^tel:/i, ""))) : "";
  }

  function detailDomContact() {
    const id = ((location.pathname || "").match(/\/load\/([^/?#]+)/i) || [])[1] || "";
    if (!id) return null;
    const root = document.body;
    const text = String(root && root.innerText || "").replace(/\s+/g, " ").trim();
    const labeledEmail = text.match(/(?:e-?mail|contact|broker)[^@]{0,48}([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i);
    const mcMatch = text.match(/\bMC[#\s-]*(\d{4,8})\b/i);
    const phoneMatch = text.match(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/);
    return {
      id: `ts-${id}`,
      source: SOURCE,
      sourceId: id,
      sourceUrl: loadUrl(id, location.href),
      sourceKind: "live",
      originCity: "",
      originState: "",
      destCity: "",
      destState: "",
      equipment: "Van",
      loadSize: "",
      weightLbs: null,
      lengthFt: null,
      lengthLabel: "",
      commodity: "",
      pickupDate: "",
      loadedMiles: null,
      loadedMilesBasis: "",
      postedRate: null,
      rateNote: "No rate posted",
      loadedRpm: null,
      broker: "TruckSmarter posting",
      brokerEmail: extractEmail(mailtoFrom(root), labeledEmail && labeledEmail[1]),
      brokerPhone: telFrom(root) || (phoneMatch ? phoneMatch[0] : ""),
      brokerMc: mcMatch ? mcMatch[1] : "",
    };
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

  function clickSearch() {
    const button = [...document.querySelectorAll("button, [role=button]")].find((el) => {
      if (!visible(el)) return false;
      const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
      return /^(search|search loads|find loads)$/i.test(text);
    });
    if (!button) return clickNamed("search loads") || clickNamed("find loads");
    pointerClick(button);
    return true;
  }

  function pointerClick(el) {
    if (!el) return false;
    const opts = { bubbles: true, cancelable: true, view: window };
    el.dispatchEvent(new PointerEvent("pointerdown", opts));
    el.dispatchEvent(new MouseEvent("mousedown", opts));
    el.dispatchEvent(new PointerEvent("pointerup", opts));
    el.dispatchEvent(new MouseEvent("mouseup", opts));
    el.dispatchEvent(new MouseEvent("click", opts));
    return true;
  }

  function pressKey(target, key) {
    if (!target) return;
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    target.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
  }

  async function typeInto(input, value) {
    window.focus();
    input.focus();
    pointerClick(input);
    setNativeValue(input, "");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: "", inputType: "deleteContentBackward" }));
    pressKey(input, "Backspace");
    let typed = "";
    for (const ch of String(value)) {
      typed += ch;
      setNativeValue(input, typed);
      input.dispatchEvent(new KeyboardEvent("keydown", { key: ch, bubbles: true, cancelable: true }));
      input.dispatchEvent(new InputEvent("input", { bubbles: true, data: ch, inputType: "insertText" }));
      input.dispatchEvent(new KeyboardEvent("keyup", { key: ch, bubbles: true }));
      await sleep(20);
    }
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function placeQuery(value) {
    const parts = String(value || "").split(",");
    const city = parts[0].trim();
    const state = (parts[1] || "").trim().slice(0, 2).toUpperCase();
    return { city, state, typed: state ? `${city}, ${state}` : city };
  }

  function locationInput(which) {
    const name = which === "origin" ? "pickupLocations" : "deliveryLocations";
    const named = [...document.querySelectorAll(`input[name="${name}"]`)].find((el) => visible(el) && !el.disabled);
    if (named) return named;
    const label = which === "origin" ? "pickup" : "delivery";
    return fieldNear(label) || fieldNear(which === "origin" ? "origin" : "destination");
  }

  function locationRoot(which) {
    const input = locationInput(which);
    if (!input) return null;
    return input.closest("[class*='LoadBoardMultiLocationCombobox'], [class*='DallasFormControl'], form, section")
      || input.parentElement?.parentElement
      || input.parentElement;
  }

  function locationText(which) {
    const root = locationRoot(which);
    const input = locationInput(which);
    return `${root ? root.innerText || root.textContent || "" : ""} ${input && input.value ? input.value : ""}`.replace(/\s+/g, " ").trim();
  }

  function locationStuck(which, city, state) {
    const text = locationText(which).toLowerCase();
    if (!city) return !text || /anywhere|delivery|pickup/i.test(text);
    return Boolean(text.includes(city.toLowerCase()) && (!state || text.includes(state.toLowerCase())));
  }

  async function clearLocation(which) {
    const root = locationRoot(which);
    if (root) {
      const removers = [...root.querySelectorAll("button")].filter((el) => visible(el) && (/removeTagButton/i.test(el.className) || /remove|clear|delete/i.test(controlLabel(el) || el.getAttribute("aria-label") || "")));
      for (const button of removers) {
        pointerClick(button);
        await sleep(120);
      }
    }
    let input = locationInput(which);
    if (!input) return;
    input.focus();
    setNativeValue(input, "");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: "", inputType: "deleteContentBackward" }));
    pressKey(input, "Backspace");
    await sleep(150);
  }

  function suggestionScore(text, city, state) {
    const value = String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
    const cityName = city.toLowerCase();
    const stateCode = state.toLowerCase();
    if (!value || /search supports|anywhere|city$|^state$|^zone/.test(value)) return -1;
    const stateHit = !stateCode || new RegExp(`\\b${stateCode}\\b`).test(value) || value.includes(stateCode);
    if (value.startsWith(cityName) && stateHit) return 3;
    if (value.includes(cityName) && stateHit) return 2;
    if (value.includes(cityName)) return 1;
    return -1;
  }

  function suggestionNodes() {
    const nodes = [
      ...document.querySelectorAll('[role="option"], [role="listbox"] li, [role="listbox"] button, [role="listbox"] div, [class*="dallas-option-item"], [class*="DallasSelectPopover"] button, [class*="DallasSelectPopover"] [role="option"]'),
    ];
    const seen = new Set();
    return nodes.filter((el) => {
      if (!visible(el) || seen.has(el)) return false;
      const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
      if (!text || text.length > 120) return false;
      if ([...el.querySelectorAll('[role="option"], [class*="dallas-option-item"]')].some((child) => child !== el && visible(child))) return false;
      seen.add(el);
      return true;
    });
  }

  async function waitForSuggestion(city, state) {
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const ranked = suggestionNodes()
        .map((el) => ({ el, score: suggestionScore(el.innerText || el.textContent || "", city, state) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score);
      if (ranked[0]) return ranked[0].el;
      await sleep(150);
    }
    return null;
  }

  async function pickLocation(which, value) {
    if (!value) {
      if (which === "destination") {
        await clearLocation(which);
        const leftover = locationText(which).toLowerCase();
        return !/[a-z]{2,}/i.test(leftover.replace(/delivery|anywhere|pickup|remove|clear/gi, ""));
      }
      return false;
    }
    const query = placeQuery(value);
    if (!query.city) return false;
    let input = locationInput(which);
    if (!input) return false;
    if (locationStuck(which, query.city, query.state) && !input.value) return true;
    await clearLocation(which);
    input = locationInput(which) || input;
    await typeInto(input, query.typed);
    const match = await waitForSuggestion(query.city, query.state);
    if (match) pointerClick(match);
    await sleep(350);
    if (!locationStuck(which, query.city, query.state)) {
      input = locationInput(which) || input;
      pressKey(input, "ArrowDown");
      await sleep(200);
      pressKey(input, "Enter");
      await sleep(300);
    }
    return locationStuck(which, query.city, query.state);
  }

  const TS_TRAILER_LABELS = {
    V: ["Dry Van", "Van"],
    F: ["Flatbed"],
    R: ["Reefer"],
    S: ["Dry Van", "Cargo Van"],
    SB: ["Box Truck", "Straight Truck"],
    N: ["Conestoga"],
    C: ["Container", "Intermodal"],
    D: ["Step Deck"],
    K: ["Gooseneck"],
    O: ["Power Only"],
    T: ["Tanker"],
  };

  const TRAILER_ALIASES = {
    "dry van": ["dry van", "van"],
    van: ["dry van", "van"],
    reefer: ["reefer"],
    flatbed: ["flatbed"],
    "power only": ["power only"],
    "step deck": ["step deck"],
    conestoga: ["conestoga"],
    container: ["container", "intermodal"],
    intermodal: ["container", "intermodal"],
    "box truck": ["box truck", "straight truck", "straight box truck"],
    "straight truck": ["box truck", "straight truck", "straight box truck"],
    "straight box truck": ["box truck", "straight truck", "straight box truck"],
    "cargo van": ["cargo van"],
    gooseneck: ["gooseneck"],
    "hot shot": ["hot shot"],
    tanker: ["tanker"],
  };

  function trailerLabels(filters) {
    if (filters.equipmentAll) return ["ALL"];
    const codes = String(filters.equipment || "")
      .split(/[,\s|+]+/)
      .map((part) => part.trim().toUpperCase())
      .filter(Boolean);
    const labels = [];
    for (const code of codes) {
      for (const label of TS_TRAILER_LABELS[code] || []) {
        if (!labels.includes(label)) labels.push(label);
      }
    }
    if (!labels.length && Array.isArray(filters.truckerToolsEquipment)) {
      for (const raw of filters.truckerToolsEquipment) {
        const text = String(raw || "");
        if (/box truck|straight/i.test(text)) labels.push("Box Truck");
        else if (/reefer/i.test(text)) labels.push("Reefer");
        else if (/flatbed/i.test(text)) labels.push("Flatbed");
        else if (/step deck/i.test(text)) labels.push("Step Deck");
        else if (/conestoga/i.test(text)) labels.push("Conestoga");
        else if (/power only/i.test(text)) labels.push("Power Only");
        else if (/container/i.test(text)) labels.push("Container");
        else if (/van/i.test(text)) labels.push("Dry Van");
      }
    }
    return labels;
  }

  function trailerControl() {
    const named = [...document.querySelectorAll('[name="trailerTypes"], [data-name="trailerTypes"]')].find((el) => visible(el));
    if (named) return named;
    const labeled = [...document.querySelectorAll("label, span, div, p, legend")].find((el) => visible(el) && /^\s*trailer types?\s*$/i.test((el.innerText || "").replace(/\s+/g, " ").trim()));
    if (labeled) {
      const root = labeled.closest("label, div, section, form") || labeled.parentElement;
      const control = root && [...root.querySelectorAll('[role="combobox"], button, [aria-haspopup]')].find((el) => visible(el));
      if (control) return control;
    }
    return [...document.querySelectorAll('[role="combobox"], button')].find((el) => visible(el) && /trailer type/i.test(controlLabel(el))) || null;
  }

  function trailerText() {
    const control = trailerControl();
    if (!control) return "";
    return (control.innerText || control.textContent || "").replace(/\s+/g, " ").trim();
  }

  function optionLabel(el) {
    return (el && (el.innerText || el.textContent) || "").replace(/\s+/g, " ").trim();
  }

  function canonicalTrailerLabel(value) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^\([^)]+\)\s*/, "")
      .replace(/\s*\([^)]+\)$/, "")
      .toLowerCase();
  }

  function trailerAliases(label) {
    const wanted = canonicalTrailerLabel(label);
    return TRAILER_ALIASES[wanted] || [wanted];
  }

  function isAllTrailerOption(el) {
    return /^(all|any|any trailer|all trailers|all trailer types)$/i.test(canonicalTrailerLabel(optionLabel(el)));
  }

  function isTrailerOptionText(text) {
    const label = canonicalTrailerLabel(text);
    return isAllTrailerOption({ innerText: label, textContent: label })
      || /^(dry van|van|reefer|flatbed|power only|step deck|conestoga|container|intermodal|box truck|straight truck|straight box truck|cargo van|gooseneck|hot shot|tanker|ltl|other)$/i.test(label);
  }

  function trailerPopoverRoot() {
    return [...document.querySelectorAll('[role="listbox"], [class*="DallasSelectPopover"], [class*="popover"], [class*="Popover"]')]
      .find((el) => visible(el) && [...el.querySelectorAll('[role="option"], [class*="dallas-option-item"], [role="menuitemcheckbox"]')]
        .some((option) => visible(option) && isTrailerOptionText(optionLabel(option)))) || null;
  }

  function isTrailerControlNode(el) {
    const control = trailerControl();
    return Boolean(el && control && (el === control || control.contains(el) || el.contains(control)));
  }

  function trailerOptionNodes() {
    const candidates = [...document.querySelectorAll('[role="option"], [class*="dallas-option-item"], [role="menuitemcheckbox"]')]
      .filter((el) => visible(el) && !isTrailerControlNode(el) && isTrailerOptionText(optionLabel(el)));
    const roots = candidates.filter((el) => !candidates.some((other) => other !== el && other.contains(el)));
    if (roots.length) return roots;
    const root = trailerPopoverRoot();
    if (!root) return [];
    return [...root.querySelectorAll("button, label, li, div")]
      .filter((el) => visible(el) && !isTrailerControlNode(el) && isTrailerOptionText(optionLabel(el)))
      .filter((el, _index, list) => !list.some((other) => other !== el && other.contains(el) && isTrailerOptionText(optionLabel(other))));
  }

  function findTrailerOption(canonical) {
    return trailerOptionNodes().find((el) => canonicalTrailerLabel(optionLabel(el)) === canonical) || null;
  }

  function optionSelected(el) {
    if (!el) return false;
    const row = el.closest('[role="option"], [class*="dallas-option-item"], [role="menuitemcheckbox"]') || el;
    const input = row.matches('input[type="checkbox"], input[type="radio"]')
      ? row
      : row.querySelector('input[type="checkbox"], input[type="radio"]');
    if (input) return Boolean(input.checked);
    const html = row.innerHTML || "";
    if (/M10 17L5 12L6\.41 10\.59L10 14\.17L17\.59 6\.58/.test(html)) return true;
    if (/M19 5V19H5V5H19/.test(html)) return false;
    const flagged = [row, ...row.querySelectorAll("[aria-checked], [aria-selected], [aria-pressed], [data-state], [data-selected]")];
    for (const node of flagged) {
      const checked = node.getAttribute("aria-checked") || node.getAttribute("aria-selected") || node.getAttribute("aria-pressed") || node.getAttribute("data-selected");
      const state = node.getAttribute("data-state");
      if (checked === "true" || state === "checked") return true;
      if (checked === "false" || state === "unchecked") return false;
    }
    if (row.querySelector('svg[data-checked="true"], [data-selected="true"]')) return true;
    return /\b(selected|checked)\b/i.test(String(row.className || ""));
  }

  function optionMatches(el, labels) {
    if (isAllTrailerOption(el)) return false;
    const got = canonicalTrailerLabel(optionLabel(el));
    return labels.some((label) => trailerAliases(label).includes(got));
  }

  function trailerClickTarget(el) {
    const row = el.closest('[role="option"], [class*="dallas-option-item"], [role="menuitemcheckbox"]') || el;
    return row.querySelector('input[type="checkbox"], input[type="radio"]') || row;
  }

  async function setTrailerCanonical(canonical, want) {
    let option = findTrailerOption(canonical);
    if (!option) return false;
    if (optionSelected(option) === want) return true;
    pointerClick(trailerClickTarget(option));
    await sleep(180);
    option = findTrailerOption(canonical);
    if (option && optionSelected(option) === want) return true;
    if (option && optionSelected(option) !== want) {
      pointerClick(trailerClickTarget(option));
      await sleep(180);
      option = findTrailerOption(canonical);
    }
    return Boolean(option && optionSelected(option) === want);
  }

  async function openTrailerPicker() {
    const control = trailerControl();
    if (!control) return false;
    if (trailerOptionNodes().length) return true;
    pointerClick(control);
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      if (trailerOptionNodes().length) return true;
      await sleep(150);
    }
    return trailerOptionNodes().length > 0;
  }

  async function closeTrailerPicker() {
    const apply = [...document.querySelectorAll("button, [role=button]")].find((el) => {
      if (!visible(el)) return false;
      if (!/^(apply|done|save)$/i.test((el.innerText || el.textContent || "").replace(/\s+/g, " ").trim())) return false;
      return Boolean(el.closest('[role="listbox"], [class*="Popover"], [class*="popover"], [class*="DallasSelect"]'));
    });
    if (apply) {
      pointerClick(apply);
      await sleep(200);
      return;
    }
    if (!trailerOptionNodes().length) return;
    const control = trailerControl();
    if (control) pointerClick(control);
    await sleep(200);
  }

  function trailerStuck(labels) {
    const text = trailerText();
    if (!labels.length) return true;
    if (!text || /select an option/i.test(text)) return false;
    if (labels[0] === "ALL") {
      const standardSeen = lastTrailerReport.seen.filter((label) => !isAllTrailerOption({ innerText: label, textContent: label }));
      return lastTrailerReport.selected.length > 0
        && (standardSeen.length === 0 || lastTrailerReport.selected.length >= standardSeen.length);
    }
    if (/\(\d+\)\s*trailer types/i.test(text)) {
      return lastTrailerReport.selected.length > 0
        && lastTrailerReport.selected.every((label) => optionMatches({ innerText: label, textContent: label }, labels));
    }
    const got = canonicalTrailerLabel(text);
    return labels.some((label) => trailerAliases(label).includes(got));
  }

  function trailerNote() {
    const seen = lastTrailerReport.seen.join(", ") || "none";
    const selected = lastTrailerReport.selected.join(", ") || "none";
    return `Trailer options seen: ${seen}. Trailer options selected: ${selected}.`;
  }

  async function pickTrailerTypes(filters) {
    const labels = trailerLabels(filters || {});
    lastTrailerReport = { seen: [], selected: [], wanted: labels.slice() };
    if (!labels.length) return true;
    if (!(await openTrailerPicker())) return false;
    let options = trailerOptionNodes();
    if (!options.length) return false;
    lastTrailerReport.seen = options.map(optionLabel);
    const initiallySelected = options.filter(optionSelected).map((el) => canonicalTrailerLabel(optionLabel(el)));

    if (labels[0] === "ALL") {
      const allOption = options.find(isAllTrailerOption);
      if (allOption) {
        await setTrailerCanonical(canonicalTrailerLabel(optionLabel(allOption)), true);
      } else {
        for (const option of options) {
          await setTrailerCanonical(canonicalTrailerLabel(optionLabel(option)), true);
        }
      }
    } else {
      const matching = options.filter((option) => optionMatches(option, labels));
      if (!matching.length) {
        lastTrailerReport.selected = options.filter(optionSelected).map(optionLabel);
        await closeTrailerPicker();
        return initiallySelected.length > 0;
      }
      for (const option of options) {
        const canonical = canonicalTrailerLabel(optionLabel(option));
        const current = findTrailerOption(canonical) || option;
        const selected = optionSelected(current);
        const want = optionMatches(current, labels);
        if (want && !selected) await setTrailerCanonical(canonical, true);
        else if (!want && selected) await setTrailerCanonical(canonical, false);
      }
    }

    options = trailerOptionNodes();
    let selected = options.filter(optionSelected);
    if (!selected.length) {
      const primary = labels[0] === "ALL"
        ? options.find((el) => !isAllTrailerOption(el))
        : options.find((el) => optionMatches(el, labels));
      if (primary) await setTrailerCanonical(canonicalTrailerLabel(optionLabel(primary)), true);
      else {
        for (const canonical of initiallySelected) await setTrailerCanonical(canonical, true);
      }
      options = trailerOptionNodes();
      selected = options.filter(optionSelected);
    }
    lastTrailerReport.selected = selected.map(optionLabel);
    const selectedOk = labels[0] === "ALL"
      ? selected.length > 0 && (options.some(isAllTrailerOption) ? selected.some(isAllTrailerOption) || selected.length === options.length : selected.length === options.filter((el) => !isAllTrailerOption(el)).length)
      : selected.some((option) => optionMatches(option, labels))
        && selected.every((option) => optionMatches(option, labels));
    await closeTrailerPicker();
    await sleep(200);
    return selectedOk && selected.length > 0;
  }

  async function waitForSearchForm() {
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      if (locationInput("origin") || trailerControl()) return true;
      await sleep(200);
    }
    return Boolean(locationInput("origin") || trailerControl());
  }

  function mergeDomContacts(loads, domLoads) {
    if (!loads.length || !domLoads.length) return loads;
    return loads.map((load) => {
      const match = domLoads.find((item) => item.sourceId && item.sourceId === load.sourceId)
        || (() => {
          const lane = domLoads.filter((item) => item.originCity === load.originCity && item.originState === load.originState && item.destCity === load.destCity && item.destState === load.destState);
          return lane.length === 1 ? lane[0] : null;
        })();
      if (!match) return load;
      return {
        ...load,
        broker: load.broker && load.broker !== "TruckSmarter posting" ? load.broker : (match.broker || load.broker),
        brokerEmail: load.brokerEmail || match.brokerEmail || "",
        brokerPhone: load.brokerPhone || match.brokerPhone || "",
        brokerMc: load.brokerMc || match.brokerMc || "",
        sourceUrl: /\/load\//i.test(load.sourceUrl || "") ? load.sourceUrl : (match.sourceUrl || load.sourceUrl),
      };
    });
  }

  function capturedLoads() {
    const network = loadsFromBodies(lastBodies);
    const dom = loadsFromDom();
    const base = network.length ? network : (cachedLoads.length ? cachedLoads : dom);
    const loads = mergeDomContacts(base, dom).map((load) => ({
      ...load,
      brokerEmail: load.brokerEmail || "",
      brokerPhone: load.brokerPhone || "",
    }));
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
    if (!locationInput("origin") && !trailerControl()) {
      clickNamed("edit search") || clickNamed("new search");
    }
    await waitForSearchForm();
    if (filters.origin && !(await pickLocation("origin", filters.origin))) {
      notes.push("Pickup city was not selected on TruckSmarter.");
    }
    if (filters.maxDeadhead && !(fillLabeled("dh-o", filters.maxDeadhead) || fillLabeled("origin radius", filters.maxDeadhead) || fillLabeled("pickup radius", filters.maxDeadhead) || fillLabeled("deadhead", filters.maxDeadhead))) {
      notes.push("DH-O stayed at the TruckSmarter default.");
    }
    if (filters.destination) {
      if (!(await pickLocation("destination", filters.destination))) notes.push("Delivery city was not selected on TruckSmarter.");
    } else {
      await pickLocation("destination", "");
    }
    if (filters.destination && filters.destDeadhead && !(fillLabeled("dh-d", filters.destDeadhead) || fillLabeled("destination radius", filters.destDeadhead) || fillLabeled("delivery radius", filters.destDeadhead))) {
      notes.push("DH-D stayed at the TruckSmarter default.");
    }
    if (!(await pickTrailerTypes(filters))) {
      notes.push("Trailer Type was not selected on TruckSmarter.");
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
    let sawDomAt = 0;
    let settledAt = 0;
    let lastBodyCount = lastBodies.length;
    let lastDomCount = 0;
    while (Date.now() < deadline) {
      const network = loadsFromBodies(lastBodies.slice(previousCount));
      const dom = loadsFromDom();
      if (network.length || dom.length) {
        if (dom.length && !sawDomAt) sawDomAt = Date.now();
        if (!settledAt || lastBodies.length !== lastBodyCount || dom.length !== lastDomCount) {
          lastBodyCount = lastBodies.length;
          lastDomCount = dom.length;
          settledAt = Date.now();
        }
        const quiet = Date.now() - settledAt >= 800;
        const domReady = !dom.length || (sawDomAt && Date.now() - sawDomAt >= 800);
        if (quiet && (network.length || (dom.length && domReady))) return;
      }
      await sleep(200);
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
    const pickupReady = !filters.origin || locationStuck("origin", placeQuery(filters.origin).city, placeQuery(filters.origin).state);
    const deliveryReady = !filters.destination || locationStuck("destination", placeQuery(filters.destination).city, placeQuery(filters.destination).state);
    const trailerReady = trailerStuck(trailerLabels(filters || {}));
    let searched = false;
    if (pickupReady && deliveryReady && trailerReady) {
      searched = clickSearch();
      if (!searched) notes.push("TruckSmarter Search was not found, so visible loads were read instead.");
    } else {
      notes.push("TruckSmarter Search was skipped until Pickup, Delivery, and Trailer Type were selected.");
    }
    await waitForLoads(0);
    const loads = capturedLoads();
    const trailerExtra = loads.length ? "" : trailerNote();
    if (!loads.length && trailerExtra) {
      lastCapture = { ...lastCapture, note: [lastCapture.note, trailerExtra].filter(Boolean).join(" ") };
    }
    const note = captureNote(loads, [notes.join(" "), trailerExtra].filter(Boolean).join(" "));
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
