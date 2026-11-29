-- Sign-in records are kept only as long as something reads them (sign-in review of November 29, 2026; Phase 1 review, batch 5).
--
-- Nothing deleted SMS challenges or app delegations. The SMS limiter (server/sms-auth.mjs) counts the last 15 minutes of challenges
-- under one advisory lock, and no index started with created_at, so every sign-in scanned the whole table, a little slower as it grew.
-- A delegation keeps its command's body (an Advisors consultation note can be 3,000 characters) long after its 30 seconds.
--
-- - An index on sms_challenges(created_at) serves the limiter's window.
-- - private.signin_cleanup(), run by the Hub server's cleanup loop, deletes challenges a day old once they are spent or expired, and
--   delegations a day past their use or expiry. The longest window anything reads is 15 minutes, and no table refers to either row.
-- - Sessions are kept: requests, reviews, invitations and billing quotes refer to the session that made them.
set local lock_timeout = '10s';

create index if not exists sms_challenge_created on private.sms_challenges(created_at);

create or replace function private.signin_cleanup() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_challenges integer;
  v_delegations integer;
begin
  perform private.require_hub_app_server();
  delete from private.sms_challenges
   where created_at < now() - interval '1 day' and (consumed_at is not null or expires_at < now());
  get diagnostics v_challenges = row_count;
  delete from private.app_delegations
   where expires_at < now() and coalesce(consumed_at, expires_at) < now() - interval '1 day';
  get diagnostics v_delegations = row_count;
  return jsonb_build_object('challenges', v_challenges, 'delegations', v_delegations);
end $$;

revoke all on function private.signin_cleanup() from public, anon, authenticated, service_role;
grant execute on function private.signin_cleanup() to hub_app_server;
