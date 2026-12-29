# HaulDesk Companion

Manifest V3 Chrome extension that keeps Trucker Tools, TruckSmarter, and DAT One on standby in the dispatcher’s own signed-in tabs.

1. Unzip `hauldesk-chrome-extension.zip`.
2. Open `chrome://extensions`.
3. Turn on Developer Mode, then Load unpacked and choose the unzipped folder.

The extension never reads passwords or auth tokens. It searches or reads loads only when HaulDesk sends Scout Live Loads or the popup Sync Visible Loads button is used.

Local HaulDesk testing also allows `http://127.0.0.1:43123` and `http://localhost:43123`.
