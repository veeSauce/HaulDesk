const HAULDESK_MATCHES = [
  "https://haul-desk.apps.grok.bot/*",
  "http://127.0.0.1:43123/*",
  "http://localhost:43123/*",
];

function isHauldeskUrl(url) {
  return /^https:\/\/haul-desk\.apps\.grok\.bot\//.test(url || "")
    || /^http:\/\/(127\.0\.0\.1|localhost):43123\//.test(url || "");
}

function isTtUrl(url) {
  return /^https:\/\/bookaload\.truckertools\.com\//.test(url || "");
}

function isTsUrl(url) {
  return /^https:\/\/app\.trucksmarter\.com\//.test(url || "");
}

function isDatUrl(url) {
  return /^https:\/\/(one|login)\.dat\.com\//.test(url || "");
}

function isDatAppUrl(url) {
  return /^https:\/\/one\.dat\.com\//.test(url || "");
}

async function queryTabs(predicate) {
  const tabs = await chrome.tabs.query({});
  return tabs.filter((tab) => tab.id && predicate(tab.url || ""));
}

function sendTab(tabId, message) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        resolve(null);
        return;
      }
      resolve(response || null);
    });
  });
}

async function boardSnapshot() {
  const hauldeskTabs = await queryTabs(isHauldeskUrl);
  const ttTabs = await queryTabs(isTtUrl);
  const tsTabs = await queryTabs(isTsUrl);
  const datTabs = await queryTabs(isDatUrl);
  let truckerToolsLive = false;
  let truckSmarterLive = false;
  let datLive = false;
  let truckerToolsNote = ttTabs.length ? "Trucker Tools tab is open." : "No Trucker Tools tab is open.";
  let truckSmarterNote = tsTabs.length ? "TruckSmarter tab is open." : "No TruckSmarter tab is open.";
  let datNote = datTabs.length ? "DAT One is open, but this tab is not signed in on Search Loads." : "No DAT One tab is open.";

  for (const tab of ttTabs) {
    const status = await sendTab(tab.id, { type: "GET_STATUS" });
    if (status && status.live) {
      truckerToolsLive = true;
      truckerToolsNote = status.note || "Trucker Tools is signed in and standing by.";
      break;
    }
    if (status && status.note) truckerToolsNote = status.note;
  }
  for (const tab of tsTabs) {
    const status = await sendTab(tab.id, { type: "GET_STATUS" });
    if (status && status.live) {
      truckSmarterLive = true;
      truckSmarterNote = status.note || "TruckSmarter is signed in and standing by.";
      break;
    }
    if (status && status.note) truckSmarterNote = status.note;
  }
  for (const tab of datTabs) {
    const status = await sendTab(tab.id, { type: "GET_STATUS" });
    if (status && status.live) {
      datLive = true;
      datNote = status.note || "DAT One is signed in and standing by.";
      break;
    }
    if (status && status.note) datNote = status.note;
  }

  return {
    hauldeskOpen: hauldeskTabs.length > 0,
    truckerToolsOpen: ttTabs.length > 0,
    truckSmarterOpen: tsTabs.length > 0,
    datOpen: datTabs.length > 0,
    truckerToolsLive,
    truckSmarterLive,
    datLive,
    truckerToolsNote,
    truckSmarterNote,
    datNote,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const BOARD_TIMEOUT_MS = 28000;
const EXT_VERSION = "1.0.15";
const tabScoutFlights = new Map();

function withTimeout(promise, ms, label) {
  let timer = 0;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      resolve({
        loads: [],
        error: `${label} error: scout timed out after ${Math.round(ms / 1000)} seconds — no loads pulled from ${label}`,
        note: `${label} error: scout timed out after ${Math.round(ms / 1000)} seconds — no loads pulled from ${label}`,
        timedOut: true,
      });
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function reportProgress(requestId, note) {
  await deliverToHauldesk({
    loads: [],
    notes: [note],
    reason: "scout",
    requestId: requestId || "",
    progress: true,
  });
}

async function scoutBoardTab(tab, type, payload, label) {
  const requestId = payload && payload.requestId ? String(payload.requestId) : "";
  const flightKey = `${tab.id}|${type}|${requestId}|${payload && payload.focusedRetry ? "retry" : "first"}`;
  if (tabScoutFlights.has(flightKey)) return tabScoutFlights.get(flightKey);
  const run = (async () => {
    if (type === "HAULDESK_SCOUT_REQUEST") await reportProgress(requestId, `Scouting ${label}…`);
    let result = await withTimeout(sendTab(tab.id, { type, payload: payload || {} }), BOARD_TIMEOUT_MS, label);
    const retry = type === "HAULDESK_SCOUT_REQUEST" && result && result.needsFocus && !(payload && payload.focusedRetry);
    if (!retry) return result;
    await reportProgress(requestId, `Retrying ${label} in the background tab…`);
    result = await withTimeout(
      sendTab(tab.id, { type, payload: { ...(payload || {}), focusedRetry: true } }),
      BOARD_TIMEOUT_MS,
      label,
    );
    return result;
  })();
  tabScoutFlights.set(flightKey, run);
  try {
    return await run;
  } finally {
    tabScoutFlights.delete(flightKey);
  }
}

async function firstBoardTab(tabs, liveOnly) {
  for (const tab of tabs) {
    if (!liveOnly) return tab;
    const status = await sendTab(tab.id, { type: "GET_STATUS" });
    if (status && status.live) return tab;
  }
  return null;
}

async function collectFromBoards(type, payload) {
  const snapshot = await boardSnapshot();
  const loads = [];
  const notes = [];
  const boardErrors = [];
  const take = (result) => {
    if (!result) return;
    if (result.error) {
      boardErrors.push(String(result.error));
      notes.push(String(result.error));
      return;
    }
    if (Array.isArray(result.loads)) loads.push(...result.loads);
    if (result.note) notes.push(result.note);
  };
  const wantTt = !payload || !Array.isArray(payload.boards) || payload.boards.includes("truckertools");
  const wantTs = !payload || !Array.isArray(payload.boards) || payload.boards.includes("trucksmarter");
  const wantDat = !payload || !Array.isArray(payload.boards) || payload.boards.includes("dat");

  if (wantTt && snapshot.truckerToolsLive) {
    const tab = await firstBoardTab(await queryTabs(isTtUrl), true);
    if (tab) take(await scoutBoardTab(tab, type, payload || {}, "Trucker Tools"));
  } else if (wantTt && snapshot.truckerToolsOpen) {
    const tab = await firstBoardTab(await queryTabs(isTtUrl), false);
    const result = tab ? await scoutBoardTab(tab, type, payload || {}, "Trucker Tools") : null;
    if (result) take(result);
    else notes.push("Trucker Tools is open, but the tab did not answer. Reload the Trucker Tools tab and try again.");
  } else if (wantTt) {
    notes.push(snapshot.truckerToolsNote);
  }

  if (wantTs && snapshot.truckSmarterLive) {
    const tab = await firstBoardTab(await queryTabs(isTsUrl), true);
    if (tab) {
      let result = await scoutBoardTab(tab, type, payload || {}, "TruckSmarter");
      if (!result) {
        await sleep(1200);
        result = await scoutBoardTab(tab, type, payload || {}, "TruckSmarter");
      }
      take(result);
    }
  } else if (wantTs && snapshot.truckSmarterOpen) {
    const tab = await firstBoardTab(await queryTabs(isTsUrl), false);
    const result = tab ? await scoutBoardTab(tab, type, payload || {}, "TruckSmarter") : null;
    if (result) take(result);
    else notes.push("TruckSmarter is open, but the tab did not answer. Reload the TruckSmarter tab and try again.");
  } else if (wantTs) {
    notes.push(snapshot.truckSmarterNote);
  }

  if (wantDat && snapshot.datLive) {
    const tab = await firstBoardTab(await queryTabs(isDatAppUrl), true);
    if (tab) take(await scoutBoardTab(tab, type, payload || {}, "DAT One"));
  } else if (wantDat && snapshot.datOpen) {
    const tabs = await queryTabs(isDatUrl);
    const loginTab = tabs.find((tab) => /login\.dat\.com/i.test(tab.url || ""));
    const tab = tabs.find((item) => !/login\.dat\.com/i.test(item.url || "")) || null;
    const result = tab ? await scoutBoardTab(tab, type, payload || {}, "DAT One") : null;
    if (result) take(result);
    else if (loginTab) notes.push("DAT One is showing a login wall, so no loads were pulled. Sign in on that tab, then click Scout Live Loads again.");
    else notes.push(snapshot.datNote || "DAT One is open, but this tab is not signed in on Search Loads.");
  } else if (wantDat) {
    notes.push(snapshot.datNote);
  }

  return { loads, notes, boardErrors, status: snapshot };
}

const STORE_KEY = "hauldeskLatestLoads";

async function deliverToHauldesk(payload) {
  const stamped = { ...(payload || {}), pushedAt: Date.now() };
  if (!stamped.progress) await chrome.storage.local.set({ [STORE_KEY]: stamped }).catch(() => undefined);
  const tabs = await queryTabs(isHauldeskUrl);
  for (const tab of tabs) {
    await sendTab(tab.id, { type: "HAULDESK_EXTENSION_LOADS", payload: stamped });
  }
  return { tabs: tabs.length, payload: stamped };
}

async function pushBoardLoads(message) {
  const failed = Boolean(message.error) || / error: /i.test(String(message.note || ""));
  const loads = failed ? [] : (Array.isArray(message.loads) ? message.loads : []);
  const note = message.meta && message.meta.note
    ? message.meta.note
    : message.note || "";
  const payload = {
    loads,
    notes: note ? [note] : [],
    boardErrors: failed && note ? [note] : [],
    error: failed ? note : "",
    reason: message.reason || "scout",
    requestId: message.requestId || "",
    board: message.board || "truckertools",
    meta: message.meta || {},
  };
  return deliverToHauldesk(payload);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return;

  if (message.type === "HAULDESK_BOARD_SEARCHED") {
    sendResponse({ ok: true });
    return;
  }

  if (message.type === "BOARD_STATUS_CHANGED") {
    boardSnapshot().then(async (payload) => {
      const tabs = await queryTabs(isHauldeskUrl);
      for (const tab of tabs) {
        await sendTab(tab.id, { type: "HAULDESK_BOARD_STATUS", payload });
      }
      sendResponse({ ok: true });
    }).catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === "HAULDESK_STATUS_REQUEST" || message.type === "GET_STATUS") {
    boardSnapshot().then((payload) => {
      sendResponse({ type: "HAULDESK_BOARD_STATUS", payload });
    }).catch((error) => {
      sendResponse({ type: "HAULDESK_BOARD_STATUS", payload: { error: error instanceof Error ? error.message : "Status failed" } });
    });
    return true;
  }

  if (message.type === "HAULDESK_PUSH_LOADS") {
    pushBoardLoads(message).then((result) => {
      sendResponse({ ok: true, payload: result.payload });
    }).catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === "HAULDESK_SCOUT_REQUEST") {
    const requestId = message.payload && message.payload.requestId ? String(message.payload.requestId) : "";
    collectFromBoards("HAULDESK_SCOUT_REQUEST", message.payload || {}).then(async (result) => {
      const delivered = await deliverToHauldesk({
        loads: result.loads,
        notes: result.notes,
        boardErrors: result.boardErrors || [],
        reason: "scout",
        requestId,
        status: result.status,
      });
      sendResponse({
        type: "HAULDESK_EXTENSION_LOADS",
        payload: delivered.payload,
      });
    }).catch(async (error) => {
      const delivered = await deliverToHauldesk({
        loads: [],
        notes: [],
        reason: "scout",
        requestId,
        error: error instanceof Error ? error.message : "Scout failed",
      });
      sendResponse({
        type: "HAULDESK_EXTENSION_LOADS",
        payload: delivered.payload,
      });
    });
    return true;
  }

  if (message.type === "SYNC_VISIBLE_LOADS") {
    collectFromBoards("SYNC_VISIBLE_LOADS", {}).then(async (result) => {
      const delivered = await deliverToHauldesk({
        loads: result.loads,
        notes: result.notes,
        reason: "sync",
        status: result.status,
      });
      sendResponse({ type: "HAULDESK_EXTENSION_LOADS", payload: delivered.payload });
    }).catch((error) => {
      sendResponse({
        type: "HAULDESK_EXTENSION_LOADS",
        payload: { loads: [], error: error instanceof Error ? error.message : "Sync failed" },
      });
    });
    return true;
  }
});

async function injectBoardScripts(tab) {
  if (!tab || !tab.id || !tab.url) return;
  const url = tab.url;
  const steps = [];
  if (isHauldeskUrl(url)) {
    steps.push({ files: ["hauldesk-gate.js"], world: "MAIN" });
    steps.push({ files: ["hauldesk-bridge.js"] });
  }
  if (isTtUrl(url)) {
    steps.push({ files: ["page-place.js", "page-hook-truckertools.js"], world: "MAIN" });
    steps.push({ files: ["city-coords.js", "board-shared.js", "board-truckertools.js"] });
  }
  if (isTsUrl(url)) {
    steps.push({ files: ["page-place.js", "page-hook-trucksmarter.js"], world: "MAIN" });
    steps.push({ files: ["city-coords.js", "board-shared.js", "board-trucksmarter.js"] });
  }
  if (isDatAppUrl(url) || /^https:\/\/login\.dat\.com\//.test(url)) {
    if (isDatAppUrl(url)) steps.push({ files: ["page-hook-datone.js"], world: "MAIN" });
    steps.push({ files: ["city-coords.js", "board-shared.js", "board-datone.js"] });
  }
  for (const step of steps) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: step.files,
        world: step.world || "ISOLATED",
      });
    } catch {
      // Restricted pages and discarded tabs cannot be injected.
    }
  }
}

async function reconnectOpenTabs() {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.id || !tab.url) continue;
    if (!isHauldeskUrl(tab.url) && !isTtUrl(tab.url) && !isTsUrl(tab.url) && !isDatUrl(tab.url)) continue;
    await injectBoardScripts(tab);
  }
  const snapshot = await boardSnapshot();
  const hauldeskTabs = await queryTabs(isHauldeskUrl);
  for (const tab of hauldeskTabs) {
    await sendTab(tab.id, { type: "HAULDESK_BOARD_STATUS", payload: snapshot });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  reconnectOpenTabs().catch(() => undefined);
});
chrome.runtime.onStartup.addListener(() => {
  reconnectOpenTabs().catch(() => undefined);
});
reconnectOpenTabs().catch(() => undefined);

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (!changeInfo.status && !changeInfo.url) return;
  if (!isHauldeskUrl(tab.url) && !isTtUrl(tab.url) && !isTsUrl(tab.url) && !isDatUrl(tab.url)) return;
  chrome.storage.session.set({ lastTabChange: Date.now() }).catch(() => undefined);
});
