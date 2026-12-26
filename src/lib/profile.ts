import { sql } from "@/lib/db";
import { SAMPLE_DISPATCHER_PROFILE, type DispatcherProfile } from "@/lib/pick-email";

const schemaReady = globalThis as unknown as { profileReady?: Promise<void> };

export async function ensureDispatcherProfile(): Promise<void> {
  schemaReady.profileReady ??= (async () => {
    await sql(`create table if not exists dispatcher_profile (
      id integer primary key,
      dispatcher_name text not null default '',
      company_name text not null default '',
      usdot text not null default '',
      mc_number text not null default '',
      updated_at timestamptz not null default now()
    )`);
    await sql(`alter table dispatcher_profile add column if not exists company_address text not null default ''`);
    await sql(`alter table dispatcher_profile add column if not exists company_phone text not null default ''`);
    await sql(`insert into dispatcher_profile (id) values (1) on conflict (id) do nothing`);
    await sql(
      `update dispatcher_profile set
        dispatcher_name = case when dispatcher_name = '' then $1 else dispatcher_name end,
        company_name = case when company_name = '' then $2 else company_name end,
        company_address = case when company_address = '' then $3 else company_address end,
        company_phone = case when company_phone = '' then $4 else company_phone end,
        usdot = case when usdot = '' then $5 else usdot end,
        mc_number = case when mc_number = '' then $6 else mc_number end
       where id = 1`,
      [
        SAMPLE_DISPATCHER_PROFILE.dispatcherName,
        SAMPLE_DISPATCHER_PROFILE.companyName,
        SAMPLE_DISPATCHER_PROFILE.companyAddress,
        SAMPLE_DISPATCHER_PROFILE.companyPhone,
        SAMPLE_DISPATCHER_PROFILE.usdot,
        SAMPLE_DISPATCHER_PROFILE.mcNumber,
      ],
    );
  })().catch((error: unknown) => {
    schemaReady.profileReady = undefined;
    throw error;
  });
  await schemaReady.profileReady;
}

function clean(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

export async function readDispatcherProfile(): Promise<DispatcherProfile> {
  await ensureDispatcherProfile();
  const rows = await sql<{
    dispatcher_name: string;
    company_name: string;
    company_address: string;
    company_phone: string;
    usdot: string;
    mc_number: string;
  }>("select dispatcher_name, company_name, company_address, company_phone, usdot, mc_number from dispatcher_profile where id = 1");
  const row = rows[0];
  return {
    dispatcherName: row?.dispatcher_name || SAMPLE_DISPATCHER_PROFILE.dispatcherName,
    companyName: row?.company_name || SAMPLE_DISPATCHER_PROFILE.companyName,
    companyAddress: row?.company_address || SAMPLE_DISPATCHER_PROFILE.companyAddress,
    companyPhone: row?.company_phone || SAMPLE_DISPATCHER_PROFILE.companyPhone,
    usdot: row?.usdot || SAMPLE_DISPATCHER_PROFILE.usdot,
    mcNumber: row?.mc_number || SAMPLE_DISPATCHER_PROFILE.mcNumber,
  };
}

export async function saveDispatcherProfile(input: Partial<DispatcherProfile>): Promise<DispatcherProfile> {
  const current = await readDispatcherProfile();
  const next = {
    dispatcherName: clean(input.dispatcherName ?? current.dispatcherName, 80) || SAMPLE_DISPATCHER_PROFILE.dispatcherName,
    companyName: clean(input.companyName ?? current.companyName, 80) || SAMPLE_DISPATCHER_PROFILE.companyName,
    companyAddress: clean(input.companyAddress ?? current.companyAddress, 160) || SAMPLE_DISPATCHER_PROFILE.companyAddress,
    companyPhone: clean(input.companyPhone ?? current.companyPhone, 40) || SAMPLE_DISPATCHER_PROFILE.companyPhone,
    usdot: clean(input.usdot ?? current.usdot, 20) || SAMPLE_DISPATCHER_PROFILE.usdot,
    mcNumber: clean(input.mcNumber ?? current.mcNumber, 20) || SAMPLE_DISPATCHER_PROFILE.mcNumber,
  };
  await sql(
    `update dispatcher_profile
     set dispatcher_name = $1, company_name = $2, company_address = $3, company_phone = $4,
         usdot = $5, mc_number = $6, updated_at = now()
     where id = 1`,
    [next.dispatcherName, next.companyName, next.companyAddress, next.companyPhone, next.usdot, next.mcNumber],
  );
  return next;
}
