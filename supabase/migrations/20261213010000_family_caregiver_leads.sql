-- County report requests from families looking for care are not sales leads (owner, 2026-12-13: "Do it"). Intel's free county report
-- form asks "What kind of organization are you with?" (kdeyarmin/intel#964) and sends the answer as the lead's `organizationType` detail.
-- One choice is "Looking for care for a family member" (`family_caregiver`). Such a person asked for the report, not for CareMetric Intel,
-- so:
--
-- 1. The growth pipeline's capture refuses the lead (reason 'not_a_prospect'): no qualified opportunity is made, and the Marketing
--    Manager writes them no sales follow-up.
-- 2. The ad conversions reported to Google, Meta and LinkedIn leave it out, so a family's request does not teach the ads to find more.
--
-- The lead is still recorded and still counted where leads are listed and counted, with its detail. Intel still emails the report.
-- A lead without the detail (an Intel page from before #964, the Hub's own county report route) and every other answer are unchanged.
-- Nothing here sends.
set local lock_timeout = '10s';

-- 1. Capture refuses a family's county report request.
do $$
declare d text := pg_get_functiondef('private.growth_lead_capture(uuid)'::regprocedure);
  anchor constant text := $q$ if l.test or l.status = 'spam' then return jsonb_build_object('captured', false, 'reason', 'not_a_lead'); end if;$q$;
begin
  if position('family_caregiver' in d) > 0 then return; end if;
  if position(anchor in d) = 0 then raise exception 'The lead capture function changed; update this migration' using errcode = '55000'; end if;
  execute replace(d, anchor, anchor || $q$
 -- A family looking for care (Intel's county report form, 2026-12-13) is never a prospect to follow up.
 if l.kind = 'county_report' and l.details ->> 'organizationType' = 'family_caregiver' then
  return jsonb_build_object('captured', false, 'reason', 'not_a_prospect');
 end if;$q$);
end $$;

-- 2. The ad conversions leave it out.
do $$
declare d text := pg_get_functiondef('private.ads_conversion_candidates(text,integer)'::regprocedure);
  anchor constant text := $q$where l.kind in ('county_report', 'trial_signup') and not l.test$q$;
begin
  if position('family_caregiver' in d) > 0 then return; end if;
  if position(anchor in d) = 0 then raise exception 'The ad conversion candidates function changed; update this migration' using errcode = '55000'; end if;
  execute replace(d, anchor, anchor || $q$ and coalesce(l.details ->> 'organizationType', '') <> 'family_caregiver'$q$);
end $$;
