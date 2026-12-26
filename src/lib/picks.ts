import { sql } from "@/lib/db";
import { mailConfig, sendMail } from "@/lib/mail";
import { buildPickEmail, isEmail, mailtoHref, type PickedLoad, type PickRecipientMode } from "@/lib/pick-email";
import { readDispatcherProfile } from "@/lib/profile";
import type { LoadRecord } from "@/lib/types";
import { listRoster } from "@/lib/drivers";

export type { PickedLoad, PickLifecycle } from "@/lib/pick-email";

type PickRow = {
  load_id: string;
  picked_at: string | Date;
  driver_id: string;
  recipients: string;
  subject: string;
  body: string;
  send_status: string;
  send_note: string;
  lifecycle: string | null;
  confirmed_at: string | Date | null;
  confirm_note: string | null;
};

const schemaReady = globalThis as unknown as { pickSchemaReady?: Promise<void> };
const sendWindow = globalThis as unknown as { pickSendAt?: number[] };

function iso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export async function ensurePickTables(): Promise<void> {
  schemaReady.pickSchemaReady ??= (async () => {
    await sql(`alter table drivers add column if not exists email text not null default ''`);
    await sql(`create table if not exists picked_loads (
      load_id text primary key,
      picked_at timestamptz not null default now(),
      driver_id text not null default '',
      recipients text not null default '',
      subject text not null default '',
      body text not null default '',
      send_status text not null default 'logged',
      send_note text not null default '',
      load_json jsonb,
      lifecycle text not null default 'sent',
      confirmed_at timestamptz,
      confirm_note text not null default ''
    )`);
    await sql(`alter table picked_loads add column if not exists lifecycle text not null default 'sent'`);
    await sql(`alter table picked_loads add column if not exists confirmed_at timestamptz`);
    await sql(`alter table picked_loads add column if not exists confirm_note text not null default ''`);
    await sql(`create table if not exists pick_email_log (
      id bigserial primary key,
      load_id text not null,
      created_at timestamptz not null default now(),
      driver_id text not null default '',
      recipients text not null default '',
      subject text not null default '',
      body text not null default '',
      status text not null,
      detail text not null default ''
    )`);
  })().catch((error: unknown) => {
    schemaReady.pickSchemaReady = undefined;
    throw error;
  });
  await schemaReady.pickSchemaReady;
}

function mapPick(row: PickRow): PickedLoad {
  return {
    loadId: row.load_id,
    pickedAt: iso(row.picked_at),
    driverId: row.driver_id,
    recipients: row.recipients,
    subject: row.subject,
    body: row.body ?? "",
    sendStatus: row.send_status,
    sendNote: row.send_note,
    lifecycle: row.lifecycle === "confirmed" ? "confirmed" : "sent",
    confirmedAt: row.confirmed_at ? iso(row.confirmed_at) : null,
    confirmNote: row.confirm_note ?? "",
  };
}

const PICK_COLUMNS = "load_id, picked_at, driver_id, recipients, subject, body, send_status, send_note, lifecycle, confirmed_at, confirm_note";

export async function listPickedLoads(): Promise<PickedLoad[]> {
  await ensurePickTables();
  const rows = await sql<PickRow>(`select ${PICK_COLUMNS} from picked_loads order by picked_at desc`);
  return rows.map(mapPick);
}

export async function readPickedLoad(loadId: string): Promise<PickedLoad | null> {
  await ensurePickTables();
  const rows = await sql<PickRow>(`select ${PICK_COLUMNS} from picked_loads where load_id = $1`, [loadId]);
  return rows[0] ? mapPick(rows[0]) : null;
}

function cleanRecipients(values: unknown): string[] {
  const raw = Array.isArray(values) ? values : String(values ?? "").split(/[,\s]+/);
  const emails = [...new Set(raw.map((value) => String(value).trim()).filter(Boolean))];
  if (!emails.length) throw new Error("Add at least one recipient email.");
  if (emails.length > 5) throw new Error("Use at most 5 recipient emails.");
  for (const email of emails) {
    if (!isEmail(email) || email.length > 120) throw new Error(`Invalid recipient email: ${email}`);
  }
  return emails;
}

function allowSend(): void {
  const now = Date.now();
  const recent = (sendWindow.pickSendAt ?? []).filter((stamp) => now - stamp < 10 * 60_000);
  if (recent.length >= 20) throw new Error("Too many pick emails in a short time. Try again in a few minutes.");
  recent.push(now);
  sendWindow.pickSendAt = recent;
}

export async function pickLoadAndEmail(input: {
  load?: LoadRecord;
  driverId?: string;
  mode?: PickRecipientMode;
  recipients?: unknown;
  subject?: string;
  body?: string;
}): Promise<{
  picked: PickedLoad;
  sent: boolean;
  mailConfigured: boolean;
  note: string;
  mailto: string;
  subject: string;
  body: string;
  recipients: string[];
}> {
  await ensurePickTables();
  const load = input.load;
  if (!load?.id || !load.originCity || !load.destCity) throw new Error("Load is missing required fields.");
  const driverId = String(input.driverId ?? "").trim().slice(0, 40);
  const drivers = await listRoster();
  const driver = drivers.find((item) => item.id === driverId) ?? null;
  if (driverId && !driver) throw new Error("Unknown driver.");
  const profile = await readDispatcherProfile();
  const draft = buildPickEmail(load, driver, drivers, profile);
  const subject = String(input.subject ?? draft.subject).trim().slice(0, 180) || draft.subject;
  const body = String(input.body ?? draft.body).trim().slice(0, 8000) || draft.body;
  const recipients = cleanRecipients(input.recipients);
  const config = mailConfig();
  let sendStatus = "not_configured";
  let sendNote = config.note;
  let sent = false;
  if (config.configured) {
    allowSend();
    try {
      await sendMail(recipients, subject, body);
      sent = true;
      sendStatus = "sent";
      sendNote = `Email sent to ${recipients.join(", ")}.`;
    } catch (error) {
      sendStatus = "failed";
      sendNote = error instanceof Error ? error.message : "Email send failed.";
    }
  }
  if (!config.configured) {
    sendStatus = "recorded";
    sendNote = `${config.note} The broker email was recorded and the load is awaiting reply.`;
  }
  await sql(
    `insert into picked_loads (load_id, picked_at, driver_id, recipients, subject, body, send_status, send_note, load_json, lifecycle, confirmed_at, confirm_note)
     values ($1, now(), $2, $3, $4, $5, $6, $7, $8::jsonb, 'sent', null, '')
     on conflict (load_id) do update set
       picked_at = now(),
       driver_id = excluded.driver_id,
       recipients = excluded.recipients,
       subject = excluded.subject,
       body = excluded.body,
       send_status = excluded.send_status,
       send_note = excluded.send_note,
       load_json = excluded.load_json,
       lifecycle = case when picked_loads.lifecycle = 'confirmed' then 'confirmed' else 'sent' end`,
    [load.id, driver?.id ?? "", recipients.join(", "), subject, body, sendStatus, sendNote, JSON.stringify(load)],
  );
  await sql(
    `insert into pick_email_log (load_id, driver_id, recipients, subject, body, status, detail)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [load.id, driver?.id ?? "", recipients.join(", "), subject, body, sendStatus, sendNote],
  );
  const rows = await sql<PickRow>(`select ${PICK_COLUMNS} from picked_loads where load_id = $1`, [load.id]);
  return {
    picked: mapPick(rows[0]),
    sent,
    mailConfigured: config.configured,
    note: sendNote,
    mailto: mailtoHref(recipients.join(","), subject, body),
    subject,
    body,
    recipients,
  };
}

export async function sendPickTestEmail(input: {
  load?: LoadRecord;
  driverId?: string;
  testEmail?: string;
  subject?: string;
  body?: string;
}): Promise<{ sent: boolean; mailConfigured: boolean; note: string; checklist: ReturnType<typeof mailConfig>["checklist"] }> {
  const load = input.load;
  if (!load?.id || !load.originCity || !load.destCity) throw new Error("Load is missing required fields.");
  const testEmail = String(input.testEmail ?? "").trim();
  if (!isEmail(testEmail)) throw new Error("Enter your own email address for the test copy.");
  const drivers = await listRoster();
  const driverId = String(input.driverId ?? "").trim().slice(0, 40);
  const driver = drivers.find((item) => item.id === driverId) ?? null;
  const profile = await readDispatcherProfile();
  const draft = buildPickEmail(load, driver, drivers, profile);
  const subject = `[Test] ${String(input.subject ?? draft.subject).trim().slice(0, 170) || draft.subject}`;
  const body = String(input.body ?? draft.body).trim().slice(0, 8000) || draft.body;
  const config = mailConfig();
  if (!config.configured) {
    return { sent: false, mailConfigured: false, note: config.note, checklist: config.checklist };
  }
  allowSend();
  await sendMail([testEmail], subject, body);
  return {
    sent: true,
    mailConfigured: true,
    note: `Test email sent to ${testEmail}. The load was not marked Picked.`,
    checklist: config.checklist,
  };
}

export async function confirmBroker(loadId: string, note = ""): Promise<PickedLoad> {
  const id = loadId.trim().slice(0, 80);
  if (!id) throw new Error("Load ID is required.");
  const current = await readPickedLoad(id);
  if (!current) throw new Error("Send the broker email before marking the load confirmed.");
  if (current.lifecycle === "confirmed") return current;
  await sql(
    `update picked_loads
     set lifecycle = 'confirmed', confirmed_at = now(), confirm_note = $2
     where load_id = $1`,
    [id, note.trim().slice(0, 400)],
  );
  const updated = await readPickedLoad(id);
  if (!updated) throw new Error("Could not confirm the broker reply.");
  return updated;
}

export function pickMailStatus() {
  return mailConfig();
}
