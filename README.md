# HaulDesk

Trucking operations and AI dispatch dashboard with Dispatcher, Safety Team, and Driver tabs.

- Live public load scouting from Trulos, TQL guest search, 123Loadboard previews, and DAT One when `DAT_API_KEY` or `DAT_CLIENT_ID` + `DAT_CLIENT_SECRET` are set in App Secrets
- Cross-platform duplicate merge across those boards, keeping the richest record and listing every source on `seenOn` / `alsoOn`
- Dispatcher cargo column shows Full or Partial only when the board provides it, otherwise Not listed, plus any posted weight, length, and commodity notes
- AI Agent chat and voice live in a right-edge drawer that stays collapsed until opened
- FMCSA SAFER carrier lookup by USDOT or MC
- ELD connector for Motive, Samsara, Geotab, or Omnitracs. Live vehicle locations are used only after Test Connection succeeds; otherwise telemetry stays labeled ELD: Simulated. API secrets stay in App Secrets.
- Live National Weather Service alerts along each corridor
- Persistent load assignment and driver milestones
- Heuristic AI operations agent with optional LLM synthesis when `XAI_API_KEY` is set
- Base Operations Plan plus an optional Voice AI Add-On, with a demo tier switcher for locked vs unlocked voice capture

```bash
npm install
npm run dev
```
