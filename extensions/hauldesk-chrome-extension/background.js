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

const BOARD_TIMEOUT_MS = 20000;
const FOCUS_HOLD_MS = 3000;
const searchClickedTabs = new Set();

function withTimeout(promise, ms, label) {
  let timer = 0;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      resolve({
        loads: [],
        note: `${label} scout timed out after ${Math.round(ms / 1000)} seconds.`,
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

async function restoreHauldeskTab(hauldeskTabId) {
  if (!hauldeskTabId) return;
  await chrome.tabs.update(hauldeskTabId, { active: true }).catch(() => undefined);
}

async function scoutBoardTab(tab, type, payload, label, hauldeskTabId) {
  const requestId = payload && payload.requestId ? String(payload.requestId) : "";
  if (type === "HAULDESK_SCOUT_REQUEST") await reportProgress(requestId, `Scouting ${label}…`);
  let result = await withTimeout(sendTab(tab.id, { type, payload: payload || {} }), BOARD_TIMEOUT_MS, label);
  const retry = type === "HAULDESK_SCOUT_REQUEST" && result && result.needsFocus && !(payload && payload.focusedRetry);
  if (!retry) return result;
  await reportProgress(requestId, `Briefly focusing ${label} to trigger search…`);
  searchClickedTabs.delete(tab.id);
  try {
    await chrome.tabs.update(tab.id, { active: true });
    await sleep(250);
    const retryPromise = sendTab(tab.id, { type, payload: { ...(payload || {}), focusedRetry: true } });
    const focusUntil = Date.now() + FOCUS_HOLD_MS;
    while (!searchClickedTabs.has(tab.id) && Date.now() < focusUntil) {
      const finished = await Promise.race([
        retryPromise.then(() => true),
        sleep(150).then(() => false),
      ]);
      if (finished) break;
    }
    await restoreHauldeskTab(hauldeskTabId);
    result = await withTimeout(retryPromise, BOARD_TIMEOUT_MS, label);
  } finally {
    searchClickedTabs.delete(tab.id);
    await restoreHauldeskTab(hauldeskTabId);
  }
  return result;
}

async function collectFromBoards(type, payload, hauldeskTabId) {
  const snapshot = await boardSnapshot();
  const loads = [];
  const notes = [];
  const wantTt = !payload || !Array.isArray(payload.boards) || payload.boards.includes("truckertools");
  const wantTs = !payload || !Array.isArray(payload.boards) || payload.boards.includes("trucksmarter");
  const wantDat = !payload || !Array.isArray(payload.boards) || payload.boards.includes("dat");

  if (wantTt && snapshot.truckerToolsLive) {
    const tabs = await queryTabs(isTtUrl);
    for (const tab of tabs) {
      const status = await sendTab(tab.id, { type: "GET_STATUS" });
      if (!status || !status.live) continue;
      const result = await scoutBoardTab(tab, type, payload || {}, "Trucker Tools", hauldeskTabId);
      if (result && Array.isArray(result.loads)) loads.push(...result.loads);
      if (result && result.note) notes.push(result.note);
      break;
    }
  } else if (wantTt && snapshot.truckerToolsOpen) {
    const tabs = await queryTabs(isTtUrl);
    let asked = false;
    for (const tab of tabs) {
      const result = await scoutBoardTab(tab, type, payload || {}, "Trucker Tools", hauldeskTabId);
      if (!result) continue;
      asked = true;
      if (Array.isArray(result.loads)) loads.push(...result.loads);
      if (result.note) notes.push(result.note);
      break;
    }
    if (!asked) notes.push("Trucker Tools is open, but the tab did not answer. Reload the Trucker Tools tab and try again.");
  } else if (wantTt) {
    notes.push(snapshot.truckerToolsNote);
  }

  if (wantTs && snapshot.truckSmarterLive) {
    const tabs = await queryTabs(isTsUrl);
    for (const tab of tabs) {
      const status = await sendTab(tab.id, { type: "GET_STATUS" });
      if (!status || !status.live) continue;
      let result = await scoutBoardTab(tab, type, payload || {}, "TruckSmarter", hauldeskTabId);
      if (!result) {
        await sleep(1200);
        result = await scoutBoardTab(tab, type, payload || {}, "TruckSmarter", hauldeskTabId);
      }
      if (result && Array.isArray(result.loads)) loads.push(...result.loads);
      if (result && result.note) notes.push(result.note);
      break;
    }
  } else if (wantTs && snapshot.truckSmarterOpen) {
    const tabs = await queryTabs(isTsUrl);
    let asked = false;
    for (const tab of tabs) {
      const result = await scoutBoardTab(tab, type, payload || {}, "TruckSmarter", hauldeskTabId);
      if (!result) continue;
      asked = true;
      if (Array.isArray(result.loads)) loads.push(...result.loads);
      if (result.note) notes.push(result.note);
      break;
    }
    if (!asked) notes.push("TruckSmarter is open, but the tab did not answer. Reload the TruckSmarter tab and try again.");
  } else if (wantTs) {
    notes.push(snapshot.truckSmarterNote);
  }

  if (wantDat && snapshot.datLive) {
    const tabs = await queryTabs(isDatAppUrl);
    for (const tab of tabs) {
      const status = await sendTab(tab.id, { type: "GET_STATUS" });
      if (!status || !status.live) continue;
      const result = await scoutBoardTab(tab, type, payload || {}, "DAT One", hauldeskTabId);
      if (result && Array.isArray(result.loads)) loads.push(...result.loads);
      if (result && result.note) notes.push(result.note);
      break;
    }
  } else if (wantDat && snapshot.datOpen) {
    const tabs = await queryTabs(isDatUrl);
    let asked = false;
    for (const tab of tabs) {
      const result = await scoutBoardTab(tab, type, payload || {}, "DAT One", hauldeskTabId);
      if (!result) {
        if (/login\.dat\.com/i.test(tab.url || "")) {
          asked = true;
          notes.push("DAT One is showing a login wall, so no loads were pulled. Sign in on that tab, then click Scout Live Loads again.");
          break;
        }
        continue;
      }
      asked = true;
      if (Array.isArray(result.loads)) loads.push(...result.loads);
      if (result.note) notes.push(result.note);
      break;
    }
    if (!asked) notes.push(snapshot.datNote || "DAT One is open, but this tab is not signed in on Search Loads.");
  } else if (wantDat) {
    notes.push(snapshot.datNote);
  }

  return { loads, notes, status: snapshot };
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
  const loads = Array.isArray(message.loads) ? message.loads : [];
  const note = message.meta && message.meta.note
    ? message.meta.note
    : message.note || "";
  const payload = {
    loads,
    notes: note ? [note] : [],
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
    if (sender && sender.tab && sender.tab.id) searchClickedTabs.add(sender.tab.id);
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
    const hauldeskTabId = sender && sender.tab && sender.tab.id ? sender.tab.id : 0;
    collectFromBoards("HAULDESK_SCOUT_REQUEST", message.payload || {}, hauldeskTabId).then(async (result) => {
      const delivered = await deliverToHauldesk({
        loads: result.loads,
        notes: result.notes,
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

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (!changeInfo.status && !changeInfo.url) return;
  if (!isHauldeskUrl(tab.url) && !isTtUrl(tab.url) && !isTsUrl(tab.url) && !isDatUrl(tab.url)) return;
  chrome.storage.session.set({ lastTabChange: Date.now() }).catch(() => undefined);
});
