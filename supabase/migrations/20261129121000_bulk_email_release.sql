-- Bulk email puts back what it claimed and didn't try when the email service refuses everything (Phase 1 review, batch 3).
--
-- Why. A revoked key, an unverified sender or an Amazon SES AccessDenied makes the email service refuse every message, and each
-- refusal was recorded as final: the delivery loop kept claiming 25 at a time, so a 25,000-recipient campaign was marked failed within
-- minutes, and nobody was told.
--
-- What. private.release_email_recipients puts the claimed messages it is given back in the queue (sending to queued), for the Hub
-- server alone. A message of a campaign no longer sending (cancelled meanwhile) is settled as cancelled, its address cleared. The server stops a delivery after ten refusals in a row with nothing sent, releases the messages it had claimed but
-- not tried, tries one message at a time after a pause until the service answers again, and alerts the owner (server/bulk-email.mjs).
-- 20261129121100_bulk_email_release_contract.sql declares support.bulk-email-release.v1.
set local lock_timeout = '10s';

create or replace function private.release_email_recipients(p_ids uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare released integer;
begin
  if session_user <> 'hub_app_server' then raise exception 'Application server required.' using errcode = '42501'; end if;
  if p_ids is null or cardinality(p_ids) > 100 then raise exception 'Invalid batch.' using errcode = '22023'; end if;
  update private.email_recipients r set status = 'queued', claimed_at = null
    where r.id = any(p_ids) and r.status = 'sending'
      and exists (select 1 from private.email_campaigns c where c.id = r.campaign_id and c.status = 'sending');
  get diagnostics released = row_count;
  -- A campaign cancelled while its batch was out cancels only what was queued (hub.cancel_email_campaign), so a message handed back from it
  -- would wait for ever with its address and unsubscribe token kept (SQL review of November 29, 2026). It is settled as cancelled instead.
  update private.email_recipients r set status = 'cancelled', email = null, unsubscribe_token = null, finished_at = clock_timestamp()
    where r.id = any(p_ids) and r.status = 'sending'
      and not exists (select 1 from private.email_campaigns c where c.id = r.campaign_id and c.status = 'sending');
  return released;
end; $$;

revoke all on function private.release_email_recipients(uuid[]) from public, anon, authenticated, service_role;
grant execute on function private.release_email_recipients(uuid[]) to hub_app_server;
