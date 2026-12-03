-- A completed three-touch sequence is not an overdue draft. Match the planner's primary-touch
-- count and its one-message re-ask allowance; keep genuine address and draft holds visible.
-- This only changes reporting. No outreach, contact permission or next step is changed.
set local lock_timeout = '10s';
do $$
declare
  d text := pg_get_functiondef('private.agent_watchdog_facts()'::regprocedure);
  before text := $old$             and o.next_at < now() - interval '1 day'$old$;
  after text := $new$             and o.next_at < now() - interval '1 day'
             -- Snapshot semantics: an organization-wide stop applies to its cold outreach.
             and not coalesce(private.growth_message_class('marketing_manager', 'marketing', c.source_kind) = 'growth.cold_email'
               and private.growth_outreach_stopped(o.organization_id), false)
             and exists (
               select 1 from private.growth_policies p
               cross join lateral (select coalesce((o.memory ->> 'reengagedAt') ~ '^\d{4}-'
                 and pg_input_is_valid(o.memory ->> 'reengagedAt', 'timestamptz'), false) as reask) r
               where p.product = o.product
                 and greatest(0, (select count(*) from private.growth_messages sent
                   where sent.opportunity_id = o.id and sent.purpose = 'marketing'
                     and sent.attempted_at is not null and sent.primary_message_id is null)
                   - case when r.reask then case when pg_input_is_valid(o.memory ->> 'touchesBefore', 'numeric')
                       then (o.memory ->> 'touchesBefore')::numeric else 0 end else 0 end)
                   < case when r.reask then 1 else p.max_touches end)$new$;
begin
  if position(before in d) = 0 then
    raise exception 'Watchdog overdue cohort changed; review touch-limit integration' using errcode='55000';
  end if;
  execute replace(d, before, after);
end $$;
