alter table dispatcher_profile add column if not exists company_address text not null default '';
alter table dispatcher_profile add column if not exists company_phone text not null default '';

update dispatcher_profile set
  dispatcher_name = case when dispatcher_name = '' then 'Sample Dispatcher' else dispatcher_name end,
  company_name = case when company_name = '' then 'Sample Haul Co' else company_name end,
  company_address = case when company_address = '' then '100 Sample Street, Chicago, IL 60601' else company_address end,
  company_phone = case when company_phone = '' then '555-0100' else company_phone end,
  usdot = case when usdot = '' then '0000000' else usdot end,
  mc_number = case when mc_number = '' then '000000' else mc_number end
where id = 1;

alter table picked_loads add column if not exists lifecycle text not null default 'sent';
alter table picked_loads add column if not exists confirmed_at timestamptz;
alter table picked_loads add column if not exists confirm_note text not null default '';
