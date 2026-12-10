-- Replies by state and kind of organization on the Monday scorecard (AI workforce review, 2026-12-09). The weekly learning memo reads
-- the Hub's own cold email, which has been off since December 6, so what Instantly's state launch campaigns teach had no reader. The
-- scorecard (server/agents/scorecard) joins Instantly's own figures for each campaign (emails sent, people who replied, bounces) to the
-- state and kind of organization each campaign was built for, read here from the launches' campaigns, with what the Hub knows of the
-- same campaign: the people it added, those Instantly reported bounced or opted out, and the people who opened their county report
-- (private.outreach_link_refs and private.county_report_link_views, 20261209040000_intel_campaign_attribution.sql). Read only; no
-- row is written. One campaign a later launch of the same state reused is one row.
set local lock_timeout = '10s';

create function private.state_launch_campaign_map() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'state', c.state, 'segment', c.segment,
      'people', (select count(*)::integer from private.state_launch_targets t where t.campaign_id = c.id and t.status in ('added', 'replied', 'opted_out', 'bounced')),
      'bounced', (select count(*)::integer from private.state_launch_targets t where t.campaign_id = c.id and t.status = 'bounced'),
      'optedOut', (select count(*)::integer from private.state_launch_targets t where t.campaign_id = c.id and t.status = 'opted_out'),
      'reportOpeners', (select count(distinct r.ref)::integer from private.outreach_link_refs r
                         where r.campaign_id = c.id and exists (select 1 from private.county_report_link_views v where v.ref = r.ref)))
      order by c.state, c.segment, c.id), '[]'::jsonb)
    from (select e.value ->> 'id' as id, min(s.state) as state, min(e.key) as segment
            from private.state_launches s
            cross join lateral jsonb_each(case when jsonb_typeof(s.campaigns) = 'object' then s.campaigns else '{}'::jsonb end) e
           where e.value ->> 'id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and e.key ~ '^[a-z_]{1,40}$'
           group by e.value ->> 'id'
           limit 400) c);
end; $$;
revoke all on function private.state_launch_campaign_map() from public, anon, authenticated, service_role, hub_app_server;
grant execute on function private.state_launch_campaign_map() to hub_app_server;
