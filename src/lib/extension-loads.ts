import { sql } from "@/lib/db";
import { sanitizeExtensionLoad, type ExtensionLoad, type ExtensionSource } from "@/lib/extension-normalize";

export type { ExtensionLoad, ExtensionSource };
export { sanitizeExtensionLoad };

type BoardBucket = {
  loads: ExtensionLoad[];
  updatedAt: string;
};

type ExtensionStore = {
  active: boolean;
  dat: BoardBucket;
  truckertools: BoardBucket;
  trucksmarter: BoardBucket;
};

type StoreRow = {
  active: boolean;
  dat_loads: unknown;
  truckertools_loads: unknown;
  trucksmarter_loads: unknown;
  updated_at: string | Date;
};

function emptyBucket(): BoardBucket {
  return { loads: [], updatedAt: "" };
}

function emptyStore(): ExtensionStore {
  return { active: false, dat: emptyBucket(), truckertools: emptyBucket(), trucksmarter: emptyBucket() };
}

function asLoads(value: unknown): ExtensionLoad[] {
  const parsed = typeof value === "string" ? JSON.parse(value) as unknown : value;
  if (!Array.isArray(parsed)) return [];
  return parsed.map(sanitizeExtensionLoad).filter((load): load is ExtensionLoad => Boolean(load));
}

function stampOf(value: string | Date | undefined) {
  if (!value) return "";
  return value instanceof Date ? value.toISOString() : String(value);
}

async function readStore(owner: string): Promise<ExtensionStore> {
  const rows = await sql<StoreRow>(
    "select active, dat_loads, truckertools_loads, trucksmarter_loads, updated_at from extension_load_store where owner = $1",
    [owner],
  );
  const row = rows[0];
  if (!row) return emptyStore();
  const updatedAt = stampOf(row.updated_at);
  return {
    active: Boolean(row.active),
    dat: { loads: asLoads(row.dat_loads), updatedAt },
    truckertools: { loads: asLoads(row.truckertools_loads), updatedAt },
    trucksmarter: { loads: asLoads(row.trucksmarter_loads), updatedAt },
  };
}

async function writeStore(owner: string, next: ExtensionStore) {
  await sql(
    `insert into extension_load_store (owner, active, dat_loads, truckertools_loads, trucksmarter_loads, updated_at)
     values ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, now())
     on conflict (owner) do update set
       active = excluded.active,
       dat_loads = excluded.dat_loads,
       truckertools_loads = excluded.truckertools_loads,
       trucksmarter_loads = excluded.trucksmarter_loads,
       updated_at = now()`,
    [owner, next.active, JSON.stringify(next.dat.loads), JSON.stringify(next.truckertools.loads), JSON.stringify(next.trucksmarter.loads)],
  );
}

export async function setExtensionActive(owner: string, active: boolean) {
  if (!active) {
    await writeStore(owner, emptyStore());
    return;
  }
  const current = await readStore(owner);
  current.active = true;
  await writeStore(owner, current);
}

export async function clearExtensionLoadBuckets(owner: string) {
  const current = await readStore(owner);
  const now = new Date().toISOString();
  await writeStore(owner, {
    active: current.active,
    dat: { loads: [], updatedAt: now },
    truckertools: { loads: [], updatedAt: now },
    trucksmarter: { loads: [], updatedAt: now },
  });
}

export async function replaceExtensionLoads(owner: string, loads: ExtensionLoad[], sources?: ExtensionSource[]) {
  const current = await readStore(owner);
  const now = new Date().toISOString();
  const replaceDat = !sources || sources.includes("DAT One");
  const replaceTt = !sources || sources.includes("Trucker Tools");
  const replaceTs = !sources || sources.includes("TruckSmarter");
  const next: ExtensionStore = {
    active: true,
    dat: replaceDat ? { loads: loads.filter((load) => load.source === "DAT One").slice(0, 150), updatedAt: now } : current.dat,
    truckertools: replaceTt ? { loads: loads.filter((load) => load.source === "Trucker Tools").slice(0, 80), updatedAt: now } : current.truckertools,
    trucksmarter: replaceTs ? { loads: loads.filter((load) => load.source === "TruckSmarter").slice(0, 80), updatedAt: now } : current.trucksmarter,
  };
  await writeStore(owner, next);
  return next;
}

export async function extensionLoadsPublic(owner: string) {
  const current = await readStore(owner);
  return {
    active: current.active,
    datCount: current.dat.loads.length,
    truckerToolsCount: current.truckertools.loads.length,
    truckSmarterCount: current.trucksmarter.loads.length,
    datUpdatedAt: current.dat.updatedAt,
    truckerToolsUpdatedAt: current.truckertools.updatedAt,
    truckSmarterUpdatedAt: current.trucksmarter.updatedAt,
    loads: current.active ? [...current.dat.loads, ...current.truckertools.loads, ...current.trucksmarter.loads] : [],
  };
}

export async function extensionDatLoads(owner: string): Promise<ExtensionLoad[]> {
  const current = await readStore(owner);
  return current.active ? current.dat.loads.map((load) => ({ ...load })) : [];
}

export async function extensionTruckerToolsLoads(owner: string): Promise<ExtensionLoad[]> {
  const current = await readStore(owner);
  return current.active ? current.truckertools.loads.map((load) => ({ ...load })) : [];
}

export async function extensionTruckSmarterLoads(owner: string): Promise<ExtensionLoad[]> {
  const current = await readStore(owner);
  return current.active ? current.trucksmarter.loads.map((load) => ({ ...load })) : [];
}

export async function extensionStoreStamp(owner: string) {
  const current = await readStore(owner);
  return `${current.active ? 1 : 0}|${current.dat.loads.length}|${current.dat.updatedAt}|${current.truckertools.loads.length}|${current.truckertools.updatedAt}|${current.trucksmarter.loads.length}|${current.trucksmarter.updatedAt}`;
}
