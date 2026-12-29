create table if not exists scout_cache_owner (
  owner text primary key,
  origin text not null,
  equipment text not null,
  fetched_at timestamptz not null,
  payload jsonb not null
);
