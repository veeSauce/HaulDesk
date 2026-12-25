create table if not exists eld_connector (
  id integer primary key,
  provider text not null default 'motive',
  fleet_id text not null default '',
  verified boolean not null default false,
  verified_at timestamptz,
  last_note text not null default '',
  vehicle_count integer not null default 0,
  updated_at timestamptz not null default now()
);

insert into eld_connector (id, provider)
values (1, 'motive')
on conflict (id) do nothing;
