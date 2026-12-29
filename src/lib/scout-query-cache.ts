import { sql } from "@/lib/db";
import type { ScoutResult } from "@/lib/types";

export async function readScoutQueryCache(owner: string, queryKey: string, cacheDate: string): Promise<ScoutResult | null> {
  if (!owner || !queryKey || !cacheDate) return null;
  await sql("delete from scout_query_cache where owner = $1 and cache_date <> $2", [owner, cacheDate]).catch(() => undefined);
  const rows = await sql<{ payload: ScoutResult; cache_date: string }>(
    "select payload, cache_date from scout_query_cache where owner = $1 and query_key = $2",
    [owner, queryKey],
  );
  const row = rows[0];
  if (!row || row.cache_date !== cacheDate) return null;
  return row.payload ?? null;
}

export async function writeScoutQueryCache(owner: string, queryKey: string, cacheDate: string, result: ScoutResult) {
  if (!owner || !queryKey || !cacheDate) return;
  await sql("delete from scout_query_cache where owner = $1 and cache_date <> $2", [owner, cacheDate]).catch(() => undefined);
  await sql(
    `insert into scout_query_cache (owner, query_key, cache_date, fetched_at, payload)
     values ($1, $2, $3, $4, $5::jsonb)
     on conflict (owner, query_key) do update set
       cache_date = excluded.cache_date,
       fetched_at = excluded.fetched_at,
       payload = excluded.payload`,
    [owner, queryKey, cacheDate, result.fetchedAt, JSON.stringify(result)],
  );
}
