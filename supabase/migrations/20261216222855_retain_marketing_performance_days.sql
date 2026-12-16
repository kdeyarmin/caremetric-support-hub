-- Keep the final aggregate performance collection for each covered Eastern day.
-- Operational health receipts continue to use their existing retention period.
create table private.marketing_performance_days (
  through_date date primary key,
  slot bigint not null,
  attempt integer not null check (attempt >= 1),
  completed_at timestamptz not null,
  performance jsonb not null check (
    jsonb_typeof(performance) = 'object' and performance ?& array['since','until','reports']
    and jsonb_typeof(performance->'reports') = 'array' and (performance->>'until')::date = through_date
  ),
  unique (slot,attempt)
);
revoke all on private.marketing_performance_days from public, anon, authenticated, service_role, hub_app_server;
grant select on private.marketing_performance_days to hub_app_server;

create function private.retain_marketing_performance_day() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.marketing_performance_days as saved (through_date,slot,attempt,completed_at,performance)
  values ((new.report#>>'{performance,until}')::date,new.slot,new.attempt,new.completed_at,new.report->'performance')
  on conflict (through_date) do update set slot=excluded.slot,attempt=excluded.attempt,
    completed_at=excluded.completed_at,performance=excluded.performance
  where (excluded.slot,excluded.attempt) > (saved.slot,saved.attempt);
  return null;
end;
$$;
revoke all on function private.retain_marketing_performance_day() from public, anon, authenticated, service_role, hub_app_server;

create trigger retain_marketing_performance_day after insert on private.marketing_reporting_runs
for each row when (jsonb_typeof(new.report#>'{performance,reports}') = 'array'
  and new.report#>>'{performance,until}' = new.report->>'until')
execute function private.retain_marketing_performance_day();

insert into private.marketing_performance_days (through_date,slot,attempt,completed_at,performance)
select distinct on ((report#>>'{performance,until}')::date)
  (report#>>'{performance,until}')::date,slot,attempt,completed_at,report->'performance'
from private.marketing_reporting_runs
where jsonb_typeof(report#>'{performance,reports}') = 'array' and report#>>'{performance,until}' = report->>'until'
order by (report#>>'{performance,until}')::date, slot desc,attempt desc
on conflict (through_date) do nothing;
