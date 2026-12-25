create table if not exists drivers (
  id text primary key,
  name text not null,
  truck_number text not null,
  equipment text not null,
  home_base text not null,
  phone text not null,
  cdl_expires date not null,
  medical_expires date not null,
  hos_drive_remaining_min integer not null,
  hos_duty_remaining_min integer not null,
  corridor_id text not null,
  duty_status text not null default 'available'
);

create table if not exists assignments (
  id text primary key,
  load_id text not null,
  driver_id text not null references drivers(id),
  load_json jsonb not null,
  milestone text not null default 'assigned',
  assigned_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expected_dropoff timestamptz,
  active boolean not null default true
);

create index if not exists assignments_driver_active_idx on assignments (driver_id, active);

create table if not exists scout_cache (
  id integer primary key,
  origin text not null,
  equipment text not null,
  fetched_at timestamptz not null,
  payload jsonb not null
);

create table if not exists agent_events (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  kind text not null,
  severity text not null default 'info',
  message text not null,
  meta jsonb
);

create table if not exists carrier_cache (
  query_key text primary key,
  fetched_at timestamptz not null,
  payload jsonb not null
);

insert into drivers (id, name, truck_number, equipment, home_base, phone, cdl_expires, medical_expires, hos_drive_remaining_min, hos_duty_remaining_min, corridor_id, duty_status)
values
  ('drv-maya', 'Maya Chen', 'T-1842', 'Dry Van', 'Chicago, IL', '555-0142', '2027-08-14', '2027-04-02', 412, 538, 'chi-stl', 'driving'),
  ('drv-luis', 'Luis Ortega', 'T-2207', 'Reefer', 'Atlanta, GA', '555-0198', '2027-01-06', '2027-06-19', 186, 244, 'atl-mia', 'driving'),
  ('drv-priya', 'Priya Shah', 'T-0914', 'Dry Van', 'Dallas, TX', '555-0117', '2028-02-11', '2026-12-18', 505, 610, 'dal-phx', 'driving'),
  ('drv-owen', 'Owen Brooks', 'T-3371', 'Flatbed', 'Denver, CO', '555-0160', '2027-11-30', '2027-09-08', 94, 121, 'den-mci', 'driving'),
  ('drv-nina', 'Nina Alvarez', 'T-1508', 'Dry Van', 'Joliet, IL', '555-0133', '2027-05-22', '2027-03-15', 640, 700, 'idle-chi', 'available'),
  ('drv-caleb', 'Caleb Wright', 'T-4088', 'Reefer', 'Newark, NJ', '555-0184', '2027-09-03', '2027-07-27', 598, 655, 'ewr-cle', 'driving')
on conflict (id) do nothing;
