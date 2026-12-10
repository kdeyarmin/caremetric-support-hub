-- How each website lead found us, on the owner's dashboard (owner, 2026-12-10: "I want to see all that detail on the people
-- requested info on my dashboard in the support hub").
--
-- A lead already keeps where it came from (utm_ fields, the site that sent it, the page it landed on, when it first arrived) and the ad
-- platforms' click ids (20261113230000_ads_buildout.sql). What only Google Ads knows is the ad group and keyword behind a Google click,
-- and what that keyword cost that day. Google keeps each click (click_view) for 90 days, looked up by its gclid.
--
-- 1. private.leads.ad_click: what Google Ads reported for the lead's gclid: { found: true, day, campaign, adGroup, keyword,
--    matchType, device, keywordClicks, keywordCostCents, readAt } or { found: false, day, readAt } while Google has no record of it.
--    Writing it never touches updated_at, so a status change the owner is making on the Leads screen is not refused as stale.
-- 2. private.lead_ad_clicks_due(limit): real leads with a gclid from the last 85 days that have no answer yet, and those Google had
--    no record of, again an hour later while the click is under three days old (Google's click data lags the click).
-- 3. private.lead_ad_click_save(lead, click): stores one answer. Only the Hub server calls 2 and 3 (the paid ads agent's
--    ads.conversions run, every 15 minutes).
-- 4. private.lead_json(id): the lead as the Leads screen and the dashboard read it, now with `clickIds` (which ad platforms' click
--    ids it carries, never the ids themselves) and `adClick`.
--
-- Nothing is sent and no lead is changed by this migration. Before it, the server's store answers 42883 and the screens show what the
-- lead itself recorded.
set local lock_timeout = '10s';

alter table private.leads add column if not exists ad_click jsonb;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'private.leads'::regclass and conname = 'leads_ad_click_check') then
    alter table private.leads add constraint leads_ad_click_check
      check (ad_click is null or (jsonb_typeof(ad_click) = 'object' and pg_column_size(ad_click) <= 2000));
  end if;
end $$;

create or replace function private.lead_json(p_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', l.id, 'source', l.source, 'kind', l.kind, 'externalId', l.external_id, 'test', l.test,
    'occurredAt', l.occurred_at, 'receivedAt', l.received_at,
    'contact', jsonb_build_object('name', l.contact_name, 'email', l.contact_email, 'phone', l.contact_phone,
      'organization', l.organization, 'role', l.role),
    'details', l.details,
    'attribution', jsonb_build_object('utmSource', l.utm_source, 'utmMedium', l.utm_medium, 'utmCampaign', l.utm_campaign,
      'utmTerm', l.utm_term, 'utmContent', l.utm_content, 'referrerHost', l.referrer_host, 'landingPath', l.landing_path,
      'firstSeenAt', l.first_seen_at),
    'clickIds', (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from jsonb_object_keys(coalesce(l.click_ids, '{}'::jsonb)) k
      where k in ('gclid', 'fbclid', 'liFatId')),
    'adClick', l.ad_click,
    'productId', l.product_id,
    'conversation', (select jsonb_build_object('id', c.id, 'reference', 'CM-' || c.reference, 'status', c.status)
      from private.communications c where c.id = l.communication_id),
    'status', l.status, 'createdAt', l.created_at, 'updatedAt', l.updated_at)
  from private.leads l where l.id = p_id;
$$;

create or replace function private.lead_ad_clicks_due(p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  if p_limit is null or p_limit < 1 or p_limit > 50 then raise exception 'Invalid request' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'gclid', x.gclid, 'clickedAt', x.clicked_at) order by x.clicked_at desc)
    from (select l.id, l.click_ids ->> 'gclid' as gclid, coalesce(l.first_seen_at, l.occurred_at) as clicked_at
            from private.leads l
           where not l.test and (l.click_ids ->> 'gclid') ~ '^[A-Za-z0-9_-]{10,200}$'
             and coalesce(l.first_seen_at, l.occurred_at) > now() - interval '85 days'
             and (l.ad_click is null
               or (l.ad_click ->> 'found' = 'false' and (l.ad_click ->> 'readAt')::timestamptz < now() - interval '1 hour'
                   and coalesce(l.first_seen_at, l.occurred_at) > now() - interval '3 days'))
           order by coalesce(l.first_seen_at, l.occurred_at) desc limit p_limit) x), '[]'::jsonb);
end; $$;

create or replace function private.lead_ad_click_save(p_lead uuid, p_click jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_text constant text[] := array['campaign', 'adGroup', 'keyword', 'matchType', 'device'];
  v_key text;
begin
  perform private.require_hub_app_server();
  if p_lead is null or jsonb_typeof(p_click) is distinct from 'object' or jsonb_typeof(p_click -> 'found') is distinct from 'boolean'
    or (p_click ->> 'day') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or exists (select 1 from jsonb_object_keys(p_click) k
                where k not in ('found', 'day', 'campaign', 'adGroup', 'keyword', 'matchType', 'device', 'keywordClicks', 'keywordCostCents')) then
    raise exception 'Invalid ad click' using errcode = '22023';
  end if;
  foreach v_key in array v_text loop
    if p_click ? v_key and jsonb_typeof(p_click -> v_key) <> 'null'
      and (jsonb_typeof(p_click -> v_key) <> 'string' or char_length(p_click ->> v_key) > 200) then
      raise exception 'Invalid ad click' using errcode = '22023';
    end if;
  end loop;
  foreach v_key in array array['keywordClicks', 'keywordCostCents'] loop
    if p_click ? v_key and jsonb_typeof(p_click -> v_key) <> 'null'
      and (jsonb_typeof(p_click -> v_key) <> 'number' or (p_click ->> v_key) !~ '^[0-9]{1,9}$') then
      raise exception 'Invalid ad click' using errcode = '22023';
    end if;
  end loop;
  update private.leads set ad_click = p_click || jsonb_build_object('readAt', now())
   where id = p_lead and not test and (click_ids ->> 'gclid') is not null;
  return found;
end; $$;

revoke all on function private.lead_ad_clicks_due(integer), private.lead_ad_click_save(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function private.lead_ad_clicks_due(integer), private.lead_ad_click_save(uuid, jsonb) to hub_app_server;
