create table if not exists billing_plan (
  id integer primary key,
  plan_id text not null,
  updated_at timestamptz not null default now()
);

insert into billing_plan (id, plan_id)
values (1, 'base')
on conflict (id) do nothing;
