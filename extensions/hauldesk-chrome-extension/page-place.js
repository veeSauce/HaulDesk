(() => {
  const VERSION = "1.0.14";
  const REVISION = "radius-draft-trailer-box";
  if (window.__hauldeskPlace && window.__hauldeskPlace.version === VERSION && window.__hauldeskPlace.revision === REVISION) return;

  const STATE_NAMES = {
    AL: "alabama", AK: "alaska", AZ: "arizona", AR: "arkansas", CA: "california", CO: "colorado",
    CT: "connecticut", DE: "delaware", FL: "florida", GA: "georgia", HI: "hawaii", ID: "idaho",
    IL: "illinois", IN: "indiana", IA: "iowa", KS: "kansas", KY: "kentucky", LA: "louisiana",
    ME: "maine", MD: "maryland", MA: "massachusetts", MI: "michigan", MN: "minnesota", MS: "mississippi",
    MO: "missouri", MT: "montana", NE: "nebraska", NV: "nevada", NH: "new hampshire", NJ: "new jersey",
    NM: "new mexico", NY: "new york", NC: "north carolina", ND: "north dakota", OH: "ohio", OK: "oklahoma",
    OR: "oregon", PA: "pennsylvania", RI: "rhode island", SC: "south carolina", SD: "south dakota",
    TN: "tennessee", TX: "texas", UT: "utah", VT: "vermont", VA: "virginia", WA: "washington",
    WV: "west virginia", WI: "wisconsin", WY: "wyoming", DC: "district of columbia",
  };

  function sleep(ms) {
    const wait = Math.max(0, Number(ms) || 0);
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

  function textOf(el) {
    return String((el && (el.innerText || el.textContent)) || "").replace(/\s+/g, " ").trim();
  }

  function shown(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    return true;
  }

  function reactProps(el) {
    if (!el) return null;
    const key = Object.keys(el).find((name) => name.startsWith("__reactProps"));
    return key ? el[key] : null;
  }

  function fakeEvent(el, type, extra) {
    return {
      target: el,
      currentTarget: el,
      type,
      bubbles: true,
      cancelable: true,
      button: 0,
      buttons: type === "mousedown" || type === "pointerdown" ? 1 : 0,
      key: extra && extra.key,
      value: el && "value" in el ? el.value : undefined,
      preventDefault() {},
      stopPropagation() {},
      persist() {},
      nativeEvent: { target: el, button: 0, buttons: type === "mousedown" || type === "pointerdown" ? 1 : 0 },
      isDefaultPrevented() { return false; },
      isPropagationStopped() { return false; },
    };
  }

  function leftClick(el) {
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

  function reactClick(el) {
    if (!el) return false;
    const mouse = callReact(el, "onMouseDown");
    const click = callReact(el, "onClick");
    return mouse || click;
  }

  function callReact(el, name, extra) {
    const props = reactProps(el);
    if (!props || typeof props[name] !== "function") return false;
    props[name](fakeEvent(el, name === "onClick" ? "click" : name.slice(2).toLowerCase(), extra));
    return true;
  }

  function setNativeValue(input, value) {
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(input, value);
    else input.value = value;
  }

  function parsePlace(value) {
    const parts = String(value || "").split(",");
    const city = (parts[0] || "").trim();
    const state = (parts[1] || "").trim().slice(0, 2).toUpperCase();
    return { city, state, typed: state ? `${city}, ${state}` : city };
  }

  function placeMatches(text, city, state) {
    const value = String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
    if (!city || !value.includes(city.toLowerCase())) return false;
    if (!state) return true;
    const code = state.toLowerCase();
    const name = STATE_NAMES[state] || "";
    return new RegExp(`\\b${code}\\b`).test(value) || (name && value.includes(name));
  }

  function optionScore(text, city, state) {
    const value = String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
    if (!value || value.length > 140) return -1;
    if (/^(city|state|zone|anywhere)$/.test(value) || /search supports/.test(value)) return -1;
    if (!placeMatches(value, city, state)) return -1;
    let score = 1;
    const cityName = city.toLowerCase();
    const code = state.toLowerCase();
    if (value.startsWith(cityName)) score += 3;
    if (code && new RegExp(`^${cityName}\\s*,?\\s*${code}\\b`).test(value)) score += 3;
    if (/street|avenue|road|route|highway|hospital|institute|temple|pizza|airport/.test(value)) score -= 2;
    return score;
  }

  function optionNodes() {
    const nodes = [
      ...document.querySelectorAll('.pac-container .pac-item, [role="listbox"] [role="option"], [role="option"], .MuiAutocomplete-option, [class*="dallas-option-item"], [class*="DallasSelectPopover"] button, [class*="DallasSelectPopover"] [role="option"]'),
    ];
    const seen = new Set();
    return nodes.filter((el) => {
      if (!shown(el) || seen.has(el)) return false;
      const text = textOf(el);
      if (!text || text.length > 140) return false;
      if ([...el.querySelectorAll('[role="option"], .pac-item, [class*="dallas-option-item"]')].some((child) => child !== el && shown(child))) return false;
      seen.add(el);
      return true;
    });
  }

  function labelBlob(el) {
    const bits = [
      el.getAttribute("placeholder"),
      el.getAttribute("aria-label"),
      el.getAttribute("name"),
      el.getAttribute("id"),
      el.parentElement && textOf(el.parentElement),
      el.closest("label, div, section, form") && textOf(el.closest("label, div, section, form")).slice(0, 180),
    ];
    return bits.filter(Boolean).join(" ");
  }

  function ttInputs() {
    return [...document.querySelectorAll("input")].filter((el) => {
      if (el.disabled || !shown(el)) return false;
      if (el.closest(".MuiSelect-root, .MuiInputBase-root.MuiSelect-root") || /MuiSelect/.test(el.className || "")) return false;
      if (el.getAttribute("role") !== "combobox") return false;
      const blob = labelBlob(el);
      if (/equipment/i.test(blob)) return false;
      return /enter address|city,\s*state|pickup location|delivery location|destination|drop-?off|going to|unload/i.test(blob);
    });
  }

  function ttLaneRoot(which) {
    const label = which === "origin" ? /^origin\s*:/i : /^destination\s*:/i;
    const boxes = [...document.querySelectorAll(".MuiBox-root")].filter((el) => {
      if (!shown(el)) return false;
      const text = textOf(el);
      if (!label.test(text) || text.length > 220) return false;
      return Boolean(el.querySelector(".MuiSelect-select"));
    });
    boxes.sort((a, b) => textOf(a).length - textOf(b).length);
    if (boxes[0]) return boxes[0];
    const forms = [...document.querySelectorAll(".MuiFormControl-root, div")].filter((el) => {
      if (!shown(el)) return false;
      const text = textOf(el);
      return label.test(text) && text.length < 80;
    });
    forms.sort((a, b) => textOf(a).length - textOf(b).length);
    const form = forms[0];
    return form ? (form.closest(".MuiBox-root") || form.parentElement || form) : null;
  }

  function ttInput(which) {
    const root = ttLaneRoot(which);
    if (root) {
      return [...root.querySelectorAll('input[role="combobox"]')].find((el) => {
        if (!shown(el) || el.disabled) return false;
        if (el.closest(".MuiSelect-root") || /MuiSelect/.test(el.className || "")) return false;
        const blob = labelBlob(el);
        if (/equipment|select states|select zones/i.test(blob)) return false;
        return /enter address|city,\s*state|pickup location|delivery location|destination|drop-?off|going to|unload/i.test(blob)
          || Boolean(el.closest(".MuiAutocomplete-root"));
      }) || null;
    }
    const inputs = ttInputs();
    if (which === "origin") return inputs[0] || null;
    return inputs.find((el) => el !== inputs[0]) || null;
  }

  function visibleOption(match) {
    const options = [...document.querySelectorAll("[role=option], .MuiMenuItem-root, .MuiAutocomplete-option")].filter((el) => {
      if (!shown(el) || el.closest("[aria-hidden='true']")) return false;
      return match(textOf(el));
    });
    return options.find((el) => {
      const rect = el.getBoundingClientRect();
      return rect.width >= 2 && rect.height >= 2;
    }) || options[0] || null;
  }

  function visibleFieldSummary() {
    const bits = [];
    const nodes = [...document.querySelectorAll(".MuiSelect-select, input, textarea, [role=combobox]")];
    for (const el of nodes) {
      if (!shown(el)) continue;
      const box = el.closest(".MuiBox-root");
      const heading = box ? ((textOf(box).match(/^(Origin|Destination|Equipment type)[^A-Za-z]*/i) || [""])[0] || "").replace(/[:\s]+$/, "") : "";
      const label = (el.tagName === "INPUT" || el.tagName === "TEXTAREA")
        ? (el.getAttribute("placeholder") || el.getAttribute("aria-label") || el.value || textOf(el.parentElement) || "input")
        : (textOf(el) || el.getAttribute("aria-label") || "field");
      const item = [heading, String(label).replace(/\s+/g, " ").trim()].filter(Boolean).join(": ").slice(0, 70);
      if (item && !bits.includes(item)) bits.push(item);
      if (bits.length >= 8) break;
    }
    return bits.join("; ") || "none";
  }

  function missingInputReason(which) {
    const label = which === "origin" ? "Origin" : "Destination";
    return `no ${label} input found (visible fields: ${visibleFieldSummary()})`;
  }

  function tsInput(which) {
    const name = which === "origin" ? "pickupLocations" : "deliveryLocations";
    const named = [...document.querySelectorAll(`input[name="${name}"]`)].find((el) => shown(el) && !el.disabled);
    if (named) return named;
    const words = which === "origin"
      ? /pickup location|pickup|\borigin\b|\bfrom\b/i
      : /delivery location|delivery|destination|drop-?off|going to|unload|\bto\b/i;
    const other = which === "origin" ? "deliveryLocations" : "pickupLocations";
    return [...document.querySelectorAll("input, textarea")].find((el) => {
      if (!shown(el) || el.disabled || el.getAttribute("name") === other) return false;
      return words.test(labelBlob(el));
    }) || null;
  }

  function tsLaneTab(which) {
    const wanted = which === "origin" ? /^(pickup|origin|from)$/i : /^(delivery|destination|drop-?off|dropoff)$/i;
    return [...document.querySelectorAll('[role="tab"], button, [role="button"]')].find((el) => shown(el) && wanted.test(textOf(el).trim())) || null;
  }

  async function switchTsLane(which) {
    const tab = tsLaneTab(which);
    if (!tab) return;
    const selected = tab.getAttribute("aria-selected") === "true" || /\b(selected|active|Mui-selected)\b/i.test(String(tab.className || ""));
    if (selected) return;
    if (!callReact(tab, "onClick")) tab.click();
    await sleep(250);
  }

  function tsEditorOpen() {
    const tabs = [...document.querySelectorAll('[role="tab"], button')].filter((el) => shown(el) && /^(pickup|delivery|drop-?off)$/i.test(textOf(el).trim()));
    if (tabs.some((el) => /^pickup$/i.test(textOf(el).trim())) && tabs.some((el) => /^(delivery|drop-?off)$/i.test(textOf(el).trim()))) return true;
    return [...document.querySelectorAll('input[name="pickupLocations"], input[name="deliveryLocations"]')].some((el) => shown(el) && Boolean(el.closest('[role="dialog"], [class*="Popover"], [class*="popover"], [class*="DallasSelectPopover"], [class*="LoadBoardMultiLocation"]')));
  }

  async function closeTsEditor() {
    const deadline = Date.now() + 3500;
    while (Date.now() < deadline && tsEditorOpen()) {
      const popover = [...document.querySelectorAll('[role="dialog"], [class*="Popover"], [class*="popover"], [class*="DallasSelectPopover"], [class*="LoadBoardMultiLocation"]')].find((el) => shown(el));
      const scope = popover || document;
      const apply = [...scope.querySelectorAll("button, [role=button]")].find((el) => shown(el) && /^(apply|done|save|update|search)$/i.test(textOf(el).trim()));
      if (apply) {
        if (!callReact(apply, "onClick")) apply.click();
      } else {
        const neutral = [...document.querySelectorAll("h1, h2, header, [class*='Header'], [class*='header']")].find((el) => shown(el) && !el.closest('[role="dialog"], [class*="Popover"], [class*="popover"]'));
        if (neutral) {
          if (!callReact(neutral, "onClick")) neutral.click();
        }
        const active = document.activeElement;
        if (active && active !== document.body) {
          callReact(active, "onKeyDown", { key: "Escape" });
          active.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        }
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      }
      await sleep(200);
    }
    return { ok: !tsEditorOpen(), reason: tsEditorOpen() ? "location editor stayed open" : "" };
  }

  function tsRoot(which) {
    const input = tsInput(which);
    if (!input) return null;
    return input.closest("[class*='LoadBoardMultiLocationCombobox'], [class*='DallasFormControl'], form, section")
      || input.parentElement?.parentElement
      || input.parentElement;
  }

  async function revealTsInput(which) {
    await switchTsLane(which);
    if (tsInput(which)) return tsInput(which);
    const words = which === "origin"
      ? /pickup location|pickup|origin|\bfrom\b/i
      : /delivery location|delivery|destination|drop-?off|\bto\b/i;
    const trigger = [...document.querySelectorAll('button, [role="button"], [role="combobox"], [aria-haspopup]')].find((el) => shown(el) && words.test(`${textOf(el)} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("placeholder") || ""}`));
    if (!trigger) return null;
    if (!callReact(trigger, "onClick") && !callReact(trigger, "onMouseDown")) trigger.click();
    const deadline = Date.now() + 2500;
    while (Date.now() < deadline) {
      const input = tsInput(which);
      if (input) return input;
      await sleep(150);
    }
    return tsInput(which);
  }

  async function revealTtLane(which) {
    if (ttLaneRoot(which) && (ttInput(which) || ttLaneRoot(which).querySelector(".MuiSelect-select"))) return;
    const chipWords = which === "origin"
      ? /^(origin|pickup|from)\b/i
      : /^(destination|delivery|drop-?off|to|going to|unload)\b/i;
    const chip = [...document.querySelectorAll("button, [role=button], [role=combobox], .MuiChip-root, .MuiChip-label")].find((el) => shown(el) && chipWords.test(textOf(el)));
    if (chip) {
      if (!callReact(chip, "onClick")) chip.click();
      await sleep(300);
    }
    if (!ttLaneRoot(which)) {
      const edit = [...document.querySelectorAll("button, a")].find((el) => shown(el) && /edit search|show search|expand search|show advanced search/i.test(textOf(el)));
      if (edit && /edit search|show search|expand search/i.test(textOf(edit))) {
        if (!callReact(edit, "onClick")) edit.click();
        await sleep(400);
      }
    }
  }

  async function ensureTtAddressMode(which) {
    await revealTtLane(which);
    const root = ttLaneRoot(which);
    const select = (root && [...root.querySelectorAll(".MuiSelect-select")].find((el) => shown(el)))
      || [...document.querySelectorAll(".MuiSelect-select")].filter((el) => shown(el))[which === "origin" ? 0 : 1];
    if (!select) return Boolean(ttInput(which));
    if (/^\s*address\s*$/i.test(textOf(select)) && ttInput(which)) return true;
    if (!/^\s*address\s*$/i.test(textOf(select)) || !ttInput(which)) {
      if (!callReact(select, "onMouseDown")) {
        select.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window, button: 0 }));
      }
      const deadline = Date.now() + 2500;
      let option = null;
      while (Date.now() < deadline) {
        option = visibleOption((text) => /^\s*address\s*$/i.test(text));
        if (option) break;
        await sleep(150);
      }
      if (option) {
        if (!callReact(option, "onClick")) option.click();
        await sleep(250);
      }
    }
    const inputDeadline = Date.now() + 2500;
    while (Date.now() < inputDeadline) {
      if (ttInput(which)) return true;
      await sleep(150);
    }
    return Boolean(ttInput(which));
  }

  function fieldText(board, which) {
    if (board === "truckertools") {
      const input = ttInput(which);
      const root = input && (input.closest(".MuiAutocomplete-root") || input.parentElement);
      return `${input && input.value ? input.value : ""} ${root ? textOf(root) : ""}`;
    }
    const input = tsInput(which);
    const root = tsRoot(which);
    return `${input && input.value ? input.value : ""} ${root ? textOf(root) : ""}`;
  }

  function kept(board, which, city, state) {
    return placeMatches(fieldText(board, which), city, state);
  }

  async function clearField(board, which, input) {
    const root = board === "truckertools"
      ? (input.closest(".MuiAutocomplete-root") || input.parentElement)
      : tsRoot(which);
    if (root) {
      const buttons = [...root.querySelectorAll("button")].filter((el) => shown(el));
      for (const button of buttons) {
        const label = `${button.getAttribute("aria-label") || ""} ${textOf(button)}`;
        if (!/clear|remove|delete|×/i.test(label) && !/removeTagButton/i.test(button.className || "")) continue;
        if (!callReact(button, "onClick")) button.click();
        await sleep(120);
      }
    }
    const current = board === "truckertools" ? ttInput(which) : tsInput(which);
    if (!current || !current.value) return current || input;
    setNativeValue(current, "");
    if (!callReact(current, "onChange")) {
      current.dispatchEvent(new InputEvent("input", { bubbles: true, data: "", inputType: "deleteContentBackward" }));
    }
    await sleep(80);
    return (board === "truckertools" ? ttInput(which) : tsInput(which)) || current;
  }

  async function typePlace(input, typed) {
    input.focus();
    callReact(input, "onFocus");
    callReact(input, "onMouseDown");
    input.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    input.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    input.click();
    setNativeValue(input, typed);
    if (!callReact(input, "onChange")) {
      input.dispatchEvent(new InputEvent("input", { bubbles: true, data: typed, inputType: "insertText" }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
    callReact(input, "onKeyUp", { key: typed.slice(-1) || "a" });
  }

  async function chooseOption(option) {
    if (callReact(option, "onClick")) return;
    option.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
    option.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
    option.click();
  }

  async function keyboardFallback(input) {
    if (!callReact(input, "onKeyDown", { key: "ArrowDown" })) {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    }
    await sleep(200);
    if (!callReact(input, "onKeyDown", { key: "Enter" })) {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    }
    await sleep(250);
  }

  async function fill(board, which, value) {
    const label = which === "origin" ? "Origin" : "Destination";
    const query = parsePlace(value);
    if (!query.city) return { ok: false, reason: missingInputReason(which) };
    if (board === "truckertools") {
      const searchReady = [...document.querySelectorAll("button")].some((el) => shown(el) && /^\s*search\s*$/i.test(textOf(el)));
      if (!searchReady) {
        const edit = [...document.querySelectorAll("button, a")].find((el) => shown(el) && /edit search|show search|expand search/i.test(textOf(el)));
        if (edit) {
          if (!callReact(edit, "onClick")) edit.click();
          await sleep(400);
        }
      }
      if (!(await ensureTtAddressMode(which))) {
        return { ok: false, reason: missingInputReason(which) };
      }
    }
    let input = board === "truckertools" ? ttInput(which) : await revealTsInput(which);
    if (!input) return { ok: false, reason: missingInputReason(which) };
    if (kept(board, which, query.city, query.state)) {
      return { ok: true, reason: "", value: fieldText(board, which) };
    }
    input = await clearField(board, which, input) || input;
    await typePlace(input, query.typed);
    const deadline = Date.now() + 7000;
    let match = null;
    let sawOption = false;
    while (Date.now() < deadline) {
      const ranked = optionNodes()
        .map((el) => ({ el, score: optionScore(textOf(el), query.city, query.state) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score);
      if (optionNodes().length) sawOption = true;
      if (ranked[0]) {
        match = ranked[0].el;
        break;
      }
      await sleep(200);
    }
    if (match) await chooseOption(match);
    else if (sawOption || optionNodes().length) await keyboardFallback(input);
    const settle = Date.now() + 1500;
    while (Date.now() < settle) {
      if (kept(board, which, query.city, query.state)) return { ok: true, reason: "", value: fieldText(board, which) };
      await sleep(150);
    }
    if (kept(board, which, query.city, query.state)) return { ok: true, reason: "", value: fieldText(board, which) };
    const typedInput = board === "truckertools" ? ttInput(which) : tsInput(which);
    if (typedInput && placeMatches(typedInput.value, query.city, query.state)) {
      return { ok: true, reason: "", value: typedInput.value };
    }
    if (!sawOption && !optionNodes().length) return { ok: false, reason: "no dropdown options appeared after typing" };
    if (!match) return { ok: false, reason: `dropdown options did not match "${query.typed}"` };
    return { ok: false, reason: `${label} field did not keep "${query.typed}"` };
  }

  async function close(board) {
    if (board !== "trucksmarter") return { ok: true, reason: "" };
    return closeTsEditor();
  }

  function clickTtControl(el) {
    if (!el) return false;
    if (reactClick(el)) return true;
    return leftClick(el);
  }

  function ttButton(match) {
    return [...document.querySelectorAll("button, a, [role=button]")].find((el) => shown(el) && match(textOf(el))) || null;
  }

  function ttLabelText(input) {
    if (!input) return "";
    const labelled = input.id ? document.querySelector(`label[for="${CSS.escape(input.id)}"]`) : null;
    const form = input.closest(".MuiFormControl-root, .MuiTextField-root, label, div");
    return [labelled && textOf(labelled), input.getAttribute("aria-label"), input.getAttribute("placeholder"), form && textOf(form).slice(0, 80)]
      .filter(Boolean)
      .join(" ");
  }

  function ttRadiusInput(which) {
    const wanted = which === "origin" ? /origin search radius|dh-?o|origin (deadhead|radius)/i : /destination search radius|dh-?d|dest(?:ination)? (deadhead|radius)/i;
    const inputs = [...document.querySelectorAll("input")].filter((el) => shown(el) && !el.disabled);
    return inputs.find((el) => wanted.test(ttLabelText(el))) || null;
  }

  function ttRadiusSummary() {
    const bits = [];
    for (const el of document.querySelectorAll("input, select, [role=combobox], [role=listbox], button")) {
      if (!shown(el)) continue;
      const label = el.tagName === "INPUT" || el.tagName === "SELECT"
        ? `${ttLabelText(el)}=${el.value || ""}`.replace(/\s+/g, " ").trim()
        : textOf(el);
      if (!/radius|deadhead|dh-?o|dh-?d|advanced search|mile/i.test(label)) continue;
      const item = label.slice(0, 70);
      if (item && !bits.includes(item)) bits.push(item);
      if (bits.length >= 8) break;
    }
    const options = [...document.querySelectorAll("[role=option], .MuiMenuItem-root, option")]
      .filter((el) => shown(el))
      .map((el) => textOf(el))
      .filter((text) => /^\d+\s*(mi|miles)?$/i.test(text))
      .slice(0, 8);
    if (options.length) bits.push(`options: ${options.join(", ")}`);
    return bits.join("; ") || "none";
  }

  function radiusTiers(root) {
    const scope = root || document;
    const nodes = [...scope.querySelectorAll("[role=option], .MuiMenuItem-root, option, button, [role=button]")];
    const tiers = [];
    for (const el of nodes) {
      if (!shown(el)) continue;
      const text = textOf(el);
      const match = text.match(/^(\d+)\s*(mi|miles)?$/i);
      if (!match) continue;
      const miles = Number(match[1]);
      if (!Number.isFinite(miles) || miles <= 0 || miles > 999) continue;
      if (!tiers.some((item) => item.miles === miles)) tiers.push({ miles, el, text });
    }
    return tiers.sort((a, b) => a.miles - b.miles);
  }

  function pickRadiusTier(requested, tiers) {
    const want = Number(requested);
    if (!tiers.length || !Number.isFinite(want)) return null;
    const exact = tiers.find((item) => item.miles === want);
    if (exact) return exact;
    const higher = tiers.find((item) => item.miles >= want);
    if (higher) return higher;
    return tiers.slice().sort((a, b) => Math.abs(a.miles - want) - Math.abs(b.miles - want) || a.miles - b.miles)[0] || null;
  }

  function reactChangeTarget(input) {
    let node = input;
    for (let depth = 0; node && depth < 5; depth += 1) {
      const props = reactProps(node);
      if (props && typeof props.onChange === "function") return node;
      node = node.parentElement;
    }
    return input;
  }

  function setTtNumber(input, value) {
    if (!input) return false;
    const next = String(value);
    input.focus();
    callReact(input, "onFocus");
    setNativeValue(input, next);
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: next, inputType: "insertText" }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    const target = reactChangeTarget(input);
    const props = reactProps(target);
    if (props && typeof props.onChange === "function") props.onChange(fakeEvent(input, "change"));
    callReact(input, "onBlur");
    input.dispatchEvent(new Event("blur", { bubbles: true }));
    return String(input.value) === next || Number(input.value) === Number(next);
  }

  async function openTtSearchForm() {
    const searchReady = [...document.querySelectorAll("button")].some((el) => shown(el) && /^\s*search\s*$/i.test(textOf(el)));
    if (searchReady) return true;
    const edit = ttButton((text) => /edit search|show search|expand search/i.test(text));
    if (edit) {
      leftClick(edit);
      await sleep(350);
      if (![...document.querySelectorAll("button")].some((el) => shown(el) && /^\s*search\s*$/i.test(textOf(el)))) reactClick(edit);
      await sleep(350);
    }
    const deadline = Date.now() + 2500;
    while (Date.now() < deadline) {
      if ([...document.querySelectorAll("button")].some((el) => shown(el) && /^\s*search\s*$/i.test(textOf(el)))) return true;
      await sleep(150);
    }
    return [...document.querySelectorAll("button")].some((el) => shown(el) && /^\s*search\s*$/i.test(textOf(el)));
  }

  async function openTtAdvancedSearch() {
    if (ttRadiusInput("origin") || ttRadiusInput("destination")) return true;
    const hide = ttButton((text) => /^hide advanced search$/i.test(text));
    if (hide && (ttRadiusInput("origin") || ttRadiusInput("destination"))) return true;
    const show = ttButton((text) => /^show advanced search$/i.test(text));
    if (show) {
      leftClick(show);
      await sleep(350);
      if (!(ttRadiusInput("origin") || ttRadiusInput("destination"))) reactClick(show);
      await sleep(350);
    }
    const deadline = Date.now() + 2500;
    while (Date.now() < deadline) {
      if (ttRadiusInput("origin") || ttRadiusInput("destination")) return true;
      await sleep(150);
    }
    return Boolean(ttRadiusInput("origin") || ttRadiusInput("destination"));
  }

  async function applyTtRadiusField(which, requested) {
    const want = Number(requested);
    if (!Number.isFinite(want) || want <= 0) return { ok: true, applied: null, reason: "" };
    let input = ttRadiusInput(which);
    if (!input) {
      const box = ttLaneRoot(which);
      const trigger = box && [...box.querySelectorAll("input, select, [role=combobox], button")].find((el) => shown(el) && /radius|deadhead|dh-?o|dh-?d|miles/i.test(`${ttLabelText(el)} ${textOf(el)}`));
      if (trigger) {
        leftClick(trigger);
        await sleep(300);
      }
      const tiers = radiusTiers(box || document);
      const picked = pickRadiusTier(want, tiers);
      if (picked) {
        leftClick(picked.el);
        await sleep(250);
        return { ok: true, applied: picked.miles, reason: "" };
      }
      input = ttRadiusInput(which);
    }
    if (input && (input.tagName === "SELECT" || input.getAttribute("role") === "combobox" || input.readOnly)) {
      leftClick(input);
      await sleep(300);
      const tiers = radiusTiers(document);
      const picked = pickRadiusTier(want, tiers);
      if (!picked) return { ok: false, applied: null, reason: `${which === "origin" ? "DH-O" : "DH-D"} tier not found` };
      leftClick(picked.el);
      await sleep(250);
      return { ok: true, applied: picked.miles, reason: "" };
    }
    if (!input) return { ok: false, applied: null, reason: `${which === "origin" ? "Origin" : "Destination"} search radius input not found` };
    if (!setTtNumber(input, want)) return { ok: false, applied: Number(input.value) || null, reason: `${which === "origin" ? "DH-O" : "DH-D"} input did not keep ${want}` };
    const deadline = Date.now() + 1200;
    while (Date.now() < deadline) {
      input = ttRadiusInput(which) || input;
      if (Number(input.value) === want) return { ok: true, applied: want, reason: "" };
      await sleep(100);
    }
    return { ok: Number(input.value) === want, applied: Number(input.value) || null, reason: Number(input.value) === want ? "" : `${which === "origin" ? "DH-O" : "DH-D"} stayed at ${input.value || "empty"}` };
  }

  function ttSearchState() {
    try {
      let raw = String(location.hash || "").replace(/^#load-search=/, "");
      if (!raw) return null;
      raw = decodeURIComponent(raw);
      let parsed = JSON.parse(raw);
      if (typeof parsed === "string") parsed = JSON.parse(parsed);
      const state = parsed && parsed.state ? parsed.state : parsed;
      return state && typeof state === "object" ? state : null;
    } catch {
      return null;
    }
  }

  function ttDraftRadius() {
    const state = ttSearchState();
    const draft = state && state.loadSearchDraft ? state.loadSearchDraft : null;
    if (!draft) return null;
    return {
      origin: draft.originSearchRadius,
      destination: draft.destinationSearchRadius,
      weight: draft.weight,
      length: draft.length,
    };
  }

  async function waitForTtDraft(expected) {
    const deadline = Date.now() + 5000;
    let last = ttDraftRadius();
    while (Date.now() < deadline) {
      last = ttDraftRadius();
      const originOk = expected.origin == null || (last && Number(last.origin) === Number(expected.origin));
      const destOk = expected.destination == null || (last && Number(last.destination) === Number(expected.destination));
      const weightOk = expected.weight == null || (last && Number(last.weight) === Number(expected.weight));
      const lengthOk = expected.length == null || (last && Number(last.length) === Number(expected.length));
      if (originOk && destOk && weightOk && lengthOk) return { ok: true, draft: last };
      await sleep(150);
    }
    return { ok: false, draft: last };
  }

  async function radius(filters) {
    const originMiles = filters && filters.origin ? Number(filters.maxDeadhead) : null;
    const destMiles = filters && filters.destination ? Number(filters.destDeadhead || filters.maxDeadhead) : null;
    if (!(await openTtSearchForm())) {
      return { ok: false, reason: `search form stayed closed (radius controls: ${ttRadiusSummary()})`, origin: null, destination: null, seen: ttRadiusSummary() };
    }
    if ((originMiles || destMiles) && !(await openTtAdvancedSearch())) {
      return { ok: false, reason: `advanced search did not open (radius controls: ${ttRadiusSummary()})`, origin: null, destination: null, seen: ttRadiusSummary() };
    }
    const origin = originMiles ? await applyTtRadiusField("origin", originMiles) : { ok: true, applied: null, reason: "" };
    const destination = destMiles ? await applyTtRadiusField("destination", destMiles) : { ok: true, applied: null, reason: "" };
    if (filters && filters.maxWeightLbs) {
      const weight = [...document.querySelectorAll("input")].find((el) => shown(el) && /max weight/i.test(ttLabelText(el)));
      if (weight) setTtNumber(weight, filters.maxWeightLbs);
    }
    if (filters && filters.lengthFt) {
      const length = [...document.querySelectorAll("input")].find((el) => shown(el) && /max length/i.test(ttLabelText(el)));
      if (length) setTtNumber(length, filters.lengthFt);
    }
    const drafted = await waitForTtDraft({
      origin: origin.applied,
      destination: destination.applied,
      weight: null,
      length: null,
    });
    const originInput = ttRadiusInput("origin");
    const destInput = ttRadiusInput("destination");
    const originOk = !originMiles || (origin.ok && drafted.ok && (!originInput || Number(originInput.value) === Number(origin.applied || originMiles)));
    const destOk = !destMiles || (destination.ok && drafted.ok && (!destInput || Number(destInput.value) === Number(destination.applied || destMiles)));
    const seen = `${ttRadiusSummary()}; draft ${drafted.draft ? `${drafted.draft.origin ?? "empty"}/${drafted.draft.destination ?? "empty"}` : "unreadable"}`;
    if (originOk && destOk) {
      return {
        ok: true,
        reason: "",
        origin: origin.applied,
        destination: destination.applied,
        seen,
      };
    }
    const misses = [];
    if (!originOk) misses.push("DH-O");
    if (!destOk) misses.push("DH-D");
    const detail = [origin.reason, destination.reason, drafted.ok ? "" : "search draft did not keep the radius"].filter(Boolean).join("; ");
    return {
      ok: false,
      reason: `${misses.join(", ")} did not apply${detail ? ` (${detail})` : ""} (radius controls: ${seen})`,
      origin: origin.applied,
      destination: destination.applied,
      seen,
    };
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

  function laidOut(el) {
    if (!shown(el)) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  }

  function tsClearButton(root) {
    const scope = root || document;
    return [...scope.querySelectorAll('button, [role="button"]')].find((el) => {
      if (!shown(el)) return false;
      const label = `${el.getAttribute("aria-label") || ""} ${textOf(el)}`.replace(/\s+/g, " ").trim();
      return /clear value|clear selection|^clear$/i.test(label) || /^[×x]$/i.test(textOf(el));
    }) || null;
  }

  function tsTrailerLabel() {
    return [...document.querySelectorAll("label, span, div, p, legend")].find((el) => shown(el) && /^\s*trailer types?\s*\*?\s*$/i.test(textOf(el))) || null;
  }

  function tsTrailerRoot() {
    const label = tsTrailerLabel();
    if (!label) return null;
    let node = label.parentElement;
    while (node && node !== document.body) {
      const text = textOf(node);
      if (/trailer type/i.test(text) && text.length < 400 && !/pickup date|delivery location/i.test(text)) return node;
      node = node.parentElement;
    }
    return label.closest("label, div, section, form") || label.parentElement;
  }

  function isTsClearControl(el) {
    if (!el) return false;
    const label = `${el.getAttribute("aria-label") || ""} ${textOf(el)}`.replace(/\s+/g, " ").trim();
    return /clear value|clear selection|^clear$/i.test(label) || /^[×x]$/i.test(textOf(el));
  }

  function tsTrailerTrigger() {
    const named = [...document.querySelectorAll('[name="trailerTypes"], [data-name="trailerTypes"]')].find((el) => shown(el) && !isTsClearControl(el));
    if (named) {
      const clickable = named.closest('[role="combobox"], [aria-haspopup], button, [role="button"]') || named;
      if (!isTsClearControl(clickable)) return clickable;
    }
    const root = tsTrailerRoot();
    if (root) {
      const combo = [...root.querySelectorAll('[role="combobox"], [aria-haspopup="listbox"], [aria-haspopup="true"], [aria-haspopup="menu"]')].find((el) => shown(el) && !isTsClearControl(el));
      if (combo) return combo;
      const field = [...root.querySelectorAll("button, [role=button], [class*='DallasSelect'], [class*='Select']")].find((el) => {
        if (!shown(el) || isTsClearControl(el)) return false;
        const label = `${el.getAttribute("aria-label") || ""} ${textOf(el)}`;
        return /trailer type|dry van|reefer|flatbed|select an option|\([A-Z0-9]+\)/i.test(label) || Boolean(el.getAttribute("aria-haspopup"));
      });
      if (field) return field;
    }
    return [...document.querySelectorAll('[role="combobox"], button, [aria-haspopup]')].find((el) => shown(el) && !isTsClearControl(el) && /trailer type/i.test(`${textOf(el)} ${el.getAttribute("aria-label") || ""}`)) || null;
  }

  function stripTsClearGlyph(text) {
    return String(text || "")
      .replace(/×/g, " ")
      .replace(/(^|\s)x(\s|$)/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function tsTrailerText() {
    const trigger = tsTrailerTrigger();
    const raw = trigger ? textOf(trigger) : "";
    const cleaned = stripTsClearGlyph(raw.replace(/trailer types?\s*\*?/ig, " "));
    const exact = TS_TRAILER_OPTIONS.find((label) => cleaned === label || cleaned.includes(label));
    if (exact) return exact;
    const many = cleaned.match(/\((\d+)\)\s*trailer types/i);
    if (many) return `(${many[1]}) trailer types`;
    if (cleaned) return cleaned;
    const root = tsTrailerRoot();
    const fallback = root ? stripTsClearGlyph(textOf(root).replace(/trailer types?\s*\*?/ig, " ")) : "";
    return TS_TRAILER_OPTIONS.find((label) => fallback === label) || fallback;
  }

  function tsTrailerMatches(labels) {
    if (!labels || !labels.length) return true;
    const text = tsTrailerText();
    if (!text || /select an option/i.test(text)) return false;
    if (labels[0] === "ALL") return /^\(10\)\s*trailer types$/i.test(text) || TS_TRAILER_OPTIONS.every((label) => text.includes(label) || tsTrailerText() === "(10) trailer types");
    if (labels.length === 1) return text === labels[0] || text.includes(labels[0]);
    return new RegExp(`^\\(${labels.length}\\)\\s*trailer types$`, "i").test(text);
  }

  function tsOptionNode(label) {
    const wanted = String(label || "").replace(/\s+/g, " ").trim();
    const nodes = [...document.querySelectorAll('span[class*="DallasText_root"], [role="option"], [class*="dallas-option-item"], [role="menuitemcheckbox"], [role="menuitem"], li, button')];
    const usable = (el) => {
      if (!laidOut(el)) return false;
      const trigger = tsTrailerTrigger();
      if (trigger && trigger.contains(el) && !el.closest('[role="listbox"], [role="dialog"], [class*="Popover"], [class*="popover"], [class*="DallasSelectPopover"]')) return false;
      return true;
    };
    return nodes.find((el) => usable(el) && textOf(el) === wanted)
      || nodes.find((el) => usable(el) && textOf(el).startsWith(wanted) && textOf(el).length <= wanted.length + 8)
      || null;
  }

  function tsOptionRow(node) {
    if (!node) return null;
    return node.closest('[role="option"], [class*="dallas-option-item"], [role="menuitemcheckbox"], [role="menuitem"], li, button')
      || node.parentElement
      || node;
  }

  function tsVisibleTrailerLabels() {
    return TS_TRAILER_OPTIONS.filter((label) => Boolean(tsOptionNode(label)));
  }

  async function openTsTrailerMenu() {
    if (tsVisibleTrailerLabels().length) return { ok: true, reason: "" };
    const trigger = tsTrailerTrigger();
    if (!trigger) return { ok: false, reason: "no trigger found" };
    leftClick(trigger);
    const deadline = Date.now() + 1800;
    while (Date.now() < deadline) {
      if (tsVisibleTrailerLabels().length) return { ok: true, reason: "" };
      await sleep(150);
    }
    reactClick(trigger);
    const retry = Date.now() + 1800;
    while (Date.now() < retry) {
      if (tsVisibleTrailerLabels().length) return { ok: true, reason: "" };
      await sleep(150);
    }
    return { ok: false, reason: "menu did not open" };
  }

  async function clearTsTrailer() {
    const text = tsTrailerText();
    if (!text || /select an option/i.test(text)) return true;
    const root = tsTrailerRoot() || document;
    const button = tsClearButton(root);
    if (!button) return false;
    leftClick(button);
    reactClick(button);
    await sleep(250);
    const deadline = Date.now() + 1500;
    while (Date.now() < deadline) {
      const next = tsTrailerText();
      if (!next || /select an option/i.test(next)) return true;
      await sleep(100);
    }
    return !tsTrailerText() || /select an option/i.test(tsTrailerText());
  }

  async function chooseTsTrailerLabel(label) {
    const opened = await openTsTrailerMenu();
    if (!opened.ok) return opened;
    const node = tsOptionNode(label);
    if (!node) return { ok: false, reason: `option not found; saw: ${tsVisibleTrailerLabels().join(", ") || "none"}` };
    const row = tsOptionRow(node);
    leftClick(row);
    reactClick(row);
    await sleep(200);
    if (tsTrailerText().includes(label) || tsTrailerMatches([label]) || /^\(\d+\)\s*trailer types$/i.test(tsTrailerText())) {
      return { ok: true, reason: "" };
    }
    leftClick(node);
    reactClick(node);
    await sleep(200);
    if (tsTrailerText().includes(label) || tsTrailerMatches([label]) || /^\(\d+\)\s*trailer types$/i.test(tsTrailerText())) {
      return { ok: true, reason: "" };
    }
    return { ok: false, reason: `option not found; saw: ${tsVisibleTrailerLabels().join(", ") || tsTrailerText() || "none"}` };
  }

  async function trailer(labels) {
    const wanted = Array.isArray(labels) ? labels.filter(Boolean) : [];
    if (!wanted.length) return { ok: true, reason: "", seen: [], selected: "" };
    await closeTsEditor();
    if (tsTrailerMatches(wanted)) {
      return { ok: true, reason: "", seen: wanted.slice(), selected: tsTrailerText() };
    }
    if (!tsTrailerTrigger()) return { ok: false, reason: "no trigger found", seen: [], selected: tsTrailerText() };
    if (tsTrailerText() && !/select an option/i.test(tsTrailerText())) {
      await clearTsTrailer();
      await sleep(200);
      if (tsTrailerMatches(wanted)) {
        return { ok: true, reason: "", seen: wanted.slice(), selected: tsTrailerText() };
      }
    }
    const opened = await openTsTrailerMenu();
    if (!opened.ok) {
      if (tsTrailerMatches(wanted)) return { ok: true, reason: "", seen: wanted.slice(), selected: tsTrailerText() };
      return { ok: false, reason: opened.reason, seen: tsVisibleTrailerLabels(), selected: tsTrailerText() };
    }
    const seen = tsVisibleTrailerLabels();
    const targets = wanted[0] === "ALL" ? (seen.length ? seen : TS_TRAILER_OPTIONS.slice()) : wanted;
    for (const label of targets) {
      const chosen = await chooseTsTrailerLabel(label);
      if (!chosen.ok && wanted[0] !== "ALL") {
        return { ok: false, reason: chosen.reason, seen: chosen.reason.includes("saw:") ? seen : tsVisibleTrailerLabels(), selected: tsTrailerText() };
      }
    }
    await sleep(200);
    if (tsVisibleTrailerLabels().length) {
      const header = tsTrailerLabel();
      if (header) leftClick(header);
      else document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await sleep(150);
    }
    if (tsTrailerMatches(wanted) || (wanted.length === 1 && tsTrailerText().includes(wanted[0]))) {
      return { ok: true, reason: "", seen, selected: tsTrailerText() };
    }
    if (!seen.length) return { ok: false, reason: "menu did not open", seen, selected: tsTrailerText() };
    const missing = targets.filter((label) => !seen.includes(label) && !tsTrailerText().includes(label));
    if (missing.length) return { ok: false, reason: `option not found; saw: ${seen.join(", ") || "none"}`, seen, selected: tsTrailerText() };
    return { ok: false, reason: `option not found; saw: ${seen.join(", ") || tsTrailerText() || "none"}`, seen, selected: tsTrailerText() };
  }

  window.__hauldeskPlace = { version: VERSION, revision: REVISION, fill, close, radius, trailer };
})();
