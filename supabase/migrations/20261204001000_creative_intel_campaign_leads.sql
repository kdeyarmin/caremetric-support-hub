-- Issue #368: Intel's weekly creative report says where its paid and social leads came from by intended market, campaign and creative.
-- private.creative_leads counts only the leads whose utm_content names a creative asset. An Intel link that names no asset (the
-- released LinkedIn video's, a hand-made campaign link) was counted nowhere. This counts those Intel website leads (never test leads)
-- that came from an ad or social platform's link, between two times, by the link's own source, medium, campaign and content, so the
-- report can show them as they arrived: no market, campaign or creative is inferred from the words of the link.
-- Returns { leads, trials, groups: [{ source, medium, campaign, content, leads, trials }] }: the totals, and the 20 largest groups.
create or replace function private.creative_intel_campaign_leads(p_since timestamptz, p_until timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_result jsonb;
begin
  perform private.require_hub_app_server();
  if p_since is null or p_until is null or p_until <= p_since or p_until - p_since > interval '31 days' then
    raise exception 'Invalid window.' using errcode = '22023';
  end if;
  with unnamed as (
    select lower(l.utm_source) as source, lower(l.utm_medium) as medium, l.utm_campaign as campaign, l.utm_content as content, l.kind
    from private.leads l
    where l.source = 'intel' and not l.test and l.created_at >= p_since and l.created_at < p_until
      and l.utm_campaign is not null
      and lower(l.utm_source) in ('linkedin', 'facebook', 'instagram', 'meta', 'fb', 'ig')
      -- A lead whose utm_content names an asset is counted under that asset (private.creative_leads), never twice.
      and not exists (select 1 from private.creative_assets a
        where a.id = case when l.utm_content ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then lower(l.utm_content)::uuid end)
  ), grouped as (
    select source, medium, campaign, content, count(*) as leads, count(*) filter (where kind = 'trial_signup') as trials
    from unnamed group by source, medium, campaign, content
  )
  select jsonb_build_object(
    'leads', (select count(*) from unnamed),
    'trials', (select count(*) filter (where kind = 'trial_signup') from unnamed),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('source', g.source, 'medium', g.medium, 'campaign', g.campaign, 'content', g.content,
        'leads', g.leads, 'trials', g.trials) order by g.leads desc, g.trials desc, g.source, g.campaign, g.content nulls first)
      from (select * from grouped order by leads desc, trials desc, source, campaign, content nulls first limit 20) g), '[]'::jsonb))
  into v_result;
  return v_result;
end;
$$;

revoke all on function private.creative_intel_campaign_leads(timestamptz, timestamptz) from public, anon, authenticated, service_role;
grant execute on function private.creative_intel_campaign_leads(timestamptz, timestamptz) to hub_app_server;
