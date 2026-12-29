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

function isDatUrl(url) {
  return /^https:\/\/(one|login)\.dat\.com\//.test(url || "");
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
  const datTabs = await queryTabs(isDatUrl);
  let truckerToolsLive = false;
  let datLive = false;
  let truckerToolsNote = ttTabs.length ? "Trucker Tools tab is open." : "No Trucker Tools tab is open.";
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
    datOpen: datTabs.length > 0,
    truckerToolsLive,
    datLive,
    truckerToolsNote,
    datNote,
  };
}

async function collectFromBoards(type, payload) {
  const snapshot = await boardSnapshot();
  const loads = [];
  const notes = [];
  const wantTt = !payload || !Array.isArray(payload.boards) || payload.boards.includes("truckertools");
  const wantDat = !payload || !Array.isArray(payload.boards) || payload.boards.includes("dat");

  if (wantTt && snapshot.truckerToolsLive) {
    const tabs = await queryTabs(isTtUrl);
    for (const tab of tabs) {
      const status = await sendTab(tab.id, { type: "GET_STATUS" });
      if (!status || !status.live) continue;
      const result = await sendTab(tab.id, { type, payload: payload || {} });
      if (result && Array.isArray(result.loads)) loads.push(...result.loads);
      if (result && result.note) notes.push(result.note);
      break;
    }
  } else if (wantTt) {
    notes.push(snapshot.truckerToolsNote);
  }

  if (wantDat && snapshot.datLive) {
    const tabs = await queryTabs(isDatUrl);
    for (const tab of tabs) {
      const status = await sendTab(tab.id, { type: "GET_STATUS" });
      if (!status || !status.live) continue;
      const result = await sendTab(tab.id, { type, payload: payload || {} });
      if (result && Array.isArray(result.loads)) loads.push(...result.loads);
      if (result && result.note) notes.push(result.note);
      break;
    }
  } else if (wantDat) {
    notes.push(snapshot.datNote);
  }

  return { loads, notes, status: snapshot };
}

async function deliverToHauldesk(payload) {
  const tabs = await queryTabs(isHauldeskUrl);
  for (const tab of tabs) {
    await sendTab(tab.id, { type: "HAULDESK_EXTENSION_LOADS", payload });
  }
  return tabs.length;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return;

  if (message.type === "HAULDESK_STATUS_REQUEST" || message.type === "GET_STATUS") {
    boardSnapshot().then((payload) => {
      sendResponse({ type: "HAULDESK_BOARD_STATUS", payload });
    }).catch((error) => {
      sendResponse({ type: "HAULDESK_BOARD_STATUS", payload: { error: error instanceof Error ? error.message : "Status failed" } });
    });
    return true;
  }

  if (message.type === "HAULDESK_SCOUT_REQUEST") {
    collectFromBoards("HAULDESK_SCOUT_REQUEST", message.payload || {}).then((result) => {
      sendResponse({
        type: "HAULDESK_EXTENSION_LOADS",
        payload: { loads: result.loads, notes: result.notes, reason: "scout", status: result.status },
      });
    }).catch((error) => {
      sendResponse({
        type: "HAULDESK_EXTENSION_LOADS",
        payload: { loads: [], error: error instanceof Error ? error.message : "Scout failed" },
      });
    });
    return true;
  }

  if (message.type === "SYNC_VISIBLE_LOADS") {
    collectFromBoards("SYNC_VISIBLE_LOADS", {}).then(async (result) => {
      const payload = { loads: result.loads, notes: result.notes, reason: "sync", status: result.status };
      await deliverToHauldesk(payload);
      sendResponse({ type: "HAULDESK_EXTENSION_LOADS", payload });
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
  if (!isHauldeskUrl(tab.url) && !isTtUrl(tab.url) && !isDatUrl(tab.url)) return;
  chrome.storage.session.set({ lastTabChange: Date.now() }).catch(() => undefined);
});
