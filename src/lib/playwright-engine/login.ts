import type { Page } from "playwright";
import { clearAndType, waitForQuiet } from "@/lib/playwright-engine/interact";
import { isChallengeText, isLoginFailureText, isTwoFactorText } from "@/lib/playwright-engine/twofa";

export async function readLoginSnapshot(page: Page) {
  const href = page.url();
  const title = await page.title().catch(() => "");
  const text = ((await page.locator("body").innerText().catch(() => "")) || "").slice(0, 3000);
  const hasPassword = await page.locator('input[type="password"]').first().isVisible().catch(() => false);
  return {
    href,
    title,
    text,
    hasPassword,
    challenge: isChallengeText(title, text),
    twoFactor: isTwoFactorText(href, text),
    loginFailure: isLoginFailureText(text),
  };
}

export async function fillLoginForm(page: Page, email: string, password: string) {
  const emailInput = page.locator('input[type="email"], input[name="email"], input[name="username"], input#username, input[autocomplete="username"], input[autocomplete="email"]').first();
  const passwordInput = page.locator('input[type="password"]').first();
  if (await emailInput.count()) await clearAndType(emailInput, email);
  if (await passwordInput.isVisible().catch(() => false)) await clearAndType(passwordInput, password);
  const button = page.getByRole("button", { name: /log in|sign in|continue|submit|next/i }).first();
  if (await button.count()) await button.click({ timeout: 8000 });
  else await page.keyboard.press("Enter");
  await waitForQuiet(page, 1200);
  return (await passwordInput.count()) ? "password" : "email";
}

export async function fillVerificationCode(page: Page, code: string) {
  const input = page.locator('input[autocomplete="one-time-code"], input[inputmode="numeric"], input[name*="code" i], input[id*="code" i], input[placeholder*="code" i]').first();
  if (!(await input.count())) return false;
  await clearAndType(input, code);
  const button = page.getByRole("button", { name: /continue|verify|submit|confirm|log in/i }).first();
  if (await button.count()) await button.click({ timeout: 8000 });
  else await page.keyboard.press("Enter");
  await waitForQuiet(page, 1200);
  return true;
}

export function waitForCode(state: { pendingCode: string; codeWaiters: Array<(code: string) => void> }) {
  if (state.pendingCode) {
    const code = state.pendingCode;
    state.pendingCode = "";
    return Promise.resolve(code);
  }
  return new Promise<string>((resolve) => {
    const timer = setTimeout(() => resolve(""), 10 * 60_000);
    state.codeWaiters.push((code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}
