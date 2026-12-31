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

const EMAIL_INPUT_SELECTOR = [
  'input[type="email"]',
  'input[name="email"]',
  'input[name="username"]',
  "input#username",
  'input[autocomplete="username"]',
  'input[autocomplete="email"]',
  'input[placeholder*="example.com" i]',
  'input[placeholder*="email" i]',
].join(", ");

const PASSWORD_INPUT_SELECTOR = 'input[type="password"]';
const LOGIN_FORM_TIMEOUT_MS = 15_000;
const PASSWORD_STEP_TIMEOUT_MS = 10_000;

type LoginSurface = "form" | "challenge" | "twoFactor" | "signedIn";

async function firstVisible(locator: Locator) {
  const count = await locator.count();
  for (let i = 0; i < count; i += 1) {
    const item = locator.nth(i);
    if (await item.isVisible().catch(() => false)) return item;
  }
  return null;
}

function emailInputs(page: Page) {
  return page.locator(EMAIL_INPUT_SELECTOR);
}

function passwordInputs(page: Page) {
  return page.locator(PASSWORD_INPUT_SELECTOR);
}

function looksLikeLoginUrl(href: string) {
  return /login|signin|sign-in|auth0|oauth|\/u\/login|identifier/i.test(href);
}

async function loginSurface(page: Page): Promise<LoginSurface | null> {
  const snapshot = await readLoginSnapshot(page);
  if (snapshot.challenge) return "challenge";
  if (snapshot.twoFactor || (snapshot.hasCodeInput && !snapshot.hasPassword)) return "twoFactor";
  if (await firstVisible(emailInputs(page)) || await firstVisible(passwordInputs(page))) return "form";
  return null;
}

async function signedInWithoutLoginForm(page: Page) {
  const snapshot = await readLoginSnapshot(page);
  if (snapshot.challenge || snapshot.hasPassword || snapshot.hasCodeInput) return false;
  if (await firstVisible(emailInputs(page))) return false;
  return !looksLikeLoginUrl(snapshot.href);
}

async function waitForLoginSurface(page: Page, timeoutMs: number): Promise<LoginSurface> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const surface = await loginSurface(page);
    if (surface) return surface;
    await page.waitForTimeout(200);
  }
  const surface = await loginSurface(page);
  if (surface) return surface;
  if (await signedInWithoutLoginForm(page)) return "signedIn";
  throw new Error("Login form did not appear");
}

async function waitForPasswordStep(page: Page, timeoutMs: number): Promise<"password" | "challenge" | "twoFactor" | "signedIn"> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const snapshot = await readLoginSnapshot(page);
    if (snapshot.challenge) return "challenge";
    if (snapshot.twoFactor || (snapshot.hasCodeInput && !snapshot.hasPassword)) return "twoFactor";
    if (await firstVisible(passwordInputs(page))) return "password";
    await page.waitForTimeout(200);
  }
  const snapshot = await readLoginSnapshot(page);
  if (snapshot.challenge) return "challenge";
  if (snapshot.twoFactor || (snapshot.hasCodeInput && !snapshot.hasPassword)) return "twoFactor";
  if (await firstVisible(passwordInputs(page))) return "password";
  if (await signedInWithoutLoginForm(page)) return "signedIn";
  throw new Error("Login form did not appear");
}

async function clickLoginSubmit(page: Page) {
  const auth0 = await firstVisible(page.locator("button.auth0-lock-submit"));
  if (auth0) {
    await auth0.click({ timeout: 8000 });
    return;
  }
  const submit = await firstVisible(page.locator('button[type="submit"]'));
  if (submit) {
    await submit.click({ timeout: 8000 });
    return;
  }
  const named = await firstVisible(page.getByRole("button", { name: /log in|sign in|continue|submit|next/i }));
  if (named) {
    await named.click({ timeout: 8000 });
    return;
  }
  await page.keyboard.press("Enter");
}

async function fillVisibleEmail(page: Page, email: string) {
  const emailInput = await firstVisible(emailInputs(page));
  if (!emailInput) return false;
  await clearAndType(emailInput, email);
  const typed = await emailInput.inputValue().catch(() => "");
  if (typed !== email) throw new Error("Login email field did not receive the typed value");
  return true;
}

async function fillVisiblePassword(page: Page, password: string) {
  const passwordInput = await firstVisible(passwordInputs(page));
  if (!passwordInput) return false;
  await clearAndType(passwordInput, password);
  return true;
}

export async function fillLoginForm(page: Page, email: string, password: string) {
  const initial = await waitForLoginSurface(page, LOGIN_FORM_TIMEOUT_MS);
  if (initial !== "form") return initial === "twoFactor" ? "email" : "password";

  await fillVisibleEmail(page, email);

  if (await firstVisible(passwordInputs(page))) {
    await fillVisiblePassword(page, password);
    await clickLoginSubmit(page);
    await waitForQuiet(page, 1200);
    return "password";
  }

  await clickLoginSubmit(page);
  await waitForQuiet(page, 400);

  const next = await waitForPasswordStep(page, PASSWORD_STEP_TIMEOUT_MS);
  if (next !== "password") return next === "twoFactor" ? "email" : "password";

  await fillVisiblePassword(page, password);
  await clickLoginSubmit(page);
  await waitForQuiet(page, 1200);
  return "password";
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
