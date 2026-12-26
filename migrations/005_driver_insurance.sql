alter table drivers add column if not exists insurance_status text not null default 'pending';
alter table drivers add column if not exists insurance_company text not null default '';
alter table drivers add column if not exists insurance_agent_name text not null default '';
alter table drivers add column if not exists insurance_agent_phone text not null default '';
alter table drivers add column if not exists insurance_agent_email text not null default '';
alter table drivers add column if not exists insurance_policy_number text not null default '';
alter table drivers add column if not exists insurance_expires date;

update drivers set
  insurance_status = 'active',
  insurance_company = 'Great Plains Mutual',
  insurance_agent_name = 'Renee Holt',
  insurance_agent_phone = '555-2201',
  insurance_agent_email = 'renee.holt@gpm.example',
  insurance_policy_number = 'GPM-1842',
  insurance_expires = '2027-06-30'
where id = 'drv-maya' and insurance_policy_number = '';

update drivers set
  insurance_status = 'active',
  insurance_company = 'Southern Haul Assurance',
  insurance_agent_name = 'Marcus Bell',
  insurance_agent_phone = '555-2202',
  insurance_agent_email = 'marcus.bell@sha.example',
  insurance_policy_number = 'SHA-2207',
  insurance_expires = '2027-03-18'
where id = 'drv-luis' and insurance_policy_number = '';

update drivers set
  insurance_status = 'expiring_soon',
  insurance_company = 'Lone Star Freight Cover',
  insurance_agent_name = 'Elena Ruiz',
  insurance_agent_phone = '555-2203',
  insurance_agent_email = 'elena.ruiz@lsfc.example',
  insurance_policy_number = 'LSFC-0914',
  insurance_expires = '2027-01-15'
where id = 'drv-priya' and insurance_policy_number = '';

update drivers set
  insurance_status = 'active',
  insurance_company = 'Front Range Casualty',
  insurance_agent_name = 'Owen Pike',
  insurance_agent_phone = '555-2204',
  insurance_agent_email = 'owen.pike@frc.example',
  insurance_policy_number = 'FRC-3371',
  insurance_expires = '2027-09-01'
where id = 'drv-owen' and insurance_policy_number = '';

update drivers set
  insurance_status = 'pending',
  insurance_company = '',
  insurance_agent_name = '',
  insurance_agent_phone = '',
  insurance_agent_email = '',
  insurance_policy_number = '',
  insurance_expires = null
where id = 'drv-nina' and insurance_policy_number = '';

update drivers set
  insurance_status = 'expired',
  insurance_company = 'Harborline Indemnity',
  insurance_agent_name = 'Dana Cho',
  insurance_agent_phone = '555-2206',
  insurance_agent_email = 'dana.cho@harborline.example',
  insurance_policy_number = 'HLI-4088',
  insurance_expires = '2026-11-30'
where id = 'drv-caleb' and insurance_policy_number = '';
