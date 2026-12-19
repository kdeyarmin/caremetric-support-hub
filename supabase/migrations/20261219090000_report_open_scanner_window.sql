-- Email security scanners' clicks are not report opens (marketing review, 2026-12-19).
--
-- Most of the 46 report opens recorded from December 10 to 18 came 3 seconds to 18 minutes after the email that carried the link, at
-- 8:00 to 8:18 Eastern as each day's sends went out, many again minutes after the next step of the sequence: a mail gateway (Proofpoint,
-- Mimecast and the like) fetching every link on delivery with a real browser's user agent, which Intel's own filter cannot tell from a
-- person. About five of the 34 leads opened their report minutes or hours later, as a person does. The Hub counted all of them as opens,
-- in the campaign attribution, the strategist's open rate and the Marketing Manager's "opened its market report" notices.
--
-- 1. private.outreach_link_ref_leads: the Instantly lead behind each reference, so the open feeds can ask Instantly when the lead's last
--    email went out (server/growth/scanner-opens.mjs) and leave out an open within twenty minutes after it. Read only.
-- 2. private.growth_report_views_record: an open of a Hub email's report within twenty minutes after any of the opportunity's emails that
--    left (not failed, cancelled or bounced) is ignored, as one within two minutes of the first already was.
set local lock_timeout = '10s';

create or replace function private.outreach_link_ref_leads(p_refs jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  if jsonb_typeof(p_refs) is distinct from 'array' or jsonb_array_length(p_refs) > 500 then
    raise exception 'Invalid reference list' using errcode = '22023';
  end if;
  return coalesce((select jsonb_object_agg(r.ref, jsonb_build_object('lead', r.instantly_lead_id, 'email', r.email, 'campaign', r.campaign_id))
    from private.outreach_link_refs r where r.ref in (select value from jsonb_array_elements_text(p_refs) as refs(value))), '{}'::jsonb);
end; $$;
revoke all on function private.outreach_link_ref_leads(jsonb) from public, anon, authenticated, service_role;
grant execute on function private.outreach_link_ref_leads(jsonb) to hub_app_server;

create or replace function private.growth_report_views_record(p_views jsonb, p_next bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb; o private.growth_opportunities%rowtype; v_name text; v_first timestamptz; v_at timestamptz; v_id bigint; v_new boolean;
 v_recorded integer := 0; v_ignored integer := 0; v_first_views jsonb := '[]'::jsonb; begin
 perform private.require_hub_app_server(); perform pg_advisory_xact_lock(hashtextextended('growth.workflow', 0));
 if jsonb_typeof(p_views) is distinct from 'array' or jsonb_array_length(p_views) > 500 or p_next is null or p_next < 0 then
  raise exception 'Invalid page' using errcode = '22023';
 end if;
 for v in select value from jsonb_array_elements(p_views) loop
  begin
   v_id := (v ->> 'id')::bigint; v_at := (v ->> 'viewed_at')::timestamptz;
  exception when others then v_ignored := v_ignored + 1; continue;
  end;
  if coalesce(v ->> 'ref', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or v_at > now() + interval '5 minutes' then
   v_ignored := v_ignored + 1; continue;
  end if;
  select * into o from private.growth_opportunities where id = (v ->> 'ref')::uuid and product = 'caremetric-intel';
  if not found then v_ignored := v_ignored + 1; continue; end if;
  -- The owner's preview and a mail service's delivery-time scan come before, or within two minutes of, the first email.
  select min(attempted_at) into v_first from private.growth_messages where opportunity_id = o.id and purpose = 'marketing' and attempted_at is not null;
  if v_first is null or v_at < v_first + interval '2 minutes' then v_ignored := v_ignored + 1; continue; end if;
  -- A scanner also opens the link of every later email, minutes after it lands (review 2026-12-19: 3 seconds to 18 minutes after the
  -- send): an open within twenty minutes after any of the opportunity's emails is the scanner's, not a person's.
  -- Only an email that left (a failed, cancelled or bounced one reached no gateway, and a person's open beside it still counts).
  if exists (select 1 from private.growth_messages m where m.opportunity_id = o.id and m.purpose = 'marketing' and m.attempted_at is not null
    and m.status in ('sending', 'accepted', 'delivered', 'unknown', 'complaint')
    and v_at >= m.attempted_at and v_at < m.attempted_at + interval '20 minutes') then v_ignored := v_ignored + 1; continue; end if;
  v_new := not exists (select 1 from private.customer_activity_events e where e.organization_id = o.organization_id and e.product = 'caremetric-intel' and e.kind = 'report_viewed');
  insert into private.customer_activity_events(product, organization_id, event_key, kind, occurred_at, facts)
  values ('caremetric-intel', o.organization_id, 'report_view:' || v_id, 'report_viewed', v_at,
    jsonb_strip_nulls(jsonb_build_object('source', 'intel', 'ccn', case when coalesce(v ->> 'ccn', '') ~ '^[0-9A-Z]{6}$' then v ->> 'ccn' end)))
  on conflict (product, event_key) do nothing;
  if not found then v_ignored := v_ignored + 1; continue; end if;
  v_recorded := v_recorded + 1;
  update private.growth_opportunities set intent = greatest(coalesce(intent, 0), 50),
    memory = memory || jsonb_build_object('reportViewedAt', coalesce(memory ->> 'reportViewedAt', v_at::text)), updated_at = now()
   where id = o.id;
  if v_new then
   select name into v_name from private.growth_organizations where id = o.organization_id;
   v_first_views := v_first_views || jsonb_build_array(jsonb_build_object('opportunity', o.id, 'name', v_name, 'viewedAt', v_at));
  end if;
 end loop;
 update private.growth_report_view_sync set after_id = greatest(after_id, p_next), synced_at = now() where id;
 return jsonb_build_object('recorded', v_recorded, 'ignored', v_ignored, 'firstViews', v_first_views);
end; $$;
revoke all on function private.growth_report_views_record(jsonb, bigint) from public, anon, authenticated, service_role;
grant execute on function private.growth_report_views_record(jsonb, bigint) to hub_app_server;
