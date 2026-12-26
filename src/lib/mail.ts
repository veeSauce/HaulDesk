import nodemailer from "nodemailer";

export type MailSecretCheck = {
  name: string;
  label: string;
  set: boolean;
};

export type MailConfig = {
  configured: boolean;
  provider: "smtp" | "resend" | "none";
  note: string;
  checklist: MailSecretCheck[];
};

const DEFAULT_SMTP_HOST = "smtp.gmail.com";
const DEFAULT_SMTP_PORT = 465;
const DEFAULT_SMTP_USER = "vjabbal2018@gmail.com";

function env(name: string): string {
  return process.env[name]?.trim() ?? "";
}

function smtpPass(): string {
  return (process.env.SMTP_PASS ?? "").replace(/\s+/g, "");
}

function smtpHost(): string {
  return env("SMTP_HOST") || DEFAULT_SMTP_HOST;
}

function smtpPort(): number {
  const raw = env("SMTP_PORT");
  const port = Number(raw || String(DEFAULT_SMTP_PORT));
  return Number.isFinite(port) && port > 0 ? port : DEFAULT_SMTP_PORT;
}

function smtpUser(): string {
  return env("SMTP_USER") || DEFAULT_SMTP_USER;
}

function smtpFromAddress(): string {
  return env("EMAIL_FROM") || env("SMTP_FROM") || smtpUser();
}

function resendFromAddress(): string {
  return env("EMAIL_FROM") || env("SMTP_FROM");
}

function checklist(): MailSecretCheck[] {
  return [
    {
      name: "SMTP_PASS",
      label: "16-character Gmail App Password for vjabbal2018@gmail.com",
      set: Boolean(smtpPass()),
    },
    { name: "SMTP_HOST", label: `Gmail SMTP host, default ${DEFAULT_SMTP_HOST}`, set: true },
    { name: "SMTP_PORT", label: "Gmail SMTP port, default 465 SSL or 587 STARTTLS", set: true },
    { name: "SMTP_USER", label: `Gmail address, default ${DEFAULT_SMTP_USER}`, set: true },
    { name: "RESEND_API_KEY", label: "Optional Resend API key fallback", set: Boolean(env("RESEND_API_KEY")) },
    { name: "EMAIL_FROM", label: "Optional from address; Gmail SMTP defaults to the Gmail user", set: Boolean(env("EMAIL_FROM") || env("SMTP_FROM") || smtpPass()) },
  ];
}

export function mailConfig(): MailConfig {
  const checks = checklist();
  if (smtpPass()) {
    const port = smtpPort();
    const mode = port === 465 ? "SSL" : "STARTTLS";
    return {
      configured: true,
      provider: "smtp",
      note: `Server email is configured with Gmail SMTP as ${smtpUser()} on ${smtpHost()}:${port} (${mode}).`,
      checklist: checks,
    };
  }
  if (env("RESEND_API_KEY") && resendFromAddress()) {
    return {
      configured: true,
      provider: "resend",
      note: "SMTP_PASS is not set. Server email is using the Resend fallback.",
      checklist: checks,
    };
  }
  if (env("RESEND_API_KEY") && !resendFromAddress()) {
    return {
      configured: false,
      provider: "none",
      note: "Add SMTP_PASS in App Secrets for Gmail sending. RESEND_API_KEY is set, but EMAIL_FROM is also required for the Resend fallback. Until then, use Open in Email App or Copy Email.",
      checklist: checks,
    };
  }
  return {
    configured: false,
    provider: "none",
    note: "Add SMTP_PASS in App Secrets: the 16-character Gmail App Password for vjabbal2018@gmail.com. HaulDesk then sends through smtp.gmail.com. RESEND_API_KEY remains an optional fallback. Until SMTP_PASS is set, use Open in Email App or Copy Email.",
    checklist: checks,
  };
}

export async function sendMail(to: string[], subject: string, body: string): Promise<void> {
  const config = mailConfig();
  if (!config.configured) throw new Error(config.note);
  if (config.provider === "smtp") {
    await sendSmtp(to, subject, body);
    return;
  }
  await sendResend(to, subject, body);
}

async function sendResend(to: string[], subject: string, body: string): Promise<void> {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env("RESEND_API_KEY")}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: resendFromAddress(),
      to,
      subject,
      text: body,
    }),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 240);
    throw new Error(`Resend rejected the email (${response.status}). ${detail}`);
  }
}

function safeMailError(error: unknown): string {
  const message = error instanceof Error ? error.message : "Gmail SMTP send failed.";
  const pass = smtpPass();
  return pass ? message.split(pass).join("[redacted]") : message;
}

async function sendSmtp(to: string[], subject: string, body: string): Promise<void> {
  const port = smtpPort();
  const transporter = nodemailer.createTransport({
    host: smtpHost(),
    port,
    secure: port === 465,
    requireTLS: port !== 465,
    auth: {
      user: smtpUser(),
      pass: smtpPass(),
    },
  });
  try {
    await transporter.sendMail({
      from: smtpFromAddress(),
      to,
      subject,
      text: body,
    });
  } catch (error) {
    throw new Error(safeMailError(error));
  } finally {
    transporter.close();
  }
}
