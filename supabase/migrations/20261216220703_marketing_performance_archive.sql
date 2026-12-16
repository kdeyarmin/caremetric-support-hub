-- Owner reporting history from already authorized providers. The Hub serves it read-only.
create table private.marketing_performance_archive (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider = 'Supermetrics'),
  platform text not null check (platform in ('GAWA','GW','BW','AW','AC','LIA','FA','LIP','FB','IGI')),
  account text not null check (length(account) between 1 and 250),
  report_key text not null check (report_key ~ '^[a-z][a-z0-9_]{1,63}$'),
  name text not null check (length(name) between 1 and 160),
  since_date date not null,
  until_date date not null check (until_date >= since_date),
  captured_at timestamptz not null default now(),
  source_cache_at timestamptz,
  columns jsonb not null check (jsonb_typeof(columns) = 'array' and jsonb_array_length(columns) between 1 and 32),
  data_rows jsonb not null check (jsonb_typeof(data_rows) = 'array' and jsonb_array_length(data_rows) <= 1000),
  blank_rows integer not null default 0 check (blank_rows between 0 and 1000),
  detail text check (length(detail) <= 1000),
  unique (provider,platform,account,report_key,since_date,until_date)
);
revoke all on private.marketing_performance_archive from public, anon, authenticated, service_role;
grant select on private.marketing_performance_archive to hub_app_server;
