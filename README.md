# HaulDesk

Trucking operations and AI dispatch dashboard with Dispatcher, Safety Team, and Driver tabs.

- Live public load scouting from Trulos, TQL guest search, 123Loadboard previews, DAT One when connected or when `DAT_API_KEY` or `DAT_CLIENT_ID` + `DAT_CLIENT_SECRET` are set in App Secrets, and Trucker Tools / TruckSmarter when those signed-in Playwright sessions are live
- HaulDesk auto-detects Playwright Chromium on startup. When Chromium is available, Load Boards Connect and Scout Live Loads use the server-side Playwright runner. The HaulDesk Companion Chrome extension stays available as an optional fallback on a browserless host. The picker shows Live, Session Expired, or Not Connected. Passwords are used only for the current sign-in, are not written to disk, and are not returned to the browser. Saved Playwright sessions stay in `.hauldesk-data/` (gitignored). If a board asks for a 2FA / OTP code, the Connect modal pauses on Enter 2FA Code. Signup links stay on each Connect modal: `https://bookaload.truckertools.com/signup`, `https://app.trucksmarter.com/signup`, and DAT One signup.
- Connect DAT One from the Load Boards picker. A successful Playwright login leaves the DAT One session on standby and does not search loads yet. DAT One is queried only when Scout Live Loads is clicked. That search opens `https://one.dat.com/search-loads` and fills Origin, DH-O, Destination, DH-D, Equipment Type, Load Type, Length ft, Weight lbs, and Date Range, then clicks SEARCH. If DAT One asks for a verification code, the modal reopens on that step. A 429, 403, CAPTCHA, or anti-bot challenge stops immediately. Filter or session failures return 0 DAT One loads and a single error banner.
- Connect Trucker Tools and TruckSmarter the same way. Trucker Tools search switches Origin and Destination to Address, clears leftover values, sets DH-O / DH-D, and parses real load rows. TruckSmarter uses the live Pickup, Delivery, Trailer type, Pickup Date, filter chips, and Search controls. Invalid credentials, a 429, a 403, a CAPTCHA, or an expired session stop immediately, and HaulDesk does not invent board loads. Failed Connect or Scout steps save a local diagnostic screenshot that the error banner can show.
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

HaulDesk listens on [http://localhost:43123](http://localhost:43123). When Chromium is available, Load Boards Connect and Scout Live Loads use the server-side Playwright runner. Saved board sessions stay in `.hauldesk-data/` and are never committed.

1. Install dependencies and Playwright Chromium:

```bash
npm install
npx playwright install --with-deps chromium
```

2. Copy optional secrets into `.env.local` when you want AI synthesis or broker email:

```bash
cp .env.example .env.local
```

Set `XAI_API_KEY` for optional LLM synthesis and `SMTP_PASS` for Gmail SMTP. Leave them blank to run the dashboard without those integrations. Do not commit `.env*` files.

3. Start the app:

```bash
npm run dev
```

Install Google Chrome or Chromium if you prefer a system browser. To point HaulDesk at a specific binary, set `CHROME_PATH`. On a browserless host, download the HaulDesk Companion Chrome extension from Load Boards.

## Run with Docker

Docker Compose starts Postgres and HaulDesk with Playwright Chromium. Board sessions persist in the `hauldesk-data` volume across container restarts.

1. Copy optional secrets if you want them in the container environment:

```bash
cp .env.example .env.local
```

Set `XAI_API_KEY` and `SMTP_PASS` in `.env.local` when those integrations are needed.

2. Build and start:

```bash
docker compose up --build
```

3. Open [http://localhost:43123](http://localhost:43123). The Compose file uses a local-only Postgres password. Change it before any shared deployment.

The HaulDesk Companion Chrome extension is in `extensions/hauldesk-chrome-extension`. Load that folder unpacked from `chrome://extensions` for local testing on `http://localhost:43123`.
