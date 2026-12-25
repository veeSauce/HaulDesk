# HaulDesk

Trucking operations and AI dispatch dashboard with Dispatcher, Safety Team, and Driver tabs.

- Live public load scouting from Trulos, TQL guest search, 123Loadboard previews, and DAT One when `DAT_API_KEY` or `DAT_CLIENT_ID` + `DAT_CLIENT_SECRET` are set in App Secrets
- Cross-platform duplicate merge across those boards, keeping the richest record and listing every source on `seenOn` / `alsoOn`
- FMCSA SAFER carrier lookup by USDOT or MC
- Simulated ELD telemetry on real interstate corridors, labeled as simulated
- Live National Weather Service alerts along each corridor
- Persistent load assignment and driver milestones
- Heuristic AI operations agent with optional LLM synthesis when `XAI_API_KEY` is set
- Base Operations Plan plus an optional Voice AI Add-On, with a demo tier switcher for locked vs unlocked voice capture

```bash
npm install
npm run dev
```
