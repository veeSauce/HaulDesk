# HaulDesk

Trucking operations and AI dispatch dashboard with Dispatcher, Safety Team, and Driver tabs.

- Live public load scouting from Trulos, TQL guest search, 123Loadboard previews, and DAT One when `DAT_API_KEY` or `DAT_CLIENT_ID` + `DAT_CLIENT_SECRET` are set in App Secrets
- Connect DAT One in the header opens a login modal for the DAT One email and password. The modal closes on submit while the server signs in and syncs dashboard loads. The header pill shows Connecting, Syncing, a verification-code prompt, or Connected. Credentials and DAT session cookies stay in server memory for that login only and are not returned to the browser. If DAT One asks for a verification code, the modal reopens on that step. If bot protection or a missing browser blocks the server login, the pill says so and no sample loads are labeled as live DAT freight. Disconnect clears the in-memory DAT session. Later refreshes reuse that signed-in session and fetch the dashboard one step at a time. A 429, 403, or anti-bot challenge stops the sync immediately.
- Cross-platform duplicate merge across those boards, keeping the richest record and listing every source on `seenOn` / `alsoOn`
- Dispatcher Equipment filter is a DAT One class picker with ALL/ONLY, multi-select codes V F R S SB N C D K B Z O T, and each class max payload. Box Truck (`SB`) is its own option with a 10,000 lb default max. A Max Load Weight / Remaining Capacity cap can lower the legal max; scouted loads and Top 5 keep only matching classes whose posted weight fits the effective cap. Sample coverage lanes, including partials and box trucks, are labeled sample.
- Active Assigned Loads stays collapsed on the Dispatcher tab until the header is opened. Pick stays on Scouted Loads and AI-Scored Top 5 Picks.
- The Pick modal shows the original board posting link. TQL, 123Loadboard, and DAT One note that board login is required for broker contact or booking. Sample loads with no board URL are labeled sample.
- Dispatcher cargo column shows Full or Partial only when the board provides it, otherwise Not listed, plus posted weight against the equipment capacity, length, and commodity notes
- Pickup date filter keeps only loads on or after the selected date, including year-less board dates resolved against the current year
- AI Agent chat and voice live in a right-edge drawer that stays collapsed until opened
- FMCSA SAFER carrier lookup by USDOT or MC
- ELD connector for Motive, Samsara, Geotab, or Omnitracs. Live vehicle locations are used only after Test Connection succeeds; otherwise telemetry stays labeled ELD: Simulated. API secrets stay in App Secrets.
- Dispatcher Manage Drivers roster adds, removes, and updates driver status and insurance. Safety, Driver, and load assignment read the same saved roster.
- Pick on a Dispatcher load sends a broker outreach email using the saved dispatcher profile, including company address, phone, USDOT, and MC. The button then turns yellow (`Sent · Awaiting Reply`) and opens the exact sent message. `POST /api/loads/confirm-broker` or Mark Broker Confirmed turns the button green and enables Assign to Driver. Test Email sends a copy to the dispatcher. Server sending uses Gmail SMTP when `SMTP_PASS` is set: the 16-character Gmail App Password for `vjabbal2018@gmail.com`. Host, port, and user default to `smtp.gmail.com`, `465`, and that Gmail address. `RESEND_API_KEY` remains an optional fallback. Until `SMTP_PASS` is set, the outreach is recorded and Open in Email App and Copy Email stay available.
- Live National Weather Service alerts along each corridor
- Persistent load assignment and driver milestones
- Heuristic AI operations agent with optional LLM synthesis when `XAI_API_KEY` is set
- Base Operations Plan plus an optional Voice AI Add-On, with a demo tier switcher for locked vs unlocked voice capture

```bash
npm install
npm run dev
```
