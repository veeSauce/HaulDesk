create table if not exists dispatcher_profile (
  id integer primary key,
  dispatcher_name text not null default '',
  company_name text not null default '',
  usdot text not null default '',
  mc_number text not null default '',
  updated_at timestamptz not null default now()
);

insert into dispatcher_profile (id) values (1) on conflict (id) do nothing;
