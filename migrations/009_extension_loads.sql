create table if not exists extension_load_store (
  owner text primary key,
  active boolean not null default false,
  dat_loads jsonb not null default '[]'::jsonb,
  truckertools_loads jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
