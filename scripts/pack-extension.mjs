import { access } from "node:fs/promises";
import path from "node:path";

const root = path.join(process.cwd(), "extensions", "hauldesk-chrome-extension");
const required = [
  "manifest.json",
  "background.js",
  "hauldesk-gate.js",
  "hauldesk-bridge.js",
  "board-shared.js",
  "city-coords.js",
  "board-truckertools.js",
  "board-trucksmarter.js",
  "board-datone.js",
  "page-place.js",
  "page-hook-truckertools.js",
  "page-hook-trucksmarter.js",
  "page-hook-datone.js",
  "popup.html",
  "popup.js",
  "popup.css",
];

for (const name of required) {
  await access(path.join(root, name));
}

console.log(`HaulDesk Chrome extension files are present (${required.length}).`);
