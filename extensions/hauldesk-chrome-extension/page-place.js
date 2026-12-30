(() => {
  const VERSION = "1.0.12";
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
      key: extra && extra.key,
      preventDefault() {},
      stopPropagation() {},
      persist() {},
      nativeEvent: { target: el },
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
      return /enter address|city,\s*state|pickup location|delivery location/i.test(blob);
    });
  }

  function ttInput(which) {
    const inputs = ttInputs();
    if (which === "origin") return inputs[0] || null;
    return inputs[1] || null;
  }

  function tsInput(which) {
    const name = which === "origin" ? "pickupLocations" : "deliveryLocations";
    const named = [...document.querySelectorAll(`input[name="${name}"]`)].find((el) => shown(el) && !el.disabled);
    if (named) return named;
    const words = which === "origin"
      ? /pickup location|pickup|origin|\bfrom\b|city,\s*state/i
      : /delivery location|delivery|destination|dropoff|\bto\b|city,\s*state/i;
    return [...document.querySelectorAll("input, textarea")].find((el) => shown(el) && !el.disabled && words.test(labelBlob(el))) || null;
  }

  function tsRoot(which) {
    const input = tsInput(which);
    if (!input) return null;
    return input.closest("[class*='LoadBoardMultiLocationCombobox'], [class*='DallasFormControl'], form, section")
      || input.parentElement?.parentElement
      || input.parentElement;
  }

  async function revealTsInput(which) {
    if (tsInput(which)) return tsInput(which);
    const words = which === "origin"
      ? /pickup location|pickup|origin|\bfrom\b/i
      : /delivery location|delivery|destination|dropoff|\bto\b/i;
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

  async function ensureTtAddressMode(which) {
    const index = which === "origin" ? 0 : 1;
    const select = [...document.querySelectorAll(".MuiSelect-select")][index];
    if (!select) return true;
    if (/^\s*address\s*$/i.test(textOf(select))) return true;
    if (!callReact(select, "onMouseDown")) {
      select.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
    }
    await sleep(300);
    const option = [...document.querySelectorAll("[role=option], .MuiMenuItem-root")].find((el) => /^\s*address\s*$/i.test(textOf(el)));
    if (!option) return false;
    if (!callReact(option, "onClick")) option.click();
    await sleep(250);
    return /^\s*address\s*$/i.test(textOf([...document.querySelectorAll(".MuiSelect-select")][index] || select));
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
    if (!query.city) return { ok: false, reason: `no ${label} input found` };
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
        return { ok: false, reason: `no ${label} input found` };
      }
    }
    let input = board === "truckertools" ? ttInput(which) : await revealTsInput(which);
    if (!input) return { ok: false, reason: `no ${label} input found` };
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

  window.__hauldeskPlace = { version: VERSION, fill };
})();
