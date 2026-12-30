(() => {
  const VERSION = "1.0.12";
  const generation = (window.__hauldeskGateGeneration || 0) + 1;
  window.__hauldeskGateGeneration = generation;
  window.__hauldeskGateVersion = VERSION;
  window.__hauldeskExtVersion = VERSION;

  function staleText(value) {
    return /Companion was reloaded|Refresh this HaulDesk tab|Extension context invalidated/i.test(String(value || ""));
  }

  function staleBridgeMessage(data) {
    if (!data || data.source !== "hauldesk-bridge") return false;
    if (data.type !== "HAULDESK_BOARD_STATUS" && data.type !== "HAULDESK_EXTENSION_LOADS") return false;
    const payload = data.payload || {};
    if (staleText(payload.error)) return true;
    const notes = Array.isArray(payload.notes) ? payload.notes : [];
    return notes.some((note) => staleText(note));
  }

  window.addEventListener("message", (event) => {
    if (window.__hauldeskGateGeneration !== generation) return;
    if (event.source !== window || !staleBridgeMessage(event.data)) return;
    event.stopImmediatePropagation();
  }, true);
})();
