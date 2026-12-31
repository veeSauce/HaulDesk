import type { Locator, Page } from "playwright";
import { STATE_NAMES } from "@/lib/geo";

export type PlaceQuery = {
  city: string;
  state: string;
  typed: string;
};

export function parsePlaceQuery(value: string): PlaceQuery {
  const parts = String(value || "").split(",");
  const city = (parts[0] || "").trim();
  const rawState = (parts[1] || "").trim();
  const state = rawState.slice(0, 2).toUpperCase();
  const named = rawState && !/^[A-Za-z]{2}$/.test(rawState)
    ? Object.entries(STATE_NAMES).find(([, name]) => name.replace(/-/g, " ") === rawState.toLowerCase())?.[0] || ""
    : "";
  const code = named || (/^[A-Z]{2}$/.test(state) && state in STATE_NAMES ? state : "");
  return { city, state: code, typed: code ? `${city}, ${code}` : city };
}

export function stateDisplayName(code: string): string {
  return (STATE_NAMES[code.toUpperCase()] || "").replace(/-/g, " ");
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function textHasState(text: string, state: string): boolean {
  if (!state) return true;
  const value = String(text || "");
  const code = state.trim().toUpperCase();
  const name = stateDisplayName(code);
  if (new RegExp(`\\b${escapeRegExp(code)}\\b`, "i").test(value)) return true;
  return Boolean(name && value.toLowerCase().includes(name));
}

export function textHasCity(text: string, city: string): boolean {
  if (!city) return false;
  return new RegExp(escapeRegExp(city), "i").test(String(text || ""));
}

export function placeTextMatches(text: string, city: string, state: string): boolean {
  return textHasCity(text, city) && textHasState(text, state);
}

export function suggestionScore(text: string, city: string, state: string): number {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  if (!value || !textHasCity(value, city)) return -1;
  if (/search supports|anywhere|^city$|^state$|^zone/i.test(value)) return -1;
  const stateHit = textHasState(value, state);
  if (state && !stateHit) return -1;
  if (value.toLowerCase().startsWith(city.toLowerCase()) && stateHit) return 3;
  if (stateHit) return 2;
  return state ? -1 : 1;
}

export async function pickMatchingOption(options: Locator, city: string, state: string) {
  const count = await options.count();
  let bestIndex = -1;
  let bestScore = -1;
  for (let index = 0; index < count; index += 1) {
    const text = (await options.nth(index).innerText().catch(() => "")).replace(/\s+/g, " ").trim();
    const score = suggestionScore(text, city, state);
    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  }
  if (bestIndex < 0 || bestScore < 0) return null;
  return options.nth(bestIndex);
}

export async function waitForMatchingOption(page: Page, options: Locator, city: string, state: string, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const match = await pickMatchingOption(options, city, state);
    if (match) return match;
    await page.waitForTimeout(150);
  }
  return pickMatchingOption(options, city, state);
}
