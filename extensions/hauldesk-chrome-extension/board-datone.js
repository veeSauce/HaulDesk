(() => {
  const SOURCE = "DAT One";
  let lastBodies = [];

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== "hauldesk-dat-page") return;
    if (event.data.type !== "DAT_SEARCH_BODY" || typeof event.data.body !== "string") return;
    lastBodies.push(event.data.body);
    if (lastBodies.length > 8) lastBodies.shift();
  });

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function visible(el) {
    return Boolean(el && (el.offsetParent !== null || el.getClientRects().length));
  }

  function signedIn() {
    const href = location.href;
    const text = (document.body && document.body.innerText) || "";
    const loginForm = [...document.querySelectorAll("input[type=password]")].some(visible);
    if (loginForm || /login\.dat\.com/i.test(href) || /\/login/i.test(href)) return false;
    if (/one\.dat\.com\/search-loads/i.test(href)) {
      return /search/i.test(text) && !/^\s*sign in\s*$/im.test(text.slice(0, 800));
    }
    const logout = [...document.querySelectorAll("a, button")].some((el) => visible(el) && /log\s*out|sign\s*out/i.test(el.innerText || ""));
    return logout || (/search loads/i.test(text) && /one\.dat\.com/i.test(href));
  }

  function status() {
    const live = signedIn();
    return {
      board: "dat",
      open: true,
      signedIn: live,
      live,
      url: location.href,
      note: live
        ? "DAT One is signed in on this tab and standing by. Loads are read only when you scout or sync."
        : "DAT One is open, but this tab is not signed in on Search Loads.",
    };
  }

  function titleCase(value) {
    return String(value || "").toLowerCase().replace(/\b[a-z]/g, (ch) => ch.toUpperCase()).trim();
  }

  function money(value) {
    if (value == null || value === "") return null;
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

  function placeFrom(row, keys) {
    for (const key of keys) {
      const value = row[key];
      if (typeof value === "string" && value.includes(",")) {
        const [city, state] = value.split(",");
        return { city: titleCase(city || ""), state: (state || "").trim().toUpperCase().slice(0, 2) };
      }
      const nested = asRecord(value);
      const city = textField(nested, ["city", "originCity", "destinationCity", "name"]);
      const state = textField(nested, ["state", "stateProv", "stateProvince", "originState", "destinationState"]).toUpperCase();
      if (city) return { city: titleCase(city), state: state.slice(0, 2) };
    }
    return { city: "", state: "" };
  }

  function safeDatUrl(value) {
    try {
      const url = new URL(String(value || ""), "https://one.dat.com/");
      if (url.protocol === "https:" && /(^|\.)dat\.com$/i.test(url.hostname)) return url.toString();
    } catch {
      // ignore bad urls
    }
    return "https://one.dat.com/search-loads";
  }

  function normalizeDashboardLoad(raw) {
    const row = asRecord(raw);
    const origin = placeFrom(row, ["origin", "pickup", "originCity", "lane"]);
    const dest = placeFrom(row, ["destination", "drop", "dest", "destinationCity"]);
    const originCity = origin.city || textField(row, ["originCity"]);
    const destCity = dest.city || textField(row, ["destCity", "destinationCity"]);
    if (!originCity || !destCity) return null;
    const id = textField(row, ["id", "matchId", "postingId", "loadId"]) || `${originCity}-${destCity}-${money(row.rate) ?? "na"}`;
    const poster = asRecord(row.posterInfo || row.poster || row.contact);
    const postedRate = money(row.postedRate) ?? money(row.rate) ?? money(row.rateUsd);
    const miles = num(row.loadedMiles) ?? num(row.miles) ?? num(row.tripMiles);
    return {
      id: `dat-${id}`,
      source: SOURCE,
      sourceId: id,
      sourceUrl: safeDatUrl(textField(row, ["sourceUrl", "url", "loadUrl", "detailsUrl", "href"])),
      sourceKind: "live",
      originCity: titleCase(originCity),
      originState: origin.state || textField(row, ["originState"]).toUpperCase(),
      destCity: titleCase(destCity),
      destState: dest.state || textField(row, ["destState", "destinationState"]).toUpperCase(),
      equipment: textField(row, ["equipment", "equipmentType", "equipmentCode"]) || "V",
      loadSize: textField(row, ["loadSize", "fullPartial"]),
      weightLbs: num(row.weightLbs) ?? num(row.weight) ?? num(row.weightPounds),
      lengthFt: num(row.lengthFt) ?? num(row.lengthFeet) ?? num(row.length),
      lengthLabel: "",
      commodity: textField(row, ["commodity", "comments"]),
      pickupDate: textField(row, ["pickupDate", "pickup", "availability"]),
      loadedMiles: miles,
      loadedMilesBasis: miles ? "posted by DAT One" : "",
      postedRate,
      rateNote: postedRate ? "Posted" : "No rate posted",
      loadedRpm: postedRate && miles ? Math.round((postedRate / miles) * 100) / 100 : null,
      broker: textField(row, ["broker", "companyName", "company"]) || "DAT One posting",
      brokerEmail: extractEmail(poster.email, poster.contactEmail, row.email, row.brokerEmail),
      brokerPhone: textField(row, ["brokerPhone", "phone", "contactPhone"]) || textField(poster, ["phone", "phoneNumber"]),
      brokerMc: textField(row, ["brokerMc", "mc", "mcNumber", "docket"]) || textField(poster, ["mcNumber", "mc"]),
      brokerDot: textField(row, ["brokerDot", "dot", "usdot", "dotNumber"]) || textField(poster, ["dotNumber", "usdot"]),
      destDeadheadMiles: num(row.destDeadheadMiles) ?? num(row.destinationDeadhead) ?? num(row.dhd),
      ageLabel: textField(row, ["age", "ageLabel", "postedAge"]),
      capacity: textField(row, ["capacity", "capacityType"]),
      contact: textField(row, ["contact", "contactName"]) || textField(poster, ["name", "contactName"]),
      csDtp: textField(row, ["csDtp", "csdtp", "creditScore", "daysToPay"]),
    };
  }

  function walk(value, visit, depth = 0) {
    if (depth > 6 || value == null) return;
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 200)) walk(item, visit, depth + 1);
      return;
    }
    if (typeof value !== "object") return;
    visit(value);
    for (const nested of Object.values(value)) walk(nested, visit, depth + 1);
  }

  function loadsFromBodies(bodies) {
    const loads = [];
    const seen = new Set();
    for (const body of bodies) {
      let payload = null;
      try { payload = JSON.parse(body); } catch { continue; }
      walk(payload, (row) => {
        const load = normalizeDashboardLoad(row);
        if (!load || seen.has(load.id)) return;
        seen.add(load.id);
        loads.push(load);
      });
    }
    return loads.slice(0, 150);
  }

  function placeParts(value) {
    const match = String(value || "").replace(/\s+/g, " ").trim().match(/^(.+?),\s*([A-Za-z]{2})\b/);
    if (!match) return { city: "", state: "" };
    return { city: titleCase(match[1]), state: match[2].toUpperCase() };
  }

  function cellNumber(value) {
    const match = String(value || "").replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
    return match ? Number(match[0]) : null;
  }

  function headerKey(value) {
    return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  }

  function tableValue(row, keys) {
    for (const key of keys) {
      const found = Object.entries(row).find(([name]) => headerKey(name) === headerKey(key) || headerKey(name).includes(headerKey(key)));
      if (found && found[1]) return found[1];
    }
    return "";
  }

  function loadsFromTable() {
    const tables = [...document.querySelectorAll("table")];
    const table = tables.find((item) => /origin/i.test(item.innerText || "") && /dest/i.test(item.innerText || "")) || tables[0];
    if (!table) return [];
    const headers = [...table.querySelectorAll("thead th, tr th")].map((cell) => (cell.innerText || "").trim()).filter(Boolean);
    const bodyRows = [...table.querySelectorAll("tbody tr")];
    const sourceRows = bodyRows.length ? bodyRows : [...table.querySelectorAll("tr")].slice(headers.length ? 1 : 0);
    const loads = [];
    const seen = new Set();
    for (const tr of sourceRows) {
      const cells = [...tr.querySelectorAll("td")].map((cell) => (cell.innerText || "").replace(/\s+/g, " ").trim());
      const record = {};
      headers.forEach((header, index) => { record[header] = cells[index] || ""; });
      if (!headers.length) {
        record.Origin = cells[3] || cells[0] || "";
        record.Destination = cells[5] || cells[1] || "";
      }
      record.href = (tr.querySelector("a[href]") && tr.querySelector("a[href]").href) || location.href;
      const origin = placeParts(tableValue(record, ["Origin", "Pickup"]));
      const dest = placeParts(tableValue(record, ["Destination", "Dest"]));
      if (!origin.city || !dest.city) continue;
      const postedRate = money(tableValue(record, ["Rate"]));
      const trip = cellNumber(tableValue(record, ["Trip", "Trip Miles", "Miles"]));
      const pickup = tableValue(record, ["Pick Up", "Pickup", "PickUp"]);
      const equipment = tableValue(record, ["EQ", "Equipment"]) || "V";
      const lengthText = tableValue(record, ["Length"]);
      const weightText = tableValue(record, ["Weight"]);
      const company = tableValue(record, ["Company"]) || "DAT One posting";
      const contact = tableValue(record, ["Contact"]);
      const id = `${origin.city}-${origin.state}-${dest.city}-${dest.state}-${postedRate ?? "na"}-${trip ?? "na"}`;
      if (seen.has(id)) continue;
      seen.add(id);
      loads.push({
        id: `dat-${id}`,
        source: SOURCE,
        sourceId: id,
        sourceUrl: safeDatUrl(record.href),
        sourceKind: "live",
        originCity: origin.city,
        originState: origin.state,
        destCity: dest.city,
        destState: dest.state,
        equipment,
        loadSize: "",
        weightLbs: cellNumber(weightText),
        lengthFt: cellNumber(lengthText),
        lengthLabel: lengthText,
        commodity: "",
        pickupDate: pickup,
        loadedMiles: trip,
        loadedMilesBasis: trip ? "posted by DAT One" : "",
        postedRate,
        rateNote: postedRate ? "Posted" : "No rate posted",
        loadedRpm: postedRate && trip ? Math.round((postedRate / trip) * 100) / 100 : null,
        broker: company,
        brokerPhone: contact,
        destDeadheadMiles: cellNumber(tableValue(record, ["DH-D", "DHD"])),
        ageLabel: tableValue(record, ["Age"]),
        capacity: tableValue(record, ["Capacity"]),
        contact,
        csDtp: tableValue(record, ["CS/DTP", "CSDTP", "CS DTP"]),
      });
    }
    return loads.slice(0, 150);
  }

  function loadsFromPage() {
    const tableLoads = loadsFromTable();
    if (tableLoads.length) return tableLoads;
    const text = (document.body && document.body.innerText) || "";
    const loads = [];
    const seen = new Set();
    const pattern = /([A-Za-z .'-]+),\s*([A-Z]{2})\s*(?:→|->|to)\s*([A-Za-z .'-]+),\s*([A-Z]{2})/g;
    let match;
    while ((match = pattern.exec(text))) {
      const originCity = titleCase(match[1]);
      const destCity = titleCase(match[3]);
      const id = `${originCity}-${match[2]}-${destCity}-${match[4]}`;
      if (seen.has(id)) continue;
      seen.add(id);
      loads.push({
        id: `dat-${id}`,
        source: SOURCE,
        sourceId: id,
        sourceUrl: safeDatUrl(location.href),
        sourceKind: "live",
        originCity,
        originState: match[2],
        destCity,
        destState: match[4],
        equipment: "V",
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
        broker: "DAT One posting",
      });
    }
    return loads.slice(0, 150);
  }

  function labelText(el) {
    const id = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
    const wrap = el.closest("label");
    return ((id && id.textContent) || (wrap && wrap.textContent) || el.getAttribute("aria-label") || el.placeholder || el.name || el.id || "").toLowerCase();
  }

  function setSearchField(field, value) {
    if (value == null || value === "") return false;
    const fields = [...document.querySelectorAll("input, select, textarea, [role=combobox], [role=switch], button")].filter(visible);
    const setValue = (el, next) => {
      if (!el) return false;
      if (el.tagName === "BUTTON" || el.getAttribute("role") === "switch" || el.getAttribute("role") === "combobox") {
        el.click();
        return true;
      }
      const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      el.focus();
      if (el.tagName === "SELECT") {
        const option = [...el.options].find((item) => (item.textContent || item.value || "").toLowerCase().includes(String(next).toLowerCase()) || String(item.value).toLowerCase() === String(next).toLowerCase());
        if (option) el.value = option.value;
        else if (setter) setter.call(el, String(next));
        else el.value = String(next);
      } else if (setter) setter.call(el, String(next));
      else el.value = String(next);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    };
    const matchers = {
      origin: (text) => /\borigin\b/.test(text) && !/dh-?o|deadhead|radius/.test(text),
      dho: (text) => /dh-?o|origin deadhead|origin radius/.test(text),
      destination: (text) => /\bdestination\b|\bdest\b/.test(text) && !/dh-?d|deadhead|radius/.test(text),
      dhd: (text) => /dh-?d|destination deadhead|dest(?:ination)? radius/.test(text),
      equipment: (text) => /equipment/.test(text),
      loadType: (text) => /load type|full\s*&\s*partial|full.?partial/.test(text),
      length: (text) => /length/.test(text),
      weight: (text) => /weight|lbs/.test(text),
      dateRange: (text) => /date range|pickup date|available/.test(text),
    };
    const matcher = matchers[field];
    const target = matcher ? fields.find((el) => matcher(labelText(el))) : null;
    if (!target) return false;
    if (field === "equipment") {
      target.click();
      const labels = String(value).split("|").map((item) => item.trim()).filter(Boolean);
      const options = [...document.querySelectorAll("[role=option], label, li, button")].filter(visible);
      for (const label of labels) {
        const option = options.find((el) => (el.innerText || "").toLowerCase().includes(label.toLowerCase()));
        if (option) option.click();
      }
      return true;
    }
    return setValue(target, value);
  }

  function clickSearch() {
    const search = [...document.querySelectorAll("button, input[type=submit]")].find((el) => visible(el) && /^\s*search\s*$/i.test(el.innerText || el.value || ""));
    if (search) search.click();
    return Boolean(search);
  }

  function loadTypeLabel(loadType) {
    if (loadType === "full") return "Full";
    if (loadType === "partial") return "Partial";
    return "Full & Partial";
  }

  function formatUsDate(iso) {
    const match = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return iso || "";
    return `${match[2]}/${match[3]}/${match[1]}`;
  }

  async function scout(filters) {
    if (!signedIn()) return { loads: [], note: "DAT One is not signed in on this tab." };
    if (!/search-loads/i.test(location.pathname)) {
      location.assign("https://one.dat.com/search-loads");
      await sleep(2500);
    }
    const notes = [];
    if (!setSearchField("origin", filters.origin)) notes.push("DAT One Origin was not found.");
    await sleep(600);
    setSearchField("dho", String(filters.maxDeadhead || ""));
    await sleep(500);
    if (filters.destination) {
      setSearchField("destination", filters.destination);
      await sleep(500);
    }
    setSearchField("dhd", String(filters.destDeadhead || ""));
    await sleep(500);
    const labels = Array.isArray(filters.datEquipment) ? filters.datEquipment : [];
    setSearchField("equipment", [...labels, filters.equipmentMode === "only" ? "ONLY" : "ALL"].join("|"));
    await sleep(500);
    setSearchField("loadType", loadTypeLabel(filters.loadType));
    await sleep(400);
    if (filters.lengthFt) setSearchField("length", String(filters.lengthFt));
    await sleep(400);
    if (filters.maxWeightLbs) setSearchField("weight", String(filters.maxWeightLbs));
    await sleep(400);
    if (filters.dateStart || filters.dateEnd) {
      setSearchField("dateRange", `${formatUsDate(filters.dateStart || filters.dateEnd)} - ${formatUsDate(filters.dateEnd || filters.dateStart)}`);
      await sleep(400);
    }
    lastBodies = [];
    if (!clickSearch()) notes.push("DAT One Search was not found.");
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline && !lastBodies.length) await sleep(400);
    await sleep(800);
    const fromNetwork = loadsFromBodies(lastBodies);
    const loads = fromNetwork.length ? fromNetwork : loadsFromPage();
    return {
      loads,
      note: loads.length
        ? `DAT One returned ${loads.length} load${loads.length === 1 ? "" : "s"} from the signed-in tab.`
        : `DAT One search finished with no parsed loads.${notes.length ? ` ${notes.join(" ")}` : ""}`,
    };
  }

  function visibleLoads() {
    if (!signedIn()) return { loads: [], note: "DAT One is not signed in, so visible loads were not synced." };
    const fromNetwork = loadsFromBodies(lastBodies);
    const loads = fromNetwork.length ? fromNetwork : loadsFromPage();
    return {
      loads,
      note: loads.length ? `Synced ${loads.length} visible DAT One loads.` : "No visible DAT One loads were found.",
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return;
    if (message.type === "GET_STATUS") {
      sendResponse(status());
      return;
    }
    if (message.type === "HAULDESK_SCOUT_REQUEST") {
      scout(message.payload || {}).then(sendResponse).catch((error) => sendResponse({ loads: [], note: error instanceof Error ? error.message : "DAT One scout failed." }));
      return true;
    }
    if (message.type === "SYNC_VISIBLE_LOADS") {
      sendResponse(visibleLoads());
    }
  });
})();
