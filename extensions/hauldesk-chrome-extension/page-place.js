(() => {
  const VERSION = "1.0.13";
  if (window.__hauldeskPlace && window.__hauldeskPlace.version === VERSION) return;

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
      buttons: type === "mousedown" ? 1 : 0,
      key: extra && extra.key,
      preventDefault() {},
      stopPropagation() {},
      persist() {},
      nativeEvent: { target: el, button: 0 },
      isDefaultPrevented() { return false; },
      isPropagationStopped() { return false; },
    };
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

  window.__hauldeskPlace = { version: VERSION, fill, close };
})();
