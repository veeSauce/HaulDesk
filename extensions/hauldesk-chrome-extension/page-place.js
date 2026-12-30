(() => {
  const VERSION = "1.0.16";
  const REVISION = "verify-visible-controls";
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

  function tsFieldLabel(which) {
    const exact = which === "origin" ? "LoadBoardSearchForm_pickup" : "LoadBoardSearchForm_delivery";
    return document.querySelector(`label[class*="${exact}"], [class*="${exact}"]`);
  }

  function tsInput(which) {
    const name = which === "origin" ? "pickupLocations" : "deliveryLocations";
    const label = tsFieldLabel(which);
    const scoped = label && [...label.querySelectorAll(`input[name="${name}"][role="combobox"], input[name="${name}"]`)].find((el) => shown(el) && !el.disabled);
    if (scoped) return scoped;
    const named = [...document.querySelectorAll(`input[name="${name}"][role="combobox"], input[name="${name}"]`)].find((el) => shown(el) && !el.disabled);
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

  function tsListbox(which) {
    const input = tsInput(which);
    const id = input && input.getAttribute("aria-controls");
    if (id) {
      const controlled = document.getElementById(id);
      if (controlled) return controlled;
    }
    return [...document.querySelectorAll('[class*="DallasComboboxPopover"], [role="listbox"]')].find((el) => laidOut(el) && /search supports cities|,\s*[A-Z]{2}\b/.test(textOf(el))) || null;
  }

  function tsListboxOpen(which) {
    const input = tsInput(which);
    if (input && input.getAttribute("aria-expanded") === "true") return true;
    const list = tsListbox(which);
    return Boolean(list && laidOut(list) && (list.getAttribute("role") === "listbox" || list.querySelector('[role="option"], [class*="dallas-option-item"]')));
  }

  function tsLocationMenuOpen() {
    if (tsListboxOpen("origin") || tsListboxOpen("destination")) return true;
    return [...document.querySelectorAll('[role="listbox"], [role="option"], [class*="dallas-option-item"], [class*="DallasComboboxPopover"]')].some((el) => {
      if (!laidOut(el)) return false;
      const text = textOf(el);
      if (/trailer type|\([A-Z0-9]+\)\s*(dry van|reefer|flatbed|box truck)/i.test(text)) return false;
      return /search supports cities|,\s*[A-Z]{2}\b/.test(text) || Boolean(el.closest('[class*="LoadBoardMultiLocation"], [class*="DallasComboboxPopover"], [class*="Popover"], [class*="popover"]'));
    });
  }

  function tsEditorOpen() {
    const tabs = [...document.querySelectorAll('[role="tab"], button')].filter((el) => shown(el) && /^(pickup|delivery|drop-?off)$/i.test(textOf(el).trim()));
    if (tabs.some((el) => /^pickup$/i.test(textOf(el).trim())) && tabs.some((el) => /^(delivery|drop-?off)$/i.test(textOf(el).trim()))) return true;
    if (tsLocationMenuOpen()) return true;
    return [...document.querySelectorAll('input[name="pickupLocations"], input[name="deliveryLocations"]')].some((el) => shown(el) && Boolean(el.closest('[role="dialog"], [class*="Popover"], [class*="popover"], [class*="DallasSelectPopover"]')));
  }

  async function closeTsEditor() {
    const deadline = Date.now() + 3500;
    while (Date.now() < deadline && tsEditorOpen()) {
      const popover = [...document.querySelectorAll('[role="dialog"], [class*="Popover"], [class*="popover"], [class*="DallasSelectPopover"], [class*="LoadBoardMultiLocation"]')].find((el) => shown(el));
      const scope = popover || document;
      const apply = [...scope.querySelectorAll("button, [role=button]")].find((el) => shown(el) && /^(apply|done|save|update)$/i.test(textOf(el).trim()));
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
    if (!input) return tsFieldLabel(which);
    return tsFieldLabel(which)
      || input.closest("[class*='LoadBoardSearchForm_pickup'], [class*='LoadBoardSearchForm_delivery'], [class*='LoadBoardMultiLocationCombobox'], label")
      || input.parentElement?.parentElement
      || input.parentElement;
  }

  function tsStack(which) {
    const root = tsRoot(which);
    if (!root) return null;
    return root.querySelector("[class*='LoadBoardMultiLocationCombobox_InternalUseOnly_stack'], [class*='InternalUseOnly_stack']") || root;
  }

  function tsSelectedNodes(which) {
    const stack = tsStack(which);
    const input = tsInput(which);
    if (!stack) return [];
    const found = [];
    for (const button of stack.querySelectorAll("button[class*='removeTagButton'], button[class*='RemoveTag']")) {
      const host = button.parentElement;
      if (host && host !== stack && !found.includes(host)) found.push(host);
    }
    for (const span of stack.querySelectorAll("span[class*='DallasText_root'], span[class*='DallasText'], span, .chip, [class*='chip'], [class*='Chip']")) {
      if (input && (span === input || span.contains(input) || input.contains(span))) continue;
      if (input && (input.compareDocumentPosition(span) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      const text = textOf(span);
      if (!text || /^(pickup|delivery|origin|destination)\b/i.test(text)) continue;
      if (!/,\s*[A-Z]{2}\b/.test(text) && !span.querySelector("button[class*='removeTagButton']")) continue;
      if (found.some((node) => node.contains(span) || span.contains(node))) continue;
      found.push(span);
    }
    if (!found.length && input) {
      let sibling = input.previousElementSibling;
      while (sibling) {
        const text = textOf(sibling);
        if (/,\s*[A-Z]{2}\b/.test(text) && !/^(pickup|delivery)\b/i.test(text)) found.push(sibling);
        sibling = sibling.previousElementSibling;
      }
    }
    return found;
  }

  function tsSelectedText(which) {
    return tsSelectedNodes(which).map((node) => textOf(node)).join(" ");
  }

  function tsRemoveButtons(which) {
    const root = tsRoot(which);
    if (!root) return [];
    return [...root.querySelectorAll("button[class*='removeTagButton'], button[class*='RemoveTag'], button[aria-label*='Remove'], button[aria-label*='remove']")].filter((el) => shown(el));
  }

  function tsOptionNodes(which) {
    const list = tsListbox(which);
    const scope = list || document;
    const nodes = [...scope.querySelectorAll('[role="option"], [class*="dallas-option-item"]')];
    const seen = new Set();
    return nodes.filter((el) => {
      if (!shown(el) || seen.has(el)) return false;
      const text = textOf(el);
      if (!text || text.length > 140) return false;
      if ([...el.querySelectorAll('[role="option"], [class*="dallas-option-item"]')].some((child) => child !== el && shown(child))) return false;
      seen.add(el);
      return true;
    });
  }

  async function pressTsKey(input, key) {
    if (!input) return;
    input.focus();
    callReact(input, "onKeyDown", { key });
    input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    input.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
  }

  async function clearTsSelection(which) {
    let input = tsInput(which);
    if (!input) return null;
    leftClick(input);
    callReact(input, "onFocus");
    input.focus();
    await sleep(160);
    for (let step = 0; step < 10; step += 1) {
      const buttons = tsRemoveButtons(which);
      if (buttons.length) {
        leftClick(buttons[0]);
        callReact(buttons[0], "onMouseDown");
        callReact(buttons[0], "onClick");
        await sleep(120);
        continue;
      }
      if (!tsSelectedNodes(which).length) break;
      input = tsInput(which) || input;
      if (input.value) await clearInputText(input);
      await pressTsKey(input, "Backspace");
      await sleep(80);
      await pressTsKey(input, "Backspace");
      await pressTsKey(input, "Delete");
      await sleep(120);
    }
    input = tsInput(which) || input;
    if (input && input.value) await clearInputText(input);
    input = tsInput(which) || input;
    if (input && input.value) await clearInputText(input);
    return input;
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

  function placeRoot(board, which, input) {
    if (board === "truckertools") return (input && (input.closest(".MuiAutocomplete-root") || input.closest(".MuiBox-root"))) || ttLaneRoot(which) || (input && input.parentElement);
    return tsRoot(which) || (input && input.parentElement);
  }

  function placeChipPresent(board, which, input) {
    const root = placeRoot(board, which, input);
    if (!root) return false;
    if (board === "trucksmarter") {
      if (tsSelectedNodes(which).length) return true;
      const text = textOf(root);
      return /[×•]/.test(text) || Boolean(root.querySelector("[class*='chip'], [class*='Chip'], [class*='removeTagButton'], [aria-label*='Remove'], [aria-label*='remove']"));
    }
    return Boolean(root.querySelector(".MuiChip-root, .MuiAutocomplete-tag"));
  }

  function placeClean(board, which, city, state) {
    const input = board === "truckertools" ? ttInput(which) : tsInput(which);
    if (!kept(board, which, city, state)) return false;
    if (board === "trucksmarter") {
      const selected = tsSelectedText(which);
      const cities = selected.match(/[A-Za-z][A-Za-z .'-]*,\s*[A-Z]{2}\b/g) || [];
      if (cities.length > 1) return false;
      if (selected) return placeMatches(selected, city, state);
      const value = String(input && input.value || "").trim();
      return !value && placeMatches(fieldText(board, which), city, state);
    }
    const value = String(input && input.value || "");
    const hits = city ? (value.toLowerCase().match(new RegExp(city.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []) : [];
    return hits.length <= 1;
  }

  function chipHost(el) {
    return el && el.closest("[class*='chip'], [class*='Chip'], [class*='tag'], [class*='Tag'], [class*='pill'], [class*='Pill'], .MuiChip-root");
  }

  function chipRemoveControl(chip) {
    if (!chip) return null;
    const nodes = [...chip.querySelectorAll("button, [role=button], [aria-label], svg")];
    for (const node of nodes) {
      const clickable = node.closest("button, [role=button]") || node;
      if (!laidOut(clickable) && !shown(clickable)) continue;
      const label = `${clickable.getAttribute("aria-label") || ""} ${clickable.getAttribute("title") || ""} ${textOf(clickable)}`;
      if (/clear|remove|delete|close|×/i.test(label) || /^[×x]$/i.test(textOf(clickable)) || clickable.tagName === "SVG" || /deleteIcon|removeTag/i.test(String(clickable.className || ""))) {
        return clickable;
      }
    }
    return null;
  }

  function clearControlNodes(root) {
    if (!root) return [];
    const found = [];
    const chips = [...root.querySelectorAll(".chip, [class*='chip'], [class*='Chip'], [class*='tag'], [class*='Tag'], [class*='pill'], [class*='Pill'], .MuiChip-root")];
    for (const chip of chips) {
      if (!shown(chip)) continue;
      const control = chipRemoveControl(chip);
      if (control && !found.includes(control)) found.push(control);
    }
    for (const node of root.querySelectorAll("button, [role=button], [aria-label]")) {
      const clickable = node.closest("button, [role=button]") || node;
      if (!shown(clickable) || found.includes(clickable)) continue;
      const chip = chipHost(clickable);
      if (chip && clickable !== chipRemoveControl(chip) && !chip.contains(clickable)) continue;
      if (chip && clickable === chip) continue;
      const label = `${clickable.getAttribute("aria-label") || ""} ${clickable.getAttribute("title") || ""} ${textOf(clickable)}`;
      const clearish = /clear|remove|delete|×/i.test(label) || /removeTagButton|clearIndicator|MuiChip-deleteIcon/i.test(String(clickable.className || ""));
      if (clearish) found.push(clickable);
    }
    return found;
  }

  async function clearInputText(input) {
    if (!input) return false;
    input.focus();
    if (typeof input.select === "function") input.select();
    setNativeValue(input, "");
    callReact(input, "onChange");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: "", inputType: "deleteContentBackward" }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await sleep(60);
    return String(input.value || "") === "";
  }

  async function clearField(board, which, input) {
    if (board === "trucksmarter") return clearTsSelection(which) || input;
    const root = placeRoot(board, which, input);
    for (let step = 0; step < 8; step += 1) {
      const controls = clearControlNodes(root);
      if (!controls.length) break;
      const control = controls[0];
      leftClick(control);
      callReact(control, "onMouseDown");
      callReact(control, "onClick");
      await sleep(120);
      if (control.isConnected && clearControlNodes(root).includes(control)) {
        const inner = control.querySelector("button, [role=button]") || control;
        leftClick(inner);
        callReact(inner, "onClick");
        await sleep(120);
      }
    }
    let current = board === "truckertools" ? ttInput(which) : tsInput(which);
    if (!current) return input;
    if (current.value) await clearInputText(current);
    current = (board === "truckertools" ? ttInput(which) : tsInput(which)) || current;
    if (current && current.value) await clearInputText(current);
    return current || input;
  }

  async function clearStrayPlaceText(board, which) {
    const input = board === "truckertools" ? ttInput(which) : tsInput(which);
    if (!input || !String(input.value || "").trim()) return input;
    if (board === "trucksmarter") {
      return input;
    } else if (board === "truckertools") {
      const value = String(input.value || "");
      const city = value.split(",")[0].trim();
      const hits = city ? (value.toLowerCase().match(new RegExp(city.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []) : [];
      if (hits.length > 1) await clearInputText(input);
    }
    return (board === "truckertools" ? ttInput(which) : tsInput(which)) || input;
  }

  async function dismissPlaceMenu(board, which) {
    const input = board === "truckertools" ? ttInput(which) : tsInput(which);
    if (input) {
      callReact(input, "onKeyDown", { key: "Escape" });
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      callReact(input, "onBlur");
      input.dispatchEvent(new Event("blur", { bubbles: true }));
      if (typeof input.blur === "function") input.blur();
    }
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await sleep(120);
    if (board === "trucksmarter" && tsListboxOpen(which)) {
      const current = tsInput(which);
      if (current) {
        await pressTsKey(current, "Escape");
        current.blur();
      }
      await sleep(160);
    }
  }

  async function typePlace(input, typed) {
    if (input.value) await clearInputText(input);
    if (input.value) return;
    input.focus();
    callReact(input, "onFocus");
    leftClick(input);
    callReact(input, "onMouseDown");
    setNativeValue(input, typed);
    callReact(input, "onChange");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: typed, inputType: "insertText" }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    callReact(input, "onKeyUp", { key: typed.slice(-1) || "a" });
  }

  async function chooseOption(option) {
    leftClick(option);
    callReact(option, "onMouseDown");
    callReact(option, "onClick");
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
    if (placeClean(board, which, query.city, query.state)) {
      await dismissPlaceMenu(board, which);
      return { ok: true, reason: "", value: fieldText(board, which) };
    }
    if (kept(board, which, query.city, query.state)) {
      await clearStrayPlaceText(board, which);
      await dismissPlaceMenu(board, which);
      if (placeClean(board, which, query.city, query.state)) {
        return { ok: true, reason: "", value: fieldText(board, which) };
      }
    }
    input = await clearField(board, which, input) || input;
    if (input && input.value) await clearInputText(input);
    if (board === "trucksmarter" && tsSelectedNodes(which).length) {
      return { ok: false, reason: `${label} still has a selected city after clearing` };
    }
    const clearedRoot = placeRoot(board, which, input);
    if (board !== "trucksmarter" && clearedRoot && clearControlNodes(clearedRoot).length) {
      return { ok: false, reason: `${label} still has a selected city after clearing` };
    }
    if (!input || input.value) return { ok: false, reason: `${label} input did not clear before typing` };
    await typePlace(input, query.typed);
    const deadline = Date.now() + 7000;
    let match = null;
    let sawOption = false;
    const visibleOptions = () => (board === "trucksmarter" ? tsOptionNodes(which) : optionNodes());
    while (Date.now() < deadline) {
      const ranked = visibleOptions()
        .map((el) => ({ el, score: optionScore(textOf(el), query.city, query.state) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score);
      if (visibleOptions().length) sawOption = true;
      if (ranked[0]) {
        match = ranked[0].el;
        break;
      }
      await sleep(200);
    }
    if (match) await chooseOption(match);
    else if (sawOption || visibleOptions().length) await keyboardFallback(input);
    const settle = Date.now() + 1500;
    while (Date.now() < settle) {
      if (kept(board, which, query.city, query.state)) break;
      await sleep(150);
    }
    if (board !== "trucksmarter") await clearStrayPlaceText(board, which);
    await dismissPlaceMenu(board, which);
    if (placeClean(board, which, query.city, query.state) || (board === "truckertools" && kept(board, which, query.city, query.state))) {
      return { ok: true, reason: "", value: fieldText(board, which) };
    }
    if (board === "trucksmarter" && placeMatches(tsSelectedText(which) || fieldText(board, which), query.city, query.state) && tsSelectedText(which)) {
      return { ok: true, reason: "", value: tsSelectedText(which) };
    }
    const typedInput = board === "truckertools" ? ttInput(which) : tsInput(which);
    if (board === "truckertools" && typedInput && placeMatches(typedInput.value, query.city, query.state)) {
      return { ok: true, reason: "", value: typedInput.value };
    }
    if (!sawOption && !visibleOptions().length) return { ok: false, reason: "no dropdown options appeared after typing" };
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
    if (Number(input.value) !== want) {
      await clearInputText(input);
      if (input.value) return { ok: false, applied: Number(input.value) || null, reason: `${which === "origin" ? "DH-O" : "DH-D"} input did not clear` };
    }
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
      if (weight && String(weight.value) !== String(filters.maxWeightLbs)) {
        await clearInputText(weight);
        setTtNumber(weight, filters.maxWeightLbs);
      } else if (weight) setTtNumber(weight, filters.maxWeightLbs);
    }
    if (filters && filters.lengthFt) {
      const length = [...document.querySelectorAll("input")].find((el) => shown(el) && /max length/i.test(ttLabelText(el)));
      if (length && String(length.value) !== String(filters.lengthFt)) {
        await clearInputText(length);
        setTtNumber(length, filters.lengthFt);
      } else if (length) setTtNumber(length, filters.lengthFt);
    }
    const originInput = ttRadiusInput("origin");
    const destInput = ttRadiusInput("destination");
    const originDom = Boolean(originInput && Number(originInput.value) === Number(originMiles));
    const destDom = Boolean(destInput && Number(destInput.value) === Number(destMiles));
    const drafted = (originDom || !originMiles) && (destDom || !destMiles)
      ? { ok: true, draft: ttDraftRadius() }
      : await waitForTtDraft({
        origin: origin.applied,
        destination: destination.applied,
        weight: null,
        length: null,
      });
    const originOk = !originMiles || originDom || (origin.ok && drafted.ok && (!originInput || Number(originInput.value) === Number(origin.applied || originMiles)));
    const destOk = !destMiles || destDom || (destination.ok && drafted.ok && (!destInput || Number(destInput.value) === Number(destination.applied || destMiles)));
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
    const detail = [origin.reason, destination.reason, drafted.ok || originDom || destDom ? "" : "search draft did not keep the radius"].filter(Boolean).join("; ");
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
    const button = [...document.querySelectorAll('button[role="combobox"][data-name="trailerTypes"], button[data-name="trailerTypes"], [role="combobox"][data-name="trailerTypes"]')].find((el) => shown(el) && el.tagName !== "SELECT" && !isTsClearControl(el));
    if (button) return button;
    const named = [...document.querySelectorAll('[data-name="trailerTypes"]')].find((el) => shown(el) && el.tagName !== "SELECT" && !isTsClearControl(el));
    if (named) {
      const clickable = named.closest('button[role="combobox"], [role="combobox"], button, [role="button"]') || named;
      if (clickable.tagName !== "SELECT" && !isTsClearControl(clickable)) return clickable;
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

  function tsTrailerListbox() {
    const trigger = tsTrailerTrigger();
    const id = trigger && trigger.getAttribute("aria-controls");
    return (id && document.getElementById(id)) || null;
  }

  function tsOptionNode(label) {
    const wanted = String(label || "").replace(/\s+/g, " ").trim();
    const list = tsTrailerListbox();
    const scope = list || document;
    const nodes = [...scope.querySelectorAll('span[class*="DallasText_root"], [role="option"], [class*="dallas-option-item"], [role="menuitemcheckbox"], [role="menuitem"], li, button')];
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
    const expand = [...(tsTrailerRoot() || document).querySelectorAll('button[aria-label="Expand more"], button[aria-label="Expand less"]')].find((el) => shown(el));
    if (expand) leftClick(expand);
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
    if (tsEditorOpen() || tsListboxOpen("origin") || tsListboxOpen("destination")) await closeTsEditor();
    if (tsListboxOpen("origin") || tsListboxOpen("destination")) {
      return { ok: false, reason: "location listbox stayed open", seen: [], selected: tsTrailerText() };
    }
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
    if (/select an option/i.test(tsTrailerText())) {
      return { ok: false, reason: "trailer type stayed unselected", seen, selected: tsTrailerText() };
    }
    if (tsTrailerMatches(wanted) || (wanted.length === 1 && tsTrailerText().includes(wanted[0]))) {
      return { ok: true, reason: "", seen, selected: tsTrailerText() };
    }
    if (!seen.length) return { ok: false, reason: "menu did not open", seen, selected: tsTrailerText() };
    const missing = targets.filter((label) => !seen.includes(label) && !tsTrailerText().includes(label));
    if (missing.length) return { ok: false, reason: `option not found; saw: ${seen.join(", ") || "none"}`, seen, selected: tsTrailerText() };
    return { ok: false, reason: `option not found; saw: ${seen.join(", ") || tsTrailerText() || "none"}`, seen, selected: tsTrailerText() };
  }

  function tsDateInput() {
    return document.querySelector('input[name="dateRange"][readonly], input[name="dateRange"]');
  }

  function tsDateRoot() {
    const input = tsDateInput();
    return (input && (input.closest("[class*='LoadBoardSearchForm_dateRange'], label") || input.parentElement)) || document.querySelector("[class*='LoadBoardSearchForm_dateRange']");
  }

  function parseIsoDate(value) {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }

  function tsDateLabel(date) {
    return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }

  function tsDateShown(start, end) {
    const input = tsDateInput();
    const text = String(input && input.value || "");
    if (!text || !start) return false;
    const startBit = tsDateLabel(start);
    if (!text.includes(startBit) && !text.includes(String(start.getDate()))) return false;
    if (!end || start.getTime() === end.getTime()) return true;
    return text.includes(tsDateLabel(end)) || text.includes(String(end.getDate()));
  }

  async function clickTsDay(date) {
    const label = date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
    for (let step = 0; step < 14; step += 1) {
      const day = [...document.querySelectorAll('button[aria-label]')].find((el) => laidOut(el) && el.getAttribute("aria-label") === label);
      if (day) {
        leftClick(day);
        callReact(day, "onClick");
        await sleep(150);
        return true;
      }
      const grid = document.querySelector('[role="grid"][aria-label]');
      const shownMonth = grid ? grid.getAttribute("aria-label") || "" : "";
      const current = shownMonth ? new Date(`${shownMonth} 1`) : null;
      const forward = !current || Number.isNaN(current.getTime()) || current < new Date(date.getFullYear(), date.getMonth(), 1);
      const nav = [...document.querySelectorAll('button[aria-label="Next month"], button[aria-label="Previous month"]')].find((el) => shown(el) && !el.disabled && el.getAttribute("aria-label") === (forward ? "Next month" : "Previous month"));
      if (!nav) return false;
      leftClick(nav);
      callReact(nav, "onClick");
      await sleep(150);
    }
    return false;
  }

  async function dateRange(startValue, endValue) {
    const start = parseIsoDate(startValue) || parseIsoDate(endValue);
    const end = parseIsoDate(endValue) || start;
    if (!start) return { ok: false, reason: "no pickup date requested" };
    const input = tsDateInput();
    if (!input) return { ok: false, reason: "no Pickup Date input found" };
    if (tsDateShown(start, end)) return { ok: true, reason: "", value: input.value };
    const root = tsDateRoot() || document;
    const clear = [...root.querySelectorAll('button[aria-label="Clear value"]')].find((el) => shown(el));
    if (clear) {
      leftClick(clear);
      callReact(clear, "onClick");
      await sleep(150);
    }
    leftClick(input);
    callReact(input, "onClick");
    await sleep(200);
    if (!(await clickTsDay(start))) return { ok: false, reason: "pickup start date was not on the calendar" };
    if (end && end.getTime() !== start.getTime() && !(await clickTsDay(end))) {
      return { ok: false, reason: "pickup end date was not on the calendar" };
    }
    await sleep(150);
    const next = tsDateInput();
    return { ok: Boolean(next && tsDateShown(start, end)), reason: next && tsDateShown(start, end) ? "" : "Pickup Date did not keep the requested range", value: next ? next.value : "" };
  }

  function tsChip(label) {
    const row = document.querySelector("[class*='LoadBoardSearchForm_chips']") || document;
    return [...row.querySelectorAll("[class*='DallasFormChip_root'], [class*='DallasFormChip'], [role='button']")].find((el) => shown(el) && new RegExp(`^\\s*${label}\\b`, "i").test(textOf(el))) || null;
  }

  async function setRangeInput(input, value) {
    if (!input) return false;
    const next = String(value);
    if (String(input.value) === next) return true;
    input.focus();
    setNativeValue(input, next);
    callReact(input, "onChange");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await sleep(80);
    return String(input.value) === next || Number(input.value) === Number(next);
  }

  async function openTsChip(label) {
    const chip = tsChip(label);
    if (!chip) return null;
    if (chip.getAttribute("aria-expanded") !== "true") {
      leftClick(chip);
      callReact(chip, "onClick");
      await sleep(200);
    }
    return chip;
  }

  async function chipFilters(filters) {
    const notes = [];
    if (filters && (filters.maxDeadhead || filters.destDeadhead)) {
      const chip = await openTsChip("Radius");
      if (!chip) notes.push("Radius");
      else {
        const pickup = [...document.querySelectorAll("input[type='range']")].find((el) => shown(el) && /pickup radius/i.test(`${el.getAttribute("aria-label") || ""} ${textOf(el.closest("div, label") || el)}`))
          || document.querySelector("input[type='range']");
        const ranges = [...document.querySelectorAll("input[type='range']")].filter((el) => shown(el));
        if (filters.maxDeadhead && ranges[0]) await setRangeInput(ranges[0], filters.maxDeadhead);
        if ((filters.destDeadhead || filters.maxDeadhead) && ranges[1]) await setRangeInput(ranges[1], filters.destDeadhead || filters.maxDeadhead);
        if (pickup && filters.maxDeadhead && ranges.length < 1) notes.push("Radius");
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        await sleep(120);
      }
    }
    if (filters && filters.maxWeightLbs) {
      const chip = await openTsChip("Weight");
      const ranges = [...document.querySelectorAll("input[type='range']")].filter((el) => shown(el));
      if (!chip || !ranges.length) notes.push("Weight");
      else await setRangeInput(ranges[ranges.length - 1], filters.maxWeightLbs);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await sleep(120);
    }
    if (filters && filters.lengthFt) {
      const chip = await openTsChip("Trailer length");
      const ranges = [...document.querySelectorAll("input[type='range']")].filter((el) => shown(el));
      if (!chip || !ranges.length) notes.push("Trailer length");
      else await setRangeInput(ranges[ranges.length - 1], filters.lengthFt);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await sleep(120);
    }
    return { ok: notes.length === 0, reason: notes.length ? `${notes.join(", ")} did not apply` : "" };
  }

  window.__hauldeskPlace = { version: VERSION, revision: REVISION, fill, close, radius, trailer, dateRange, chipFilters };
})();
