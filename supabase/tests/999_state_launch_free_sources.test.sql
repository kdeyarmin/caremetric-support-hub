begin;
select plan(2);

-- Free sources before Hunter (20261208200000_state_launch_free_sources.sql).
select ok(position('site_published' in pg_get_constraintdef(oid)) > 0, 'A published address is a recorded source')
  from pg_constraint where conname = 'state_launch_targets_email_source_check';
select ok(position('emailSource' in pg_get_functiondef('hub.state_launch_detail(uuid)'::regprocedure)) > 0
  and position('searches' in pg_get_functiondef('hub.state_launch_detail(uuid)'::regprocedure)) > 0,
  'The facility list shows where the address came from and how many Hunter credits it spent');

select * from finish();
rollback;
