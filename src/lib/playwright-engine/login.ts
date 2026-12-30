import type { Locator, Page } from "playwright";
import { clearAndType, waitForQuiet } from "@/lib/playwright-engine/interact";
import { isChallengeText, isLoginFailureText, isTwoFactorText } from "@/lib/playwright-engine/twofa";

export type LoginSnapshot = {
  href: string;
  title: string;
  text: string;
  hasPassword: boolean;
  hasCodeInput: boolean;
  challenge: boolean;
  twoFactor: boolean;
  loginFailure: boolean;
};

const CODE_INPUT_SELECTOR = [
  'input[autocomplete="one-time-code"]',
  'input[inputmode="numeric"]',
  'input[name*="code" i]',
  'input[id*="code" i]',
  'input[placeholder*="code" i]',
].join(", ");

const EXCLUDED_INPUT_TYPES = new Set(["email", "password", "search", "hidden", "checkbox", "radio", "submit", "button", "file"]);

async function inputType(input: Locator) {
  return ((await input.getAttribute("type")) || "text").toLowerCase();
}

async function isExcludedLoginInput(input: Locator) {
  const type = await inputType(input);
  if (EXCLUDED_INPUT_TYPES.has(type)) return true;
  const autocomplete = ((await input.getAttribute("autocomplete")) || "").toLowerCase();
  if (autocomplete === "username" || autocomplete === "email" || autocomplete === "current-password" || autocomplete === "new-password") {
    return true;
  }
  return false;
}

async function visibleLocators(locator: Locator) {
  const visible: Locator[] = [];
  const count = await locator.count();
  for (let i = 0; i < count; i += 1) {
    const item = locator.nth(i);
    if (!(await item.isVisible().catch(() => false))) continue;
    if (await isExcludedLoginInput(item)) continue;
    visible.push(item);
  }
  return visible;
}

export async function visibleOtpDigitInputs(page: Page) {
  return visibleLocators(page.locator('input[maxlength="1"]'));
}

export async function hasVisibleCodeInput(page: Page) {
  const named = await visibleLocators(page.locator(CODE_INPUT_SELECTOR));
  if (named.length) return true;
  return (await visibleOtpDigitInputs(page)).length >= 4;
}

async function hasVisiblePassword(page: Page) {
  const passwords = page.locator('input[type="password"]');
  const count = await passwords.count();
  for (let i = 0; i < count; i += 1) {
    if (await passwords.nth(i).isVisible().catch(() => false)) return true;
  }
  return false;
}

export async function readLoginSnapshot(page: Page): Promise<LoginSnapshot> {
  const href = page.url();
  const title = await page.title().catch(() => "");
  const text = ((await page.locator("body").innerText().catch(() => "")) || "").slice(0, 3000);
  const hasPassword = await hasVisiblePassword(page);
  const hasCodeInput = await hasVisibleCodeInput(page);
  return {
    href,
    title,
    text,
    hasPassword,
    hasCodeInput,
    challenge: isChallengeText(title, text),
    twoFactor: hasCodeInput && !hasPassword && isTwoFactorText(href, text),
    loginFailure: isLoginFailureText(text),
  };
}

export async function waitForLoginTransition(
  page: Page,
  options: {
    timeoutMs?: number;
    isSignedIn: (snapshot: LoginSnapshot) => boolean | Promise<boolean>;
  },
) {
  const timeoutMs = options.timeoutMs ?? 8000;
  const deadline = Date.now() + timeoutMs;
  let snapshot = await readLoginSnapshot(page);
  while (Date.now() < deadline) {
    if (snapshot.challenge || snapshot.loginFailure) return snapshot;
    if (await options.isSignedIn(snapshot)) return snapshot;
    await page.waitForTimeout(400);
    snapshot = await readLoginSnapshot(page);
  }
  return snapshot;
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
  const digits = code.replace(/\s+/g, "");
  const boxes = await visibleOtpDigitInputs(page);
  if (boxes.length >= 4) {
    for (let i = 0; i < boxes.length; i += 1) {
      await clearAndType(boxes[i], digits[i] ?? "");
    }
  } else {
    const inputs = await visibleLocators(page.locator(CODE_INPUT_SELECTOR));
    const input = inputs[0];
    if (!input) return false;
    await clearAndType(input, digits);
  }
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
