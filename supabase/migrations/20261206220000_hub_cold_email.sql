-- Settings → Customer growth → "Hub cold email to prospects" (owner decision, December 6, 2026: Instantly sends all cold email, state by
-- state, and the Hub sends none of its own).
--
-- Why. From December 3 the Hub's Marketing Manager was writing and sending its own cold email again beside the Pennsylvania Instantly
-- campaigns: on December 6, 66 approved emails waited for Monday 8 a.m., 11 of them to people already in an Instantly campaign and 34 to
-- info@-type inboxes. Turning off "Send growth email" stops them, but it also stops the follow-up to a website lead.
--
-- What. One switch, off by default (server/hub-settings.mjs): while it is off the Marketing Manager writes no outreach email to a
-- business that never wrote to us, withdraws one already approved before it goes, and pays for nothing only cold email would use
-- (prospect assessments, discovery, research, account briefs, the Monday writing evaluation). A website lead's follow-up, a quiet
-- follow-up to a prospect who replied and every customer email go on as before. The server reads the switch live.
--
-- A website lead can come from a business the Hub already knew as a prospect: private.growth_lead_capture then reuses its contact
-- (whose source_kind stays 'enriched' or 'imported') and records the request in the opportunity's memory.lead. So the send check asks
-- private.growth_message_for_lead whether the email's opportunity carries a lead, rather than going by the contact's source alone.
set local lock_timeout = '10s';

insert into private.hub_settings (key, kind) values ('growth.hub_cold_email', 'flag') on conflict (key) do nothing;

-- True when the growth email's opportunity carries a website lead (memory.lead). Only the Hub server asks; a flag, nothing else.
create or replace function private.growth_message_for_lead(p_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  return coalesce((select o.memory ? 'lead' from private.growth_messages m join private.growth_opportunities o on o.id = m.opportunity_id
                    where m.id = p_id), false);
end; $$;
revoke all on function private.growth_message_for_lead(uuid) from public, anon, authenticated, service_role;
grant execute on function private.growth_message_for_lead(uuid) to hub_app_server;
