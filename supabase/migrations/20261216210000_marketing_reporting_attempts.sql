-- Keep the original scheduled receipt alongside a same-interval collection by a corrected reader.
alter table private.marketing_reporting_runs
  add column attempt integer not null default 1 check (attempt >= 1),
  drop constraint marketing_reporting_runs_pkey,
  add primary key (slot, attempt);
