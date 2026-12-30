(() => {
  const shared = globalThis.HaulDeskBoard;
  if (!shared || !shared.claim("hauldeskTsBoard")) return;
  document.documentElement.dataset.hauldeskTsBoard = shared.version;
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
      cachedLoads = parsed.filter((load) => shared.validLoad(load));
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
    const rate = shared.rateFromRow(row);
    const weight = num(row.weight) ?? num(row.weightLbs) ?? num(row.weight_lbs);
    const miles = num(row.miles) ?? num(row.distance) ?? num(row.loadedMiles) ?? num(row.tripMiles) ?? num(row.totalMiles);
    const length = num(row.length) ?? num(row.lengthFt) ?? num(row.trailerLength) ?? num(row.trailer_length);
    const rpm = shared.rpmFromRecord(row) ?? (rate && miles ? Math.round((rate / miles) * 100) / 100 : null);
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
        if (!load || !shared.validLoad(load)) continue;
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
    const tableRows = [...document.querySelectorAll("table tbody tr")].filter(visible).filter((card) => !shared.inChrome(card));
    const cards = (tableRows.length ? tableRows : [...document.querySelectorAll("[data-load-id], article, li, [role=row]")])
      .filter(visible)
      .filter((card) => !shared.inChrome(card))
      .map((card) => ({ card, text: (card.innerText || "").replace(/\s+/g, " ").trim() }))
      .filter((item) => shared.resultRowText(item.text) && pattern.test(item.text) && /,\s*[A-Z]{2}\b/.test(item.text))
      .sort((a, b) => a.text.length - b.text.length);
    for (const { card, text } of cards) {
      const match = text.match(pattern);
      if (!match) continue;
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
      const dateMatch = text.match(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:,\s*\d{4})?|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/i);
      const equipmentMatch = text.match(/\b(Van|Cargo Van|Flatbed|Reefer|Straight Box Truck|Conestoga|Container|Step Deck|Power Only|Tanker|Hotshot)\b/i);
      const brokerMatch = text.match(/\b(?:broker|company)\s*[:\-]\s*([^|\n]{2,60}?)(?=\s+(?:MC\b|DOT\b|Open load\b)|$)/i);
      const brokerName = brokerMatch
        ? brokerMatch[1].replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/ig, "").replace(/\s+/g, " ").trim()
        : brokerNameFromCard(card);
      const mailto = mailtoFrom(card);
      const tel = telFrom(card);
      const loadLink = [...card.querySelectorAll("a[href]")].map((link) => link.href).find((href) => /\/load\//i.test(href)) || "";
      const href = loadLink || ((card.querySelector("a[href]") && card.querySelector("a[href]").href) || location.href);
      const loadId = card.getAttribute("data-load-id") || ((href.match(/\/load\/([^/?#]+)/i) || [])[1] || "");
      const id = loadId || `${origin.city}-${origin.state}-${dest.city}-${dest.state}-${rateMatch ? rateMatch[1] : "na"}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const postedRate = postedFromText;
      const miles = milesMatch ? num(milesMatch[1]) : null;
      if (!shared.validLoad({
        originCity: origin.city,
        originState: origin.state,
        destCity: dest.city,
        destState: dest.state,
        postedRate,
        loadedMiles: miles,
        weightLbs: weightMatch ? num(weightMatch[1]) : null,
        pickupDate: dateMatch ? dateMatch[0] : "",
        broker: brokerName || "",
        brokerEmail: extractEmail(mailto, text),
        brokerPhone: tel || (phoneMatch ? phoneMatch[0] : ""),
        brokerMc: mcMatch ? mcMatch[1] : "",
        equipment: equipmentMatch ? equipmentMatch[1] : "",
      })) continue;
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
        loadedRpm: rpmFromText ?? (rpmMatch ? num(rpmMatch[1]) : postedRate && miles ? Math.round((postedRate / miles) * 100) / 100 : null),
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

  function brokerNameFromCard(card) {
    if (!card) return "";
    const row = card.matches("tr") ? card : card.closest("tr");
    if (row) {
      const table = row.closest("table");
      const headers = table ? [...table.querySelectorAll("th")].map((th) => (th.innerText || th.textContent || "").replace(/\s+/g, " ").trim()) : [];
      const brokerIndex = headers.findIndex((header) => /^broker$/i.test(header));
      const cell = brokerIndex >= 0 ? row.children[brokerIndex] : [...row.children].find((item) => item.querySelector("img[alt]"));
      const logo = cell && cell.querySelector("img[alt]");
      const alt = logo ? String(logo.getAttribute("alt") || "").replace(/\s+/g, " ").trim() : "";
      if (alt && !/^(logo|icon|avatar|profile|trucksmarter)$/i.test(alt)) return alt;
      const cellText = cell ? (cell.innerText || "").replace(/\s+/g, " ").trim() : "";
      if (cellText) return cellText;
    }
    const brokerCell = [...card.querySelectorAll("td, [role='cell'], [class*='broker'], [class*='Broker']")]
      .find((cell) => /broker/i.test(`${cell.getAttribute("data-label") || ""} ${cell.className || ""}`) && cell.querySelector("img[alt]"));
    const logo = (brokerCell || card).querySelector("img[alt]");
    const alt = logo ? String(logo.getAttribute("alt") || "").replace(/\s+/g, " ").trim() : "";
    if (alt && !/^(logo|icon|avatar|profile|trucksmarter)$/i.test(alt)) return alt;
    return "";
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

  async function fillLabeled(label, value) {
    if (value == null || value === "") return false;
    const input = fieldNear(label);
    if (!input) return false;
    if (String(input.value || "").trim() === String(value).trim()) return true;
    const root = input.closest("label, div, section, form") || input.parentElement;
    if (root) await shared.clearFieldChips(root, sleep);
    const clear = root && [...root.querySelectorAll("button, [role=button]")].find((el) => visible(el) && /clear|remove|×/i.test(`${el.getAttribute("aria-label") || ""} ${el.innerText || ""}`));
    if (clear) {
      pointerClick(clear);
      await sleep(120);
    }
    input.focus();
    shared.clearInputValue(input);
    if (input.value) shared.clearInputValue(input);
    if (input.value) return false;
    setNativeValue(input, String(value));
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: String(value), inputType: "insertText" }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.dispatchEvent(new Event("blur", { bubbles: true }));
    return String(input.value || "") === String(value) || Boolean(input.value);
  }

  function clickNamed(label) {
    const button = controls().find((el) => visible(el) && new RegExp(label, "i").test(controlLabel(el)));
    if (!button) return false;
    button.click();
    return true;
  }

  function clickSearch() {
    const exact = document.querySelector("[class*='LoadBoardSearchForm_submitButtonContainer'] button[type='submit'], form[class*='LoadBoardSearchForm'] button[type='submit']");
    if (exact && visible(exact)) {
      pointerClick(exact);
      return true;
    }
    const button = [...document.querySelectorAll("button, [role=button]")].find((el) => {
      if (!visible(el)) return false;
      const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
      const label = `${text} ${el.getAttribute("aria-label") || ""}`.trim();
      return /^(search|search loads|find loads|refresh)$/i.test(text) || /^refresh$/i.test(label);
    });
    if (!button) return clickNamed("refresh") || clickNamed("search loads") || clickNamed("find loads");
    pointerClick(button);
    return true;
  }

  function pointerClick(el) {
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

  function pressKey(target, key) {
    if (!target) return;
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    target.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
  }

  async function typeInto(input, value) {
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
      if (document.visibilityState === "visible") await sleep(20);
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
    const labelClass = which === "origin" ? "LoadBoardSearchForm_pickup" : "LoadBoardSearchForm_delivery";
    const label = document.querySelector(`label[class*="${labelClass}"], [class*="${labelClass}"]`);
    const scoped = label && [...label.querySelectorAll(`input[name="${name}"][role="combobox"], input[name="${name}"]`)].find((el) => visible(el) && !el.disabled);
    if (scoped) return scoped;
    const named = [...document.querySelectorAll(`input[name="${name}"][role="combobox"], input[name="${name}"]`)].find((el) => visible(el) && !el.disabled);
    if (named) return named;
    const words = which === "origin"
      ? /pickup location|pickup|\borigin\b|\bfrom\b/i
      : /delivery location|delivery|destination|drop-?off|going to|unload|\bto\b/i;
    const other = which === "origin" ? "deliveryLocations" : "pickupLocations";
    const labeled = [...document.querySelectorAll("input, textarea")].find((el) => {
      if (!visible(el) || el.disabled || el.getAttribute("name") === other) return false;
      const blob = `${el.placeholder || ""} ${el.getAttribute("aria-label") || ""} ${el.name || ""} ${(el.parentElement && el.parentElement.innerText) || ""}`;
      return words.test(blob);
    });
    if (labeled) return labeled;
    const fieldLabel = which === "origin" ? "pickup" : "delivery";
    const near = fieldNear(fieldLabel) || fieldNear(which === "origin" ? "origin" : "destination") || fieldNear(which === "origin" ? "pickup location" : "delivery location");
    if (near && near.getAttribute("name") === other) return null;
    return near;
  }

  function locationListboxOpen(which) {
    const input = locationInput(which);
    if (input && input.getAttribute("aria-expanded") === "true") return true;
    const id = input && input.getAttribute("aria-controls");
    const list = id ? document.getElementById(id) : null;
    return Boolean(list && visible(list));
  }

  function locationMenuOpen() {
    if (locationListboxOpen("origin") || locationListboxOpen("destination")) return true;
    return [...document.querySelectorAll('[role="listbox"], [role="option"], [class*="dallas-option-item"], [class*="DallasComboboxPopover"]')].some((el) => {
      if (!visible(el)) return false;
      const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ");
      if (/trailer type|\([A-Z0-9]+\)\s*(dry van|reefer|flatbed|box truck)/i.test(text)) return false;
      return /search supports cities/i.test(text) || Boolean(el.closest('[class*="LoadBoardMultiLocation"], [class*="DallasComboboxPopover"], [class*="Popover"], [class*="popover"]'));
    });
  }

  function locationEditorOpen() {
    const tabs = [...document.querySelectorAll('[role="tab"], button')].filter((el) => visible(el) && /^(pickup|delivery|drop-?off)$/i.test((el.innerText || el.textContent || "").replace(/\s+/g, " ").trim()));
    if (tabs.some((el) => /^pickup$/i.test((el.innerText || "").trim())) && tabs.some((el) => /^(delivery|drop-?off)$/i.test((el.innerText || "").trim()))) return true;
    if (locationMenuOpen()) return true;
    return [...document.querySelectorAll('input[name="pickupLocations"], input[name="deliveryLocations"]')].some((el) => visible(el) && Boolean(el.closest('[role="dialog"], [class*="Popover"], [class*="popover"], [class*="DallasSelectPopover"]')));
  }

  async function switchLocationTab(which) {
    const wanted = which === "origin" ? /^(pickup|origin|from)$/i : /^(delivery|destination|drop-?off|dropoff)$/i;
    const tab = [...document.querySelectorAll('[role="tab"], button, [role="button"]')].find((el) => visible(el) && wanted.test((el.innerText || el.textContent || "").replace(/\s+/g, " ").trim()));
    if (!tab) return;
    const selected = tab.getAttribute("aria-selected") === "true" || /\b(selected|active|Mui-selected)\b/i.test(String(tab.className || ""));
    if (selected) return;
    pointerClick(tab);
    await sleep(250);
  }

  function askCloseEditor() {
    const requestId = `ts-close-${Date.now()}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        window.removeEventListener("message", onMessage);
        resolve(null);
      }, 5000);
      function onMessage(event) {
        if (event.source !== window || !event.data || event.data.source !== "hauldesk-ts-page") return;
        if (event.data.type !== "TS_CLOSE_PLACE_RESULT" || event.data.requestId !== requestId) return;
        window.clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        resolve(event.data);
      }
      window.addEventListener("message", onMessage);
      window.postMessage({
        source: "hauldesk-ts-replay",
        hookVersion: "1.0.16",
        type: "TS_CLOSE_PLACE",
        requestId,
      }, window.location.origin);
    });
  }

  async function closeLocationEditor() {
    const hooked = await askCloseEditor();
    if (hooked && hooked.ok && !locationEditorOpen()) return true;
    const deadline = Date.now() + 3500;
    while (Date.now() < deadline && locationEditorOpen()) {
      const popover = [...document.querySelectorAll('[role="dialog"], [class*="Popover"], [class*="popover"], [class*="DallasSelectPopover"], [class*="LoadBoardMultiLocation"]')].find((el) => visible(el));
      const scope = popover || document;
      const apply = [...scope.querySelectorAll("button, [role=button]")].find((el) => visible(el) && /^(apply|done|save|update)$/i.test((el.innerText || el.textContent || "").replace(/\s+/g, " ").trim()));
      if (apply) pointerClick(apply);
      else {
        const neutral = [...document.querySelectorAll("h1, h2, header")].find((el) => visible(el) && !el.closest('[role="dialog"], [class*="Popover"], [class*="popover"]'));
        if (neutral) pointerClick(neutral);
        pressKey(document.activeElement || document.body, "Escape");
      }
      await sleep(200);
    }
    return !locationEditorOpen();
  }

  function locationRoot(which) {
    const input = locationInput(which);
    if (!input) return null;
    const labelClass = which === "origin" ? "LoadBoardSearchForm_pickup" : "LoadBoardSearchForm_delivery";
    return input.closest(`[class*='${labelClass}'], [class*='LoadBoardMultiLocationCombobox'], label`)
      || input.parentElement?.parentElement
      || input.parentElement;
  }

  function locationText(which) {
    const root = locationRoot(which);
    const input = locationInput(which);
    return `${root ? root.innerText || root.textContent || "" : ""} ${input && input.value ? input.value : ""}`.replace(/\s+/g, " ").trim();
  }

  function locationChipPresent(which) {
    const root = locationRoot(which);
    if (!root) return false;
    const text = (root.innerText || root.textContent || "");
    return /[×•]/.test(text) || Boolean(root.querySelector("[class*='chip'], [class*='Chip'], [class*='removeTagButton'], span[class*='DallasText'], [aria-label*='Remove'], [aria-label*='remove']"));
  }

  function locationStuck(which, city, state) {
    const text = locationText(which).toLowerCase();
    if (!city) return !text || /anywhere|delivery|pickup/i.test(text);
    const stateName = { IL: "illinois", GA: "georgia", TX: "texas", CA: "california", FL: "florida", NY: "new york", OH: "ohio", PA: "pennsylvania" }[String(state || "").toUpperCase()] || "";
    return Boolean(text.includes(city.toLowerCase()) && (!state || text.includes(state.toLowerCase()) || (stateName && text.includes(stateName))));
  }

  function locationSelectedText(which) {
    const root = locationRoot(which);
    const input = locationInput(which);
    if (!root) return "";
    const stack = root.querySelector("[class*='LoadBoardMultiLocationCombobox_InternalUseOnly_stack'], [class*='InternalUseOnly_stack']") || root;
    const bits = [];
    const nodes = [...stack.querySelectorAll("span, [data-selected], [class*='chip'], [class*='Chip'], [class*='tag'], [class*='Tag']")];
    for (const node of nodes) {
      if (input && (node === input || node.contains(input) || input.contains(node))) continue;
      if (input && (input.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      const text = (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim();
      if (!text || /^(pickup|delivery|origin|destination)\b/i.test(text)) continue;
      if (!/,\s*[A-Z]{2}\b/i.test(text)) continue;
      if (bits.some((bit) => bit.includes(text) || text.includes(bit))) continue;
      bits.push(text);
    }
    if (!bits.length && input) {
      let sibling = input.previousElementSibling;
      while (sibling) {
        const text = (sibling.innerText || sibling.textContent || "").replace(/\s+/g, " ").trim();
        if (/,\s*[A-Z]{2}\b/i.test(text)) bits.push(text);
        sibling = sibling.previousElementSibling;
      }
    }
    return bits.join(" ");
  }

  function locationMatches(text, city, state) {
    const value = String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
    const cityName = String(city || "").toLowerCase();
    if (!cityName || !value.includes(cityName)) return false;
    if (!state) return true;
    const code = String(state).toLowerCase();
    const stateName = { il: "illinois", ga: "georgia", tx: "texas", ca: "california", fl: "florida", ny: "new york", oh: "ohio", pa: "pennsylvania", mi: "michigan" }[code] || "";
    return new RegExp(`\\b${code}\\b`).test(value) || (stateName && value.includes(stateName));
  }

  function locationClean(which, city, state) {
    const selected = locationSelectedText(which);
    const cities = selected.match(/[A-Za-z][A-Za-z .'-]*,\s*[A-Z]{2}\b/g) || [];
    if (cities.length > 1) return false;
    if (selected) return locationMatches(selected, city, state);
    return false;
  }

  let lastPlaceReason = "";

  function askTs(type, resultType, payload) {
    const requestId = `ts-${type}-${Date.now()}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        window.removeEventListener("message", onMessage);
        resolve(null);
      }, 12000);
      function onMessage(event) {
        if (event.source !== window || !event.data || event.data.source !== "hauldesk-ts-page") return;
        if (event.data.type !== resultType || event.data.requestId !== requestId) return;
        window.clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        resolve(event.data);
      }
      window.addEventListener("message", onMessage);
      window.postMessage({
        source: "hauldesk-ts-replay",
        hookVersion: "1.0.16",
        type,
        requestId,
        ...(payload || {}),
      }, window.location.origin);
    });
  }

  function askPlace(which, value) {
    const requestId = `ts-place-${which}-${Date.now()}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        window.removeEventListener("message", onMessage);
        resolve(null);
      }, 12000);
      function onMessage(event) {
        if (event.source !== window || !event.data || event.data.source !== "hauldesk-ts-page") return;
        if (event.data.type !== "TS_FILL_PLACE_RESULT" || event.data.requestId !== requestId) return;
        window.clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        resolve(event.data);
      }
      window.addEventListener("message", onMessage);
      window.postMessage({
        source: "hauldesk-ts-replay",
        hookVersion: "1.0.16",
        type: "TS_FILL_PLACE",
        requestId,
        which,
        value,
      }, window.location.origin);
    });
  }

  async function clearLocation(which) {
    let input = locationInput(which);
    if (input) {
      pointerClick(input);
      input.focus();
      await sleep(160);
    }
    const root = locationRoot(which);
    for (let step = 0; step < 8; step += 1) {
      const remove = root && [...root.querySelectorAll("button[class*='removeTagButton'], button[aria-label*='Remove'], button[aria-label*='remove']")].find((el) => visible(el));
      if (!remove) break;
      pointerClick(remove);
      await sleep(120);
    }
    if (root) await shared.clearFieldChips(root, sleep);
    input = locationInput(which) || input;
    if (!input) return;
    input.focus();
    shared.clearInputValue(input);
    pressKey(input, "Backspace");
    await sleep(80);
    pressKey(input, "Backspace");
    pressKey(input, "Delete");
    await sleep(150);
    input = locationInput(which) || input;
    if (input && input.value) shared.clearInputValue(input);
  }

  async function clearStrayLocationText(which) {
    const input = locationInput(which);
    if (!input || !String(input.value || "").trim()) return;
    if (!locationChipPresent(which)) return;
    shared.clearInputValue(input);
    pressKey(input, "Escape");
    input.blur();
    await sleep(120);
  }

  function suggestionScore(text, city, state) {
    const value = String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
    const cityName = city.toLowerCase();
    const stateCode = state.toLowerCase();
    if (!value || /search supports|anywhere|city$|^state$|^zone/.test(value)) return -1;
    const stateName = { il: "illinois", ga: "georgia", tx: "texas", ca: "california", fl: "florida", ny: "new york" }[stateCode] || "";
    const stateHit = !stateCode || new RegExp(`\\b${stateCode}\\b`).test(value) || value.includes(stateCode) || (stateName && value.includes(stateName));
    if (value.startsWith(cityName) && stateHit) return 3;
    if (value.includes(cityName) && stateHit) return 2;
    if (value.includes(cityName)) return 1;
    return -1;
  }

  function suggestionNodes(which) {
    const input = which ? locationInput(which) : null;
    const listId = input && input.getAttribute("aria-controls");
    const list = listId ? document.getElementById(listId) : null;
    const scope = list || document;
    const nodes = [
      ...scope.querySelectorAll('[role="option"], [class*="dallas-option-item"], [role="listbox"] [role="option"]'),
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

  async function waitForSuggestion(city, state, which) {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const ranked = suggestionNodes(which)
        .map((el) => ({ el, score: suggestionScore(el.innerText || el.textContent || "", city, state) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score);
      if (ranked[0]) return ranked[0].el;
      await sleep(150);
    }
    return null;
  }

  async function pickLocation(which, value) {
    lastPlaceReason = "";
    if (!value) {
      if (which === "destination") {
        await clearLocation(which);
        const leftover = locationText(which).toLowerCase();
        return !/[a-z]{2,}/i.test(leftover.replace(/delivery|anywhere|pickup|remove|clear/gi, ""));
      }
      return false;
    }
    const query = placeQuery(value);
    if (!query.city) {
      lastPlaceReason = which === "origin" ? "no Origin input found" : "no Destination input found";
      return false;
    }
    const hooked = await askPlace(which, value);
    if (hooked && hooked.ok) {
      if (locationClean(which, query.city, query.state)) return true;
    }
    if (hooked && hooked.reason) lastPlaceReason = String(hooked.reason);
    await switchLocationTab(which);
    if (locationClean(which, query.city, query.state)) return true;
    if (locationClean(which, query.city, query.state)) return true;
    let input = locationInput(which);
    if (!input) {
      const triggerWords = which === "origin" ? /pickup location|pickup|\borigin\b|\bfrom\b/i : /delivery location|delivery|destination|drop-?off|\bto\b/i;
      const trigger = [...document.querySelectorAll('button, [role="button"], [role="combobox"]')].find((el) => visible(el) && triggerWords.test(controlLabel(el)));
      if (trigger) {
        pointerClick(trigger);
        await sleep(300);
        await switchLocationTab(which);
        input = locationInput(which);
      }
    }
    if (!input) {
      lastPlaceReason = lastPlaceReason || (which === "origin" ? "no Origin input found" : "no Destination input found");
      return false;
    }
    if (which === "destination" && input.getAttribute("name") === "pickupLocations") {
      lastPlaceReason = "Destination stayed on the Pickup input";
      return false;
    }
    if (locationClean(which, query.city, query.state)) return true;
    await clearLocation(which);
    input = locationInput(which) || input;
    if (!input || input.value) {
      lastPlaceReason = `${which === "origin" ? "Origin" : "Destination"} input did not clear before typing`;
      return false;
    }
    await typeInto(input, query.typed);
    const match = await waitForSuggestion(query.city, query.state, which);
    if (match) pointerClick(match);
    await sleep(350);
    if (!locationStuck(which, query.city, query.state)) {
      input = locationInput(which) || input;
      pressKey(input, "ArrowDown");
      await sleep(200);
      pressKey(input, "Enter");
      await sleep(300);
    }
    pressKey(locationInput(which) || document.body, "Escape");
    await sleep(120);
    const stuck = locationClean(which, query.city, query.state);
    if (!stuck && !lastPlaceReason) {
      const optionsOpen = Boolean(document.querySelector('[role="option"], [role="listbox"], .pac-item, [class*="dallas-option-item"]'));
      lastPlaceReason = optionsOpen ? `dropdown options did not match "${query.typed}"` : "no dropdown options appeared after typing";
    }
    return stuck;
  }

  const TS_TRAILER_OPTIONS = [
    "(V) Dry Van",
    "(R) Reefer",
    "(F) Flatbed",
    "(PO) Power Only",
    "(SD) Step Deck",
    "(N) Conestoga",
    "(C) Container",
    "(SB) Box Truck",
    "(CV) Cargo Van",
    "(RGN) Gooseneck",
  ];

  const TS_TRAILER_LABELS = {
    V: ["(V) Dry Van"],
    F: ["(F) Flatbed"],
    R: ["(R) Reefer"],
    S: ["(V) Dry Van", "(CV) Cargo Van"],
    SB: ["(SB) Box Truck"],
    N: ["(N) Conestoga"],
    C: ["(C) Container"],
    D: ["(SD) Step Deck"],
    SD: ["(SD) Step Deck"],
    K: ["(RGN) Gooseneck"],
    RGN: ["(RGN) Gooseneck"],
    CV: ["(CV) Cargo Van"],
    O: ["(PO) Power Only"],
    PO: ["(PO) Power Only"],
  };

  function trailerLabels(filters) {
    if (filters.equipmentAll) return ["ALL"];
    const rawEquipment = String(filters.equipment || "");
    const codes = rawEquipment
      .split(/[,\s|+]+/)
      .map((part) => part.trim().toUpperCase())
      .filter(Boolean);
    const labels = [];
    if (/power only/i.test(rawEquipment) && !labels.includes("(PO) Power Only")) labels.push("(PO) Power Only");
    for (const code of codes) {
      for (const label of TS_TRAILER_LABELS[code] || []) {
        if (!labels.includes(label)) labels.push(label);
      }
      const named = TS_TRAILER_OPTIONS.find((label) => label.toUpperCase() === code || label.replace(/^\([^)]+\)\s*/, "").toUpperCase() === code);
      if (named && !labels.includes(named)) labels.push(named);
    }
    if (!labels.length && Array.isArray(filters.truckerToolsEquipment)) {
      for (const raw of filters.truckerToolsEquipment) {
        const text = String(raw || "");
        if (/box truck|straight/i.test(text)) labels.push("(SB) Box Truck");
        else if (/reefer/i.test(text)) labels.push("(R) Reefer");
        else if (/flatbed/i.test(text)) labels.push("(F) Flatbed");
        else if (/step deck/i.test(text)) labels.push("(SD) Step Deck");
        else if (/conestoga/i.test(text)) labels.push("(N) Conestoga");
        else if (/power only/i.test(text)) labels.push("(PO) Power Only");
        else if (/container/i.test(text)) labels.push("(C) Container");
        else if (/cargo van/i.test(text)) labels.push("(CV) Cargo Van");
        else if (/gooseneck/i.test(text)) labels.push("(RGN) Gooseneck");
        else if (/van/i.test(text)) labels.push("(V) Dry Van");
      }
    }
    return labels;
  }

  function trailerClearControl(el) {
    if (!el) return false;
    const label = `${el.getAttribute("aria-label") || ""} ${(el.innerText || el.textContent || "")}`.replace(/\s+/g, " ").trim();
    return /clear value|clear selection|^clear$/i.test(label) || /^[×x]$/i.test((el.innerText || el.textContent || "").replace(/\s+/g, " ").trim());
  }

  function trailerControl() {
    const button = [...document.querySelectorAll('button[role="combobox"][data-name="trailerTypes"], button[data-name="trailerTypes"]')].find((el) => visible(el) && !trailerClearControl(el));
    if (button) return button;
    const named = [...document.querySelectorAll('[data-name="trailerTypes"]')].find((el) => visible(el) && el.tagName !== "SELECT" && !trailerClearControl(el));
    if (named) {
      const clickable = named.closest('button[role="combobox"], [role="combobox"], button, [role="button"]') || named;
      if (clickable.tagName !== "SELECT" && !trailerClearControl(clickable)) return clickable;
    }
    const labeled = [...document.querySelectorAll("label, span, div, p, legend")].find((el) => visible(el) && /^\s*trailer types?\s*\*?\s*$/i.test((el.innerText || "").replace(/\s+/g, " ").trim()));
    if (labeled) {
      let root = labeled.parentElement;
      while (root && root !== document.body) {
        const text = (root.innerText || "").replace(/\s+/g, " ");
        if (/trailer type/i.test(text) && text.length < 400) break;
        root = root.parentElement;
      }
      root = root || labeled.closest("label, div, section, form") || labeled.parentElement;
      const combo = root && [...root.querySelectorAll('[role="combobox"], [aria-haspopup]')].find((el) => visible(el) && !trailerClearControl(el));
      if (combo) return combo;
      const control = root && [...root.querySelectorAll('[role="combobox"], button, [aria-haspopup], [role="button"]')].find((el) => visible(el) && !trailerClearControl(el));
      if (control) return control;
    }
    return [...document.querySelectorAll('[role="combobox"], button')].find((el) => visible(el) && !trailerClearControl(el) && /trailer type/i.test(controlLabel(el))) || null;
  }

  function trailerFieldRoot() {
    const control = trailerControl();
    if (!control) return null;
    let node = control.parentElement;
    while (node && node !== document.body) {
      const text = (node.innerText || node.textContent || "").replace(/\s+/g, " ");
      if (/trailer type/i.test(text) && !/pickup date/i.test(text)) return node;
      node = node.parentElement;
    }
    return control.closest("label") || control.parentElement;
  }

  function trailerText() {
    const control = trailerControl();
    if (!control) return "";
    return (control.innerText || control.textContent || "")
      .replace(/×/g, " ")
      .replace(/(^|\s)x(\s|$)/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function trailerSelectionCount(text) {
    const value = String(text || trailerText()).replace(/\s+/g, " ").trim();
    if (!value || /select an option/i.test(value)) return 0;
    const many = value.match(/^\((\d+)\)\s*trailer types$/i);
    if (many) return Number(many[1]);
    if (TS_TRAILER_OPTIONS.includes(value)) return 1;
    return value ? 1 : 0;
  }

  function trailerDisplayMatches(labels) {
    const text = trailerText();
    if (!labels.length) return true;
    if (!text || /select an option/i.test(text)) return false;
    if (labels[0] === "ALL") return trailerSelectionCount(text) >= TS_TRAILER_OPTIONS.length || /^\(10\)\s*trailer types$/i.test(text);
    if (labels.length === 1) return text === labels[0] || text.includes(labels[0]);
    return new RegExp(`^\\(${labels.length}\\)\\s*trailer types$`, "i").test(text);
  }

  function trailerLabelNode(label) {
    const spans = [...document.querySelectorAll('span[class*="DallasText_root"], span')];
    return spans.find((el) => visible(el) && (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim() === label && !trailerControl()?.contains(el)) || null;
  }

  function trailerOptionRow(span) {
    if (!span) return null;
    return span.closest('[role="option"], [class*="dallas-option-item"], [role="menuitemcheckbox"]')
      || span.parentElement?.parentElement
      || span.parentElement
      || span;
  }

  function visibleTrailerLabels() {
    return TS_TRAILER_OPTIONS.filter((label) => Boolean(trailerLabelNode(label)));
  }

  function trailerClearButton() {
    const root = trailerFieldRoot();
    if (!root) return null;
    return [...root.querySelectorAll('button, [role="button"]')].find((el) => {
      if (!visible(el)) return false;
      const label = `${el.getAttribute("aria-label") || ""} ${(el.innerText || el.textContent || "")}`.replace(/\s+/g, " ").trim();
      return /clear value/i.test(label) || /^[×x]$/i.test((el.innerText || el.textContent || "").replace(/\s+/g, " ").trim());
    }) || null;
  }

  async function clearTrailerSelection() {
    if (trailerSelectionCount() === 0) return true;
    const button = trailerClearButton();
    if (!button) return false;
    pointerClick(button);
    await sleep(250);
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      if (trailerSelectionCount() === 0) return true;
      await sleep(100);
    }
    return trailerSelectionCount() === 0;
  }

  async function openTrailerPicker() {
    if (visibleTrailerLabels().length) return true;
    const control = trailerControl();
    if (!control) return false;
    pointerClick(control);
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      if (visibleTrailerLabels().length) return true;
      await sleep(150);
    }
    const expand = [...document.querySelectorAll('button[aria-label="Expand more"]')].find((el) => visible(el) && (!control.parentElement || control.parentElement.contains(el) || (control.closest("[class*='LoadBoardSearchForm_trailerTypes'], label") || document).contains(el)));
    if (expand) pointerClick(expand);
    else pointerClick(control);
    const retry = Date.now() + 1500;
    while (Date.now() < retry) {
      if (visibleTrailerLabels().length) return true;
      await sleep(150);
    }
    return visibleTrailerLabels().length > 0;
  }

  async function closeTrailerPicker() {
    if (!visibleTrailerLabels().length) return;
    const header = [...document.querySelectorAll("label, span, div, p, legend")].find((el) => visible(el) && /^\s*trailer types?\s*\*?\s*$/i.test((el.innerText || "").replace(/\s+/g, " ").trim()));
    if (header) pointerClick(header);
    else pressKey(document.body, "Escape");
    await sleep(200);
    if (visibleTrailerLabels().length) {
      pressKey(document.body, "Escape");
      await sleep(150);
    }
  }

  function trailerAdvanced(beforeText, beforeCount, label) {
    const text = trailerText();
    const count = trailerSelectionCount(text);
    if (count > beforeCount) return true;
    if (beforeCount === 0 && (text === label || count === 1)) return true;
    return text !== beforeText && count > 0;
  }

  async function selectTrailerLabel(label) {
    if (!(await openTrailerPicker())) return false;
    const beforeText = trailerText();
    const beforeCount = trailerSelectionCount(beforeText);
    const span = trailerLabelNode(label);
    if (!span) return false;
    const row = trailerOptionRow(span);
    pointerClick(row);
    await sleep(180);
    if (trailerAdvanced(beforeText, beforeCount, label)) return true;
    const icon = row && (row.querySelector("svg") || row.querySelector('[class*="checkbox"], [class*="Checkbox"], [class*="addOnEnd"]'));
    if (icon) pointerClick(icon);
    await sleep(180);
    return trailerAdvanced(beforeText, beforeCount, label);
  }

  function trailerStuck(labels) {
    if (!labels.length) return true;
    if (trailerDisplayMatches(labels)) return true;
    if (labels[0] === "ALL") return lastTrailerReport.selected.length >= TS_TRAILER_OPTIONS.length;
    return lastTrailerReport.selected.length === labels.length
      && labels.every((label) => lastTrailerReport.selected.includes(label));
  }

  let lastTrailerReason = "";

  function trailerNote() {
    const seen = lastTrailerReport.seen.join(", ") || "none";
    const selected = lastTrailerReport.selected.join(", ") || "none";
    return `Trailer options seen: ${seen}. Trailer options selected: ${selected}.`;
  }

  function askTrailer(labels) {
    const requestId = `ts-trailer-${Date.now()}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        window.removeEventListener("message", onMessage);
        resolve(null);
      }, 12000);
      function onMessage(event) {
        if (event.source !== window || !event.data || event.data.source !== "hauldesk-ts-page") return;
        if (event.data.type !== "TS_SET_TRAILER_RESULT" || event.data.requestId !== requestId) return;
        window.clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        resolve(event.data);
      }
      window.addEventListener("message", onMessage);
      window.postMessage({
        source: "hauldesk-ts-replay",
        hookVersion: "1.0.16",
        type: "TS_SET_TRAILER",
        requestId,
        labels: labels || [],
      }, window.location.origin);
    });
  }

  function trailerFailReason() {
    if (lastTrailerReason) return lastTrailerReason;
    if (!trailerControl()) return "no trigger found";
    if (!visibleTrailerLabels().length && !trailerDisplayMatches(lastTrailerReport.wanted || [])) return "menu did not open";
    const seen = lastTrailerReport.seen.join(", ") || visibleTrailerLabels().join(", ") || "none";
    return `option not found; saw: ${seen}`;
  }

  async function pickTrailerTypes(filters) {
    const labels = trailerLabels(filters || {});
    lastTrailerReport = { seen: [], selected: [], wanted: labels.slice() };
    lastTrailerReason = "";
    if (!labels.length) return true;
    if (trailerDisplayMatches(labels)) {
      lastTrailerReport.seen = labels[0] === "ALL" ? TS_TRAILER_OPTIONS.slice() : labels.slice();
      lastTrailerReport.selected = labels[0] === "ALL" ? TS_TRAILER_OPTIONS.slice() : labels.slice();
      return true;
    }
    if ((locationEditorOpen() || locationMenuOpen() || locationListboxOpen("origin") || locationListboxOpen("destination")) && !(await closeLocationEditor())) return false;
    if (locationListboxOpen("origin") || locationListboxOpen("destination")) {
      lastTrailerReason = "location listbox stayed open";
      return false;
    }
    if (trailerDisplayMatches(labels)) {
      lastTrailerReport.seen = labels[0] === "ALL" ? TS_TRAILER_OPTIONS.slice() : labels.slice();
      lastTrailerReport.selected = labels[0] === "ALL" ? TS_TRAILER_OPTIONS.slice() : labels.slice();
      return true;
    }
    const hooked = await askTrailer(labels);
    if (hooked && hooked.ok) {
      lastTrailerReport.seen = Array.isArray(hooked.seen) && hooked.seen.length ? hooked.seen : labels.slice();
      lastTrailerReport.selected = labels[0] === "ALL" ? (lastTrailerReport.seen.length ? lastTrailerReport.seen : labels.slice()) : labels.slice();
      if (trailerDisplayMatches(labels) || trailerStuck(labels)) return true;
    }
    if (hooked && hooked.reason) lastTrailerReason = String(hooked.reason);
    if (trailerDisplayMatches(labels)) {
      lastTrailerReport.selected = labels[0] === "ALL" ? TS_TRAILER_OPTIONS.slice() : labels.slice();
      return true;
    }

    const cleared = await clearTrailerSelection();
    if (!cleared && trailerSelectionCount() > 0 && labels.length === 1 && trailerText() === labels[0]) {
      lastTrailerReport.selected = [labels[0]];
      return true;
    }
    if (!(await openTrailerPicker())) {
      lastTrailerReport.selected = trailerText() && !/select an option/i.test(trailerText()) ? [trailerText()] : [];
      if (trailerDisplayMatches(labels)) return true;
      lastTrailerReason = trailerControl() ? "menu did not open" : "no trigger found";
      return false;
    }
    lastTrailerReport.seen = visibleTrailerLabels();
    const wanted = labels[0] === "ALL" ? (lastTrailerReport.seen.length ? lastTrailerReport.seen : TS_TRAILER_OPTIONS.slice()) : labels;
    for (const label of wanted) {
      await selectTrailerLabel(label);
    }
    if (trailerSelectionCount() === 0) {
      const primary = labels[0] === "ALL" ? TS_TRAILER_OPTIONS[0] : labels[0];
      await selectTrailerLabel(primary);
    }
    const text = trailerText();
    lastTrailerReport.selected = labels[0] === "ALL" && trailerSelectionCount(text) >= wanted.length
      ? wanted.slice()
      : labels.length === 1 && (text === labels[0] || text.includes(labels[0]))
        ? [labels[0]]
        : trailerSelectionCount(text) === labels.length
          ? labels.slice()
          : text && !/select an option/i.test(text) ? [text] : [];
    const ok = trailerDisplayMatches(labels) || (trailerSelectionCount() > 0 && labels[0] !== "ALL" && labels.length === 1 && (text === labels[0] || text.includes(labels[0])));
    await closeTrailerPicker();
    await sleep(150);
    if (trailerSelectionCount() === 0) {
      lastTrailerReason = lastTrailerReason || (lastTrailerReport.seen.length ? `option not found; saw: ${lastTrailerReport.seen.join(", ")}` : "menu did not open");
      return false;
    }
    if (ok || trailerDisplayMatches(labels)) return true;
    lastTrailerReason = lastTrailerReason || `option not found; saw: ${(lastTrailerReport.seen.join(", ") || trailerText() || "none")}`;
    return false;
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
      const postedRate = load.postedRate || match.postedRate || null;
      const loadedMiles = load.loadedMiles || match.loadedMiles || null;
      return {
        ...load,
        postedRate,
        loadedMiles,
        loadedRpm: load.loadedRpm || match.loadedRpm || (postedRate && loadedMiles ? Math.round((postedRate / loadedMiles) * 100) / 100 : null),
        rateNote: postedRate ? "Posted" : load.rateNote,
        broker: load.broker && load.broker !== "TruckSmarter posting" ? load.broker : (match.broker || load.broker),
        brokerEmail: load.brokerEmail || match.brokerEmail || "",
        brokerPhone: load.brokerPhone || match.brokerPhone || "",
        brokerMc: load.brokerMc || match.brokerMc || "",
        sourceUrl: /\/load\//i.test(load.sourceUrl || "") ? load.sourceUrl : (match.sourceUrl || load.sourceUrl),
      };
    });
  }

  function capturedLoads(filters) {
    const network = loadsFromBodies(lastBodies).filter((load) => shared.validLoad(load));
    const dom = loadsFromDom().filter((load) => shared.validLoad(load));
    const cached = cachedLoads.filter((load) => shared.validLoad(load));
    const base = network.length ? network : (cached.length ? cached : dom);
    const merged = mergeDomContacts(base, dom).map((load) => ({
      ...load,
      brokerEmail: load.brokerEmail || "",
      brokerPhone: load.brokerPhone || "",
    }));
    const accepted = shared.acceptLoads(merged, filters || {});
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

  function parseIsoDate(value) {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }

  async function fillTsDate(startValue, endValue) {
    const start = parseIsoDate(startValue);
    const end = parseIsoDate(endValue) || start;
    const input = document.querySelector('input[name="dateRange"]');
    if (!input || !start) return false;
    const shown = String(input.value || "");
    const startBit = start.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const endBit = end.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    if (shown.includes(startBit) && (!end || start.getTime() === end.getTime() || shown.includes(endBit))) return true;
    const root = input.closest("[class*='LoadBoardSearchForm_dateRange'], label") || input.parentElement;
    const clear = root && [...root.querySelectorAll('button[aria-label="Clear value"]')].find((el) => visible(el));
    if (clear) {
      pointerClick(clear);
      await sleep(150);
    }
    pointerClick(input);
    await sleep(200);
    const pick = async (date) => {
      const label = date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
      for (let step = 0; step < 14; step += 1) {
        const day = [...document.querySelectorAll("button[aria-label]")].find((el) => visible(el) && el.getAttribute("aria-label") === label);
        if (day) {
          pointerClick(day);
          await sleep(150);
          return true;
        }
        const grid = document.querySelector('[role="grid"][aria-label]');
        const month = grid ? new Date(`${grid.getAttribute("aria-label")} 1`) : null;
        const forward = !month || Number.isNaN(month.getTime()) || month < new Date(date.getFullYear(), date.getMonth(), 1);
        const nav = [...document.querySelectorAll('button[aria-label="Next month"], button[aria-label="Previous month"]')].find((el) => visible(el) && !el.disabled && el.getAttribute("aria-label") === (forward ? "Next month" : "Previous month"));
        if (!nav) return false;
        pointerClick(nav);
        await sleep(150);
      }
      return false;
    };
    if (!(await pick(start))) return false;
    if (end && end.getTime() !== start.getTime() && !(await pick(end))) return false;
    const next = String((document.querySelector('input[name="dateRange"]') || input).value || "");
    return next.includes(startBit);
  }

  async function fillFilters(filters) {
    const notes = [];
    if (!locationInput("origin") && !trailerControl()) {
      clickNamed("edit search") || clickNamed("new search");
    }
    await waitForSearchForm();
    let originReason = "";
    let destinationReason = "";
    if (filters.origin && !(await pickLocation("origin", filters.origin))) {
      originReason = lastPlaceReason;
      notes.push("Pickup city was not selected on TruckSmarter.");
    }
    const chips = await askTs("TS_SET_CHIPS", "TS_SET_CHIPS_RESULT", { filters });
    if (filters.maxDeadhead && !(chips && chips.ok) && !(await fillLabeled("dh-o", filters.maxDeadhead) || await fillLabeled("origin radius", filters.maxDeadhead) || await fillLabeled("pickup radius", filters.maxDeadhead) || await fillLabeled("deadhead", filters.maxDeadhead))) {
      notes.push("DH-O stayed at the TruckSmarter default.");
    }
    if (filters.destination) {
      if (!(await pickLocation("destination", filters.destination))) {
        destinationReason = lastPlaceReason;
        notes.push("Delivery city was not selected on TruckSmarter.");
      }
    } else {
      await pickLocation("destination", "");
    }
    if (!(await closeLocationEditor())) {
      notes.push("TruckSmarter location editor stayed open.");
    }
    if (filters.destination && filters.destDeadhead && !(chips && chips.ok) && !(await fillLabeled("dh-d", filters.destDeadhead) || await fillLabeled("destination radius", filters.destDeadhead) || await fillLabeled("delivery radius", filters.destDeadhead))) {
      notes.push("DH-D stayed at the TruckSmarter default.");
    }
    if (!(await pickTrailerTypes(filters))) {
      notes.push("Trailer Type was not selected on TruckSmarter.");
    }
    if (filters.maxWeightLbs && !(chips && chips.ok) && !(await fillLabeled("max weight", filters.maxWeightLbs) || await fillLabeled("weight", filters.maxWeightLbs))) {
      notes.push("Max Weight stayed at the TruckSmarter default.");
    }
    if (filters.lengthFt && !(chips && chips.ok) && !(await fillLabeled("max length", filters.lengthFt) || await fillLabeled("length", filters.lengthFt) || await fillLabeled("trailer length", filters.lengthFt))) {
      notes.push("Max Length stayed at the TruckSmarter default.");
    }
    if (filters.dateStart || filters.dateEnd) {
      const hookedDate = await askTs("TS_SET_DATE", "TS_SET_DATE_RESULT", { start: filters.dateStart || filters.dateEnd, end: filters.dateEnd || filters.dateStart });
      const dated = (hookedDate && hookedDate.ok) || await fillTsDate(filters.dateStart || filters.dateEnd, filters.dateEnd || filters.dateStart);
      if (!dated) notes.push("TruckSmarter date range stayed at the board default.");
    }
    notes.originReason = originReason;
    notes.destinationReason = destinationReason;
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

  function askPage(type, resultType, filters, timeoutMs) {
    const requestId = `ts-${type}-${Date.now()}`;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        window.removeEventListener("message", onMessage);
        resolve(null);
      }, timeoutMs);
      function onMessage(event) {
        if (event.source !== window || !event.data || event.data.source !== "hauldesk-ts-page") return;
        if (event.data.type !== resultType || event.data.requestId !== requestId) return;
        window.clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        resolve(event.data);
      }
      window.addEventListener("message", onMessage);
      window.postMessage({
        source: "hauldesk-ts-replay",
        hookVersion: "1.0.16",
        type,
        requestId,
        filters: filters || {},
      }, window.location.origin);
    });
  }

  async function replayCapturedSearch(filters) {
    const status = await askPage("TS_TEMPLATE_STATUS", "TS_TEMPLATE_STATUS", filters, 400);
    if (!status || !status.ready) return null;
    return askPage("TS_REPLAY_SEARCH", "TS_REPLAY_RESULT", filters, 12000);
  }

  function noteSearchClicked(filters) {
    if (!(filters && filters.focusedRetry)) return;
    try {
      chrome.runtime.sendMessage({ type: "HAULDESK_BOARD_SEARCHED", board: "trucksmarter" }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // HaulDesk focus is restored by the background timeout even if this notice is missed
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
    if (!/\/loadboard/i.test(location.pathname)) {
      location.assign(BOARD_URL);
      await sleep(2500);
    }
    if (filters.origin && !shared.coordsReady(filters, "origin")) {
      const failed = shared.fail("TruckSmarter", `could not locate Origin "${filters.origin}"`);
      pushLoads([], String(filters.requestId || ""), "none", "scout", failed.note);
      return failed;
    }
    if (filters.destination && !shared.coordsReady(filters, "destination")) {
      const failed = shared.fail("TruckSmarter", `could not locate Destination "${filters.destination}"`);
      pushLoads([], String(filters.requestId || ""), "none", "scout", failed.note);
      return failed;
    }
    const replay = await replayCapturedSearch(filters || {});
    if (replay && replay.ok && typeof replay.body === "string") {
      lastBodies = [{ url: String(replay.url || ""), body: replay.body }];
      const loads = capturedLoads(filters || {});
      if (lastCapture.outsideLane) {
        const failed = shared.fail("TruckSmarter", "search replay returned loads outside the requested lane");
        pushLoads([], String(filters.requestId || ""), "none", "scout", failed.note);
        return failed;
      }
      const note = captureNote(loads, "TruckSmarter search replayed in the background tab.");
      pushLoads(loads, String(filters.requestId || ""), lastCapture.capturedVia, "scout", note);
      return { loads, meta: lastCapture, note };
    }
    const notes = [];
    const filled = await fillFilters(filters || {});
    notes.push(...filled);
    if (replay && replay.reason && replay.reason !== "no-template" && replay.reason !== "filters-unmapped") {
      notes.unshift(String(replay.reason));
    }
    lastBodies = [];
    cachedLoads = [];
    activeRequestId = String(filters.requestId || "");
    scoutArmed = true;
    const pickupReady = !filters.origin || locationClean("origin", placeQuery(filters.origin).city, placeQuery(filters.origin).state);
    const deliveryReady = !filters.destination || locationClean("destination", placeQuery(filters.destination).city, placeQuery(filters.destination).state);
    const trailerReady = trailerStuck(trailerLabels(filters || {}));
    if ((!pickupReady || !deliveryReady || !trailerReady) && document.visibilityState !== "visible" && !(filters && filters.focusedRetry)) {
      scoutArmed = false;
      return {
        loads: [],
        needsFocus: true,
        note: "TruckSmarter autocomplete did not open in the background tab.",
      };
    }
    if (filters.origin && !pickupReady) {
      scoutArmed = false;
      const failed = shared.fail("TruckSmarter", `could not select Origin "${filters.origin}" (${filled.originReason || "Origin field did not keep the selected city"})`);
      pushLoads([], activeRequestId, "none", "scout", failed.note);
      return failed;
    }
    if (filters.destination && !deliveryReady) {
      scoutArmed = false;
      const failed = shared.fail("TruckSmarter", `could not select Destination "${filters.destination}" (${filled.destinationReason || "Destination field did not keep the selected city"})`);
      pushLoads([], activeRequestId, "none", "scout", failed.note);
      return failed;
    }
    if (!trailerReady) {
      scoutArmed = false;
      const failed = shared.fail("TruckSmarter", `could not select Trailer Type (${trailerFailReason()})`);
      pushLoads([], activeRequestId, "none", "scout", failed.note);
      return failed;
    }
    const searched = clickSearch();
    if (searched) noteSearchClicked(filters);
    if (!searched) {
      scoutArmed = false;
      const failed = shared.fail("TruckSmarter", "Search was not found");
      pushLoads([], activeRequestId, "none", "scout", failed.note);
      return failed;
    }
    await waitForLoads(0);
    const loads = capturedLoads(filters || {});
    scoutArmed = false;
    if (lastCapture.outsideLane) {
      const failed = shared.fail("TruckSmarter", "results were outside the requested lane");
      pushLoads([], activeRequestId, "none", "scout", failed.note);
      return failed;
    }
    const trailerExtra = loads.length ? "" : trailerNote();
    if (!loads.length && trailerExtra) {
      lastCapture = { ...lastCapture, note: [lastCapture.note, trailerExtra].filter(Boolean).join(" ") };
    }
    const note = captureNote(loads, [notes.join(" "), trailerExtra].filter(Boolean).join(" "));
    pushLoads(loads, activeRequestId, lastCapture.capturedVia, "scout", note);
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
    const loads = capturedLoads({});
    const note = loads.length ? captureNote(loads, "") : "TruckSmarter: 0 live loads synced. No visible loads were found.";
    pushLoads(loads, "", lastCapture.capturedVia, "sync", note);
    return { loads, meta: lastCapture, note };
  }

  shared.installListener((message) => {
    if (message.type === "GET_STATUS") return status();
    if (message.type === "HAULDESK_SCOUT_REQUEST") {
      return scout(message.payload || {}).catch((error) => shared.fail("TruckSmarter", error instanceof Error ? error.message : "scout failed"));
    }
    if (message.type === "SYNC_VISIBLE_LOADS") return visibleLoads();
    return undefined;
  });

  watchSession();
})();
