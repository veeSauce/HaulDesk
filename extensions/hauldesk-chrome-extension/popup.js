const statusEl = document.getElementById("status");
const noteEl = document.getElementById("note");
const syncBtn = document.getElementById("sync");

function row(label, live, detail) {
  const item = document.createElement("li");
  const name = document.createElement("span");
  name.textContent = label;
  const state = document.createElement("span");
  state.className = live ? "live" : "off";
  state.textContent = detail;
  item.append(name, state);
  return item;
}

function render(status) {
  statusEl.replaceChildren(
    row("HaulDesk", Boolean(status.hauldeskOpen), status.hauldeskOpen ? "Open" : "Not open"),
    row("Trucker Tools", Boolean(status.truckerToolsLive), status.truckerToolsLive ? "Live" : status.truckerToolsOpen ? "Open, not signed in" : "No tab"),
    row("TruckSmarter", Boolean(status.truckSmarterLive), status.truckSmarterLive ? "Live" : status.truckSmarterOpen ? "Open, not signed in" : "No tab"),
    row("DAT One", Boolean(status.datLive), status.datLive ? "Live" : status.datOpen ? "Open, not signed in" : "No tab"),
  );
}

chrome.runtime.sendMessage({ type: "HAULDESK_STATUS_REQUEST" }, (status) => {
  render(status && status.payload ? status.payload : {});
});

syncBtn.addEventListener("click", () => {
  syncBtn.disabled = true;
  noteEl.textContent = "Syncing visible loads…";
  chrome.runtime.sendMessage({ type: "SYNC_VISIBLE_LOADS" }, (response) => {
    syncBtn.disabled = false;
    const payload = response && response.payload ? response.payload : {};
    const notes = Array.isArray(payload.notes) ? payload.notes.filter(Boolean) : [];
    const boardNotes = notes.filter((note) => /trucker tools|trucksmarter|dat one/i.test(String(note)));
    const metaNote = payload.meta && payload.meta.note ? payload.meta.note : "";
    noteEl.textContent = payload.error || boardNotes.join(" ") || metaNote || notes.join(" ") || "No visible loads were found on an open board tab.";
  });
});
