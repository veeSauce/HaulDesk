(() => {
  const SOURCE = "Trucker Tools";
  const LOADS_URL = "https://bookaload.truckertools.com/loads";
  let lastBodies = [];

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== "hauldesk-tt-page") return;
    if (event.data.type !== "TT_SEARCH_BODY" || typeof event.data.body !== "string") return;
    lastBodies.push(event.data.body);
    if (lastBodies.length > 8) lastBodies.shift();
  });

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function visible(el) {
    return Boolean(el && (el.offsetParent !== null || el.getClientRects().length));
  }

  function pageText() {
    return (document.body && document.body.innerText) || "";
  }

  function signedIn() {
    const text = pageText();
    const loginForm = [...document.querySelectorAll("input[type=password]")].some(visible);
    const loginLink = [...document.querySelectorAll("a, button")].some((el) => visible(el) && /^\s*(log in|sign in)\s*$/i.test(el.innerText || ""));
    const logout = [...document.querySelectorAll("a, button")].some((el) => visible(el) && /log\s*out|sign\s*out/i.test(el.innerText || ""));
    const account = [...document.querySelectorAll("button, a, [aria-label]")].some((el) => visible(el) && /account|profile|my loads/i.test(el.getAttribute("aria-label") || el.innerText || ""));
    if (loginForm || /auth\.truckertools\.com/i.test(location.href)) return false;
    if (logout || account) return true;
    if (loginLink) return false;
    return /find\s*&\s*book loads/i.test(text) && !/\blog in\b/i.test(text.slice(0, 1500));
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
        : "Trucker Tools is open, but this tab is not signed in.",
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

  function stopPlace(stop) {
    const row = asRecord(stop);
    return {
      city: titleCase(textField(row, ["city"])),
      state: textField(row, ["state"]).toUpperCase().slice(0, 2),
      when: textField(row, ["scheduledAt", "scheduledAtLatest"]),
    };
  }

  function normalizeSearchLoad(raw) {
    const row = asRecord(raw);
    const stops = Array.isArray(row.stops) ? row.stops : [];
    const origin = stopPlace(stops[0]);
    const dest = stopPlace(stops[stops.length - 1]);
    if (!origin.city || !dest.city || !origin.state || !dest.state) return null;
    const broker = asRecord(row.broker);
    const id = textField(row, ["loadId", "id", "loadNumber"]) || `${origin.city}-${dest.city}`;
    const pickup = (origin.when || textField(row, ["pickupTimeUTC"])).slice(0, 10);
    const rate = money(row.bookItNowRate) ?? money(row.rate) ?? money(row.postedRate) ?? money(asRecord(row.fullLoadDetails).bookItNowRate);
    const weight = num(row.weight) ?? num(row.weightLbs) ?? num(asRecord(row.fullLoadDetails).weight);
    const miles = num(row.miles) ?? num(row.loadedMiles) ?? num(asRecord(row.fullLoadDetails).miles);
    const length = num(row.length) ?? num(row.lengthFt);
    const rpm = rate && miles ? Math.round((rate / miles) * 100) / 100 : null;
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
    for (const body of bodies) {
      let payload = null;
      try { payload = JSON.parse(body); } catch { continue; }
      const root = asRecord(payload);
      const rows = Array.isArray(root.data) ? root.data : Array.isArray(payload) ? payload : [];
      for (const row of rows) {
        const record = asRecord(row);
        if (!record.loadId && !record.loadNumber && !record.stops) continue;
        const load = normalizeSearchLoad(row);
        if (!load || seen.has(load.id)) continue;
        seen.add(load.id);
        loads.push(load);
      }
    }
    return loads.slice(0, 80);
  }

  function placeParts(value) {
    const match = String(value || "").replace(/\s+/g, " ").trim().match(/^(.+?),\s*([A-Za-z]{2})\b/);
    if (!match) return { city: "", state: "" };
    return { city: titleCase(match[1]), state: match[2].toUpperCase() };
  }

  function loadsFromDom() {
    const loads = [];
    const seen = new Set();
    const cards = [...document.querySelectorAll("article, [class*='load'], [class*='Load'], li, tr")].filter(visible);
    const pattern = /([A-Za-z .'-]+),\s*([A-Z]{2})[\s\S]{0,180}?([A-Za-z .'-]+),\s*([A-Z]{2})/;
    for (const card of cards) {
      const text = (card.innerText || "").replace(/\s+/g, " ").trim();
      if (text.length < 12 || text.length > 1200) continue;
      const match = text.match(pattern);
      if (!match) continue;
      const origin = placeParts(`${match[1]}, ${match[2]}`);
      const dest = placeParts(`${match[3]}, ${match[4]}`);
      if (!origin.city || !dest.city) continue;
      const rateMatch = text.match(/\$\s*([\d,]+(?:\.\d+)?)/);
      const milesMatch = text.match(/([\d,]+)\s*(?:mi|miles)\b/i);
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
      const postedRate = rateMatch ? money(rateMatch[1]) : null;
      const miles = milesMatch ? num(milesMatch[1]) : null;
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
        loadedRpm: rpmMatch ? num(rpmMatch[1]) : postedRate && miles ? Math.round((postedRate / miles) * 100) / 100 : null,
        broker: "Trucker Tools posting",
        brokerEmail: extractEmail(text),
        brokerPhone: phoneMatch ? phoneMatch[0] : "",
        brokerMc: mcMatch ? mcMatch[1] : "",
      });
    }
    return loads.slice(0, 80);
  }

  function setInput(input, value) {
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    input.focus();
    if (setter) setter.call(input, value);
    else input.value = value;
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: value, inputType: "insertText" }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.blur();
    return true;
  }

  async function setPlaceMode(which) {
    const index = which === "origin" ? 0 : 1;
    const select = [...document.querySelectorAll(".MuiSelect-select")][index];
    if (!select) return false;
    select.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
    await sleep(400);
    const option = [...document.querySelectorAll("[role=option], .MuiMenuItem-root")].find((el) => (el.innerText || "").trim() === "Address");
    if (!option) return false;
    option.click();
    return true;
  }

  function placeInputs() {
    return [...document.querySelectorAll("input")].filter((el) => visible(el) && !el.disabled && el.type === "text" && el.getBoundingClientRect().width > 180 && !/MM\/DD/.test(el.placeholder || "") && !/equipment/i.test((el.parentElement && el.parentElement.innerText) || ""));
  }

  async function fillPlace(which, value) {
    if (!value) return false;
    if (!(await setPlaceMode(which))) return false;
    await sleep(500);
    const inputs = placeInputs();
    const input = which === "origin" ? inputs[0] : inputs[inputs.length - 1];
    if (!input) return false;
    setInput(input, String(value).split(",")[0] || value);
    await sleep(1600);
    const city = String(value).split(",")[0].trim().toLowerCase();
    const state = (String(value).split(",")[1] || "").trim().toLowerCase();
    const options = [...document.querySelectorAll("[role=option], .MuiAutocomplete-option")].filter((el) => visible(el));
    const match = options.find((el) => {
      const text = (el.innerText || "").toLowerCase();
      return text.includes(city) && (!state || text.includes(state)) && !/airport|pizza|road|avenue|street/i.test(text);
    }) || options.find((el) => (el.innerText || "").toLowerCase().includes(city));
    if (!match) return false;
    match.click();
    return true;
  }

  function setNumberField(label, value) {
    const input = [...document.querySelectorAll("input")].find((el) => visible(el) && !el.disabled && new RegExp(label, "i").test((el.closest("div") && el.closest("div").innerText) || ""));
    return setInput(input, value);
  }

  async function chooseEquipment(label) {
    const input = [...document.querySelectorAll("input")].find((el) => visible(el) && !el.disabled && /equipment/i.test((el.parentElement && el.parentElement.innerText) || ""));
    if (!input) return false;
    input.click();
    setInput(input, label);
    await sleep(700);
    const options = [...document.querySelectorAll("[role=option], .MuiAutocomplete-option")];
    const match = options.find((el) => (el.innerText || "").trim().toLowerCase() === String(label).toLowerCase())
      || options.find((el) => (el.innerText || "").toLowerCase().includes(String(label).toLowerCase()));
    if (!match) return false;
    match.click();
    return true;
  }

  function clickNamed(label) {
    const button = [...document.querySelectorAll("button")].find((el) => visible(el) && new RegExp(label, "i").test(el.innerText || ""));
    if (!button) return false;
    button.click();
    return true;
  }

  async function setDateRange(start, end) {
    if (!start && !end) return false;
    const input = [...document.querySelectorAll("input")].find((el) => /MM\/DD\/YYYY/.test(el.placeholder || ""));
    if (!input) return false;
    input.click();
    input.focus();
    await sleep(500);
    const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const clickDay = (iso) => {
      const [year, month, day] = iso.split("-").map(Number);
      const label = `${months[month - 1]} ${year}`;
      for (let step = 0; step < 14; step += 1) {
        const heading = [...document.querySelectorAll("div, span, p")].map((el) => (el.innerText || "").trim()).find((text) => text === label);
        if (heading) break;
        const current = [...document.querySelectorAll("div, span, p")].map((el) => (el.innerText || "").trim()).find((text) => months.some((name) => text.startsWith(`${name} `)));
        const currentIndex = current ? months.findIndex((name) => current.startsWith(name)) + Number(current.slice(-4)) * 12 : 0;
        const targetIndex = month - 1 + year * 12;
        const buttons = [...document.querySelectorAll("button")];
        const next = buttons.find((el) => /next month/i.test(el.getAttribute("aria-label") || ""));
        const prev = buttons.find((el) => /previous month/i.test(el.getAttribute("aria-label") || ""));
        if (targetIndex > currentIndex && next) next.click();
        else if (targetIndex < currentIndex && prev) prev.click();
        else break;
      }
      const dayButton = [...document.querySelectorAll("button")].find((el) => (el.innerText || "").trim() === String(day) && !el.disabled && visible(el));
      if (!dayButton) return false;
      dayButton.click();
      return true;
    };
    const startOk = clickDay(start || end);
    const endOk = clickDay(end || start);
    const ok = [...document.querySelectorAll("button")].find((el) => /^\s*ok\s*$/i.test(el.innerText || ""));
    if (ok) ok.click();
    return Boolean(startOk && endOk);
  }

  async function scout(filters) {
    if (!signedIn()) return { loads: [], note: "Trucker Tools is not signed in on this tab." };
    if (!/\/loads/i.test(location.pathname)) {
      location.assign(LOADS_URL);
      await sleep(2500);
    }
    const notes = [];
    if (!(await fillPlace("origin", filters.origin))) notes.push("Origin could not be filled on Trucker Tools.");
    await sleep(700);
    if (filters.destination) {
      if (!(await fillPlace("destination", filters.destination))) notes.push("Destination could not be filled on Trucker Tools.");
      await sleep(700);
    }
    if (filters.dateStart || filters.dateEnd) {
      const dated = await setDateRange(filters.dateStart || filters.dateEnd, filters.dateEnd || filters.dateStart);
      if (!dated) notes.push("Trucker Tools date range stayed at the board default.");
      await sleep(700);
    }
    const labels = Array.isArray(filters.truckerToolsEquipment) ? filters.truckerToolsEquipment : [];
    if (!filters.equipmentAll && labels.length) {
      for (const label of labels) {
        if (!(await chooseEquipment(label))) notes.push(`Trucker Tools equipment ${label} was not selected.`);
        await sleep(400);
      }
    }
    clickNamed("show advanced search");
    await sleep(800);
    if (filters.origin && filters.maxDeadhead) setNumberField("origin search radius", String(filters.maxDeadhead));
    await sleep(500);
    if (filters.destination && filters.destDeadhead) setNumberField("destination search radius", String(filters.destDeadhead));
    await sleep(500);
    if (filters.maxWeightLbs) setNumberField("max weight", String(filters.maxWeightLbs));
    await sleep(500);
    if (filters.lengthFt) setNumberField("max length", String(filters.lengthFt));
    await sleep(700);
    if (labels.some((label) => /hazmat/i.test(label))) {
      const input = [...document.querySelectorAll("input")].find((el) => visible(el) && el.type === "checkbox" && /hazmat/i.test(el.value || (el.parentElement && el.parentElement.innerText) || ""));
      if (input && !input.checked) input.click();
      await sleep(400);
    }
    lastBodies = [];
    const searched = clickNamed("^\\s*search\\s*$");
    if (!searched) notes.push("Trucker Tools Search was not found.");
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline && !lastBodies.length) await sleep(400);
    await sleep(800);
    const fromNetwork = loadsFromBodies(lastBodies);
    const loads = fromNetwork.length ? fromNetwork : loadsFromDom();
    return {
      loads,
      note: loads.length
        ? `Trucker Tools returned ${loads.length} load${loads.length === 1 ? "" : "s"} from the signed-in tab.`
        : `Trucker Tools search finished with no parsed loads.${notes.length ? ` ${notes.join(" ")}` : ""}`,
    };
  }

  function visibleLoads() {
    if (!signedIn()) return { loads: [], note: "Trucker Tools is not signed in, so visible loads were not synced." };
    const fromNetwork = loadsFromBodies(lastBodies);
    const loads = fromNetwork.length ? fromNetwork : loadsFromDom();
    return {
      loads,
      note: loads.length ? `Synced ${loads.length} visible Trucker Tools loads.` : "No visible Trucker Tools loads were found.",
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return;
    if (message.type === "GET_STATUS") {
      sendResponse(status());
      return;
    }
    if (message.type === "HAULDESK_SCOUT_REQUEST") {
      scout(message.payload || {}).then(sendResponse).catch((error) => sendResponse({ loads: [], note: error instanceof Error ? error.message : "Trucker Tools scout failed." }));
      return true;
    }
    if (message.type === "SYNC_VISIBLE_LOADS") {
      sendResponse(visibleLoads());
    }
  });
})();
