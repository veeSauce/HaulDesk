import { sql } from "@/lib/db";

export type PlanId = "base" | "base_voice";

export type PlanCatalogItem = {
  id: PlanId;
  name: string;
  priceMonthly: number;
  tagline: string;
  includes: string[];
};

export const PLAN_CATALOG: PlanCatalogItem[] = [
  {
    id: "base",
    name: "Base Operations Plan",
    priceMonthly: 149,
    tagline: "Dispatcher, Safety, and Driver tabs with text AI operations.",
    includes: [
      "Live public load scouting and AI Top Picks",
      "FMCSA SAFER carrier lookup",
      "Safety map, simulated ELD telemetry, and NWS alerts",
      "Driver trip view, milestones, and text AI agent",
    ],
  },
  {
    id: "base_voice",
    name: "Base + Voice AI Add-On",
    priceMonthly: 198,
    tagline: "Adds push-to-talk queries and a hands-free driver/dispatcher copilot.",
    includes: [
      "Everything in Base Operations Plan",
      "Push-to-talk voice-to-text in the AI Operations Agent",
      "Hands-free driver and dispatcher voice commands",
      "Browser speech capture with xAI Speech-to-Text when a key is configured",
    ],
  },
];

export const VOICE_ADDON_PRICE = 49;

export function hasVoiceAddon(planId: PlanId): boolean {
  return planId === "base_voice";
}

export async function getPlanId(): Promise<PlanId> {
  const rows = await sql<{ plan_id: string }>("select plan_id from billing_plan where id = 1");
  return rows[0]?.plan_id === "base_voice" ? "base_voice" : "base";
}

export async function setPlanId(planId: PlanId): Promise<PlanId> {
  if (planId !== "base" && planId !== "base_voice") throw new Error("Unknown plan");
  await sql(
    `insert into billing_plan (id, plan_id, updated_at) values (1, $1, now())
     on conflict (id) do update set plan_id = excluded.plan_id, updated_at = now()`,
    [planId],
  );
  return planId;
}

export async function billingSnapshot() {
  const planId = await getPlanId();
  return {
    planId,
    voiceEnabled: hasVoiceAddon(planId),
    catalog: PLAN_CATALOG,
    voiceAddonPrice: VOICE_ADDON_PRICE,
    demo: true,
    sttProvider: process.env.XAI_API_KEY?.trim() ? "xai" : "browser",
  };
}
