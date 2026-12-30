import type { Locator, Page } from "playwright";

export async function clearFirst(locator: Locator) {
  await locator.click({ timeout: 8000 });
  await locator.press("Control+A");
  await locator.press("Backspace");
  await locator.fill("");
}

export async function clearAndType(locator: Locator, value: string) {
  await clearFirst(locator);
  if (!value) return;
  await locator.fill(value);
}

export async function clickIfVisible(locator: Locator) {
  if (!(await locator.count())) return false;
  const first = locator.first();
  if (!(await first.isVisible().catch(() => false))) return false;
  await first.click({ timeout: 8000 });
  return true;
}

export async function pressEscape(page: Page) {
  await page.keyboard.press("Escape");
}

export async function waitForQuiet(page: Page, ms = 800) {
  await page.waitForTimeout(ms);
}
