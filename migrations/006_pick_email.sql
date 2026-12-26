alter table drivers add column if not exists email text not null default '';

update drivers set email = 'maya.chen@fleet.example' where id = 'drv-maya' and email = '';
update drivers set email = 'luis.ortega@fleet.example' where id = 'drv-luis' and email = '';
update drivers set email = 'priya.shah@fleet.example' where id = 'drv-priya' and email = '';
update drivers set email = 'owen.brooks@fleet.example' where id = 'drv-owen' and email = '';
update drivers set email = 'nina.alvarez@fleet.example' where id = 'drv-nina' and email = '';
update drivers set email = 'caleb.wright@fleet.example' where id = 'drv-caleb' and email = '';

create table if not exists picked_loads (
  load_id text primary key,
  picked_at timestamptz not null default now(),
  driver_id text not null default '',
  recipients text not null default '',
  subject text not null default '',
  body text not null default '',
  send_status text not null default 'logged',
  send_note text not null default '',
  load_json jsonb
);

create table if not exists pick_email_log (
  id bigserial primary key,
  load_id text not null,
  created_at timestamptz not null default now(),
  driver_id text not null default '',
  recipients text not null default '',
  subject text not null default '',
  body text not null default '',
  status text not null,
  detail text not null default ''
);

create index if not exists pick_email_log_load_idx on pick_email_log (load_id, created_at desc);
