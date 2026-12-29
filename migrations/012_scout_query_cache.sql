create table if not exists scout_query_cache (
  owner text not null,
  query_key text not null,
  cache_date text not null,
  fetched_at timestamptz not null,
  payload jsonb not null,
  primary key (owner, query_key)
);

create index if not exists scout_query_cache_owner_date_idx
  on scout_query_cache (owner, cache_date);
