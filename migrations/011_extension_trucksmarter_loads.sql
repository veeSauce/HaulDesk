alter table extension_load_store
  add column if not exists trucksmarter_loads jsonb not null default '[]'::jsonb;
