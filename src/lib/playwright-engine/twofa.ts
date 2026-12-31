export type BoardPhase =
  | "idle"
  | "connecting"
  | "needs_2fa"
  | "syncing"
  | "live"
  | "blocked"
  | "failed"
  | "expired";

export type TwoFaEvent =
  | "start"
  | "prompt"
  | "submit"
  | "success"
  | "reject"
  | "timeout"
  | "block"
  | "expire"
  | "disconnect";

export function applyTwoFaEvent(phase: BoardPhase, event: TwoFaEvent): BoardPhase {
  if (event === "disconnect") return "idle";
  if (event === "block") return "blocked";
  if (event === "expire") return "expired";
  if (event === "start" && (phase === "idle" || phase === "failed" || phase === "blocked" || phase === "expired" || phase === "live")) {
    return "connecting";
  }
  if (event === "prompt" && phase === "connecting") return "needs_2fa";
  if (event === "submit" && phase === "needs_2fa") return "connecting";
  if (event === "success" && (phase === "connecting" || phase === "needs_2fa")) return "live";
  if (event === "reject" && (phase === "connecting" || phase === "needs_2fa")) return "failed";
  if (event === "timeout" && (phase === "connecting" || phase === "needs_2fa")) return "failed";
  return phase;
}

export function connectionLabel(phase: BoardPhase, connected: boolean): "Live" | "Session Expired" | "Not Connected" {
  if (connected || phase === "live" || phase === "syncing") return "Live";
  if (phase === "expired") return "Session Expired";
  return "Not Connected";
}

export function isTwoFactorText(href: string, text: string) {
  return /verification code|authenticator|two-factor|\b2fa\b|one-time|enter the code|security code|\bmfa\b|one time code/i.test(`${href} ${text}`);
}

export function isChallengeText(title: string, text: string) {
  return /just a moment|security verification|verify you are human|cf-turnstile|attention required|captcha/i.test(`${title} ${text}`);
}

export function isLoginFailureText(text: string) {
  return /wrong email or password|invalid email or password|incorrect password|couldn't find your account|access denied|wrong username or password/i.test(text);
}
