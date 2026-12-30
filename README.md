# HaulDesk

Trucking operations and AI dispatch dashboard with Dispatcher, Safety Team, and Driver tabs.

- Live public load scouting from Trulos, TQL guest search, 123Loadboard previews, DAT One when connected or when `DAT_API_KEY` or `DAT_CLIENT_ID` + `DAT_CLIENT_SECRET` are set in App Secrets, and Trucker Tools when that signed-in session is live
- The header Load Boards picker lists open public boards, free and free-tier boards, and paid boards with a Live or Not Connected badge. The picker also shows Chrome Extension status and a Download Extension (.zip) button for the HaulDesk Companion Manifest V3 extension. When that extension is connected, Trucker Tools and DAT One stand by from the dispatcher’s own signed-in Chrome tabs and Scout Live Loads reads those tabs. When the extension is not connected, DAT One and Trucker Tools keep the server standby login and 2FA modals. If the server runtime has no browser, the modal and picker still offer the extension download. Other login-required boards open a Connect / Register modal. Passwords stay in server memory and are not returned to the browser. A board that blocks automated login, needs OAuth, or needs carrier approval stays Not Connected, and HaulDesk does not invent loads for it. The extension never reads passwords or auth tokens, and it searches or reads loads only on Scout Live Loads or Sync Visible Loads.
- Connect DAT One from the Load Boards picker. The login modal closes on submit while the server signs in. A successful login leaves the DAT One session on standby and does not search loads yet. DAT One is queried only when Scout Live Loads is clicked. That search opens `https://one.dat.com/search-loads` with the standby session and fills Origin, DH-O, Destination, DH-D, Equipment Type, Load Type, Length ft, Weight lbs, and Date Range in order, then clicks SEARCH. Credentials and DAT session cookies stay in server memory for that login only and are not returned to the browser. If DAT One asks for a verification code, the modal reopens on that step. If bot protection or a missing browser blocks the server login, the Load Boards picker says so and no sample loads are labeled as live DAT freight. Disconnect clears the in-memory DAT session. A 429, 403, or anti-bot challenge stops the search immediately.
- Connect Trucker Tools from the Load Boards picker. The login modal closes on submit while the server signs in at `https://bookaload.truckertools.com/loads`. Register opens `https://bookaload.truckertools.com/signup`. A successful login leaves the Trucker Tools session on standby and does not search loads yet. Trucker Tools is queried only when Scout Live Loads is clicked. That search reuses the standby session and fills Origin, DH-O, Destination, DH-D, Equipment Type, Length ft, Weight lbs, and Date Range on Find & Book Loads. Trucker Tools has no Full/Partial field, so HaulDesk keeps Load Type as a local filter. Credentials stay in server memory for that login only and are not returned to the browser. If Trucker Tools asks for a verification code, the modal reopens on that step. Disconnect closes the browser session and deletes its temporary profile. Invalid credentials, a 429, a 403, or an anti-bot challenge stop immediately, and HaulDesk does not invent Trucker Tools loads.
- Cross-platform duplicate merge across those boards, keeping the richest record and listing every source on `seenOn` / `alsoOn`
- Scout filters match the DAT One Search Loads bar: Origin, DH-O, swap, Destination, DH-D, Equipment Type with ALL/ONLY, Load Type, Length ft, Weight lbs, and Date Range. Date Range opens a calendar where a single day or a start-to-end range can be picked. Include Deadhead, Search Back, and HaulDesk Min $/mi sit on the secondary row. Weight lbs is the only load-weight cap. Box Truck (`SB`) stays in the 12 DAT classes plus box trucks. Sample coverage lanes, including partials and box trucks, are labeled sample.
- Active Assigned Loads stays collapsed on the Dispatcher tab until the header is opened. Pick stays on Scouted Loads and AI-Scored Top 5 Picks.
- The Pick modal shows the original board posting link. TQL, 123Loadboard, DAT One, and Trucker Tools note that board login is required for broker contact or booking. Sample loads with no board URL are labeled sample.
- Dispatcher cargo column shows Full or Partial only when the board provides it, otherwise Not listed, plus posted weight against the equipment capacity, length, and commodity notes
- Date Range keeps loads whose pickup falls between the start and end dates, including year-less board dates resolved against the current year. Clear removes the date filter; Today sets both ends to the current day. Scout Live Loads sends the selected range to DAT One and Trucker Tools.
- AI Agent chat and voice live in a right-edge drawer that stays collapsed until opened
- FMCSA SAFER carrier lookup by USDOT or MC
- ELD connector for Motive, Samsara, Geotab, or Omnitracs. Live vehicle locations are used only after Test Connection succeeds; otherwise telemetry stays labeled ELD: Simulated. API secrets stay in App Secrets.
- Dispatcher Manage Drivers roster adds, removes, and updates driver status and insurance. Safety, Driver, and load assignment read the same saved roster.
- Pick on a Dispatcher load sends a broker outreach email using the saved dispatcher profile, including company address, phone, USDOT, and MC. The button then turns orange (`Sent · Awaiting Reply`) and opens the exact sent message. `POST /api/loads/confirm-broker` or Mark Broker Confirmed turns the button green and enables Assign to Driver. Test Email sends a copy to the dispatcher. Server sending uses Gmail SMTP when `SMTP_PASS` is set: the 16-character Gmail App Password for `vjabbal2018@gmail.com`. Host, port, and user default to `smtp.gmail.com`, `465`, and that Gmail address. `RESEND_API_KEY` remains an optional fallback. Until `SMTP_PASS` is set, the outreach is recorded and Open in Email App and Copy Email stay available.
- Live National Weather Service alerts along each corridor
- Persistent load assignment and driver milestones
- Heuristic AI operations agent with optional LLM synthesis when `XAI_API_KEY` is set
- Base Operations Plan plus an optional Voice AI Add-On, with a demo tier switcher for locked vs unlocked voice capture

## Run locally

HaulDesk listens on [http://localhost:43123](http://localhost:43123). Local development stores data in `.pglite/` when `DATABASE_URL` is unset. DAT One and Trucker Tools server login need Chrome or Chromium, including the Chromium build installed by Playwright.

```bash
npm install
npx playwright install chromium
npm run dev
```

Install Google Chrome or Chromium if you prefer a system browser. To point HaulDesk at a specific binary:

```bash
export CHROME_PATH="/path/to/chrome-or-chromium"
npm run dev
```

Copy `.env.example` to `.env.local` only when you want optional local secrets. Do not commit `.env*` files.

## Run with Docker

Docker Compose starts Postgres and HaulDesk with Playwright Chromium:

```bash
docker compose up --build
```

Then open [http://localhost:43123](http://localhost:43123). The Compose file uses a local-only Postgres password. Change it before any shared deployment.

The HaulDesk Companion Chrome extension is in `extensions/hauldesk-chrome-extension`. Load that folder unpacked from `chrome://extensions` for local testing on `http://localhost:43123`.
