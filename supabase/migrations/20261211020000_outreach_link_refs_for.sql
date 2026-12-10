-- County report links that credit their opens (owner, 2026-12-10: "fix the report links that can't credit opens").
--
-- A lead's county report link credits its opens only when its token carries the lead's hidden reference (`r`,
-- 20261209040000_intel_campaign_attribution.sql). Links a launch signed before the lead had one carry none. The Hub now signs each lead's
-- link again with its own reference (server/outreach/link-refs.mjs, signLinkRefs), and reads the references with this function:
-- the Instantly lead ids asked for, each with its reference, as one object. Read only: references are minted by outreach_link_ref_ensure.
set local lock_timeout = '10s';

create or replace function private.outreach_link_refs_for(p_lead_ids jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  if jsonb_typeof(p_lead_ids) is distinct from 'array' or jsonb_array_length(p_lead_ids) > 200 then
    raise exception 'Invalid lead list' using errcode = '22023';
  end if;
  return coalesce((select jsonb_object_agg(r.instantly_lead_id, r.ref) from private.outreach_link_refs r
    where r.instantly_lead_id in (select lower(value) from jsonb_array_elements_text(p_lead_ids) as ids(value))), '{}'::jsonb);
end; $$;
revoke all on function private.outreach_link_refs_for(jsonb) from public, anon, authenticated, service_role;
grant execute on function private.outreach_link_refs_for(jsonb) to hub_app_server;
