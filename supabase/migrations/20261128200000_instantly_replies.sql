-- The AI team answers replies to the owner's Instantly campaigns (owner, 2026-11-28: "I don't want to do that. My ai workforce should
-- handle all of that"). Every reply Instantly reports for a state launch's campaign, Pennsylvania's built by hand included, becomes the
-- Sales Executive's `outreach.reply` task (server/outreach/replies.mjs): it reads the thread in Instantly, emails the free county report
-- when the prospect asks for it, drafts an answer from the fact sheet and the sales playbook, checks it like any sales answer, and
-- proposes it as an `outreach.reply` action, which Instantly sends from the same mailbox in the same thread. The action has its own
-- autonomy step, "Cold email replies": once the owner makes it automatic on the AI team page, the answers go out without him. Opt-outs
-- go on the do-not-contact list with no answer; negotiations, contracts, security questions and anything the fact sheet does not answer
-- still come to the owner.
--
-- This migration adds:
-- - the setting Settings → Customer growth → "Answer Instantly replies with the AI team" (outreach.ai_replies, on by default in the
--   catalog);
-- - the action kind, which only the Sales Executive proposes, for one email a prospect sent (its Instantly id, target kind
--   instantly_email), and at most one answer to each such email that is not turned down or failed;
-- - one county report per address and state (private.outreach_report_claims), shared with the facility records of a launch;
-- - what the Hub server reads about a reply: the launch, the state and the segment its campaign belongs to, and the facility;
-- - the "Cold email replies" autonomy step, off until the owner hands it over.
set local lock_timeout = '10s';

insert into private.hub_settings (key, kind) values ('outreach.ai_replies', 'flag') on conflict (key) do nothing;

do $$
declare v_kinds text[]; v_targets text[];
begin
  select coalesce(array_agg(distinct m[1]), array[]::text[]) into v_kinds
  from pg_constraint c cross join lateral regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') m
  where c.conrelid = 'private.agent_actions'::regclass and c.conname = 'agent_actions_kind_check';
  select coalesce(array_agg(distinct m[1]), array[]::text[]) into v_targets
  from pg_constraint c cross join lateral regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') m
  where c.conrelid = 'private.agent_actions'::regclass and c.conname = 'agent_actions_target_kind_check';
  if not v_kinds @> array['communication.reply', 'communication.answer', 'growth.message', 'social.founder_post']
    or not v_targets @> array['communication', 'external_email', 'growth_message', 'creative_asset']
    or exists (select 1 from unnest(v_kinds || v_targets) value where value !~ '^[a-z][a-z0-9_.]{1,60}$') then
    raise exception 'The agent action kinds could not be read' using errcode = '55000';
  end if;
  execute format('alter table private.agent_actions drop constraint agent_actions_kind_check, add constraint agent_actions_kind_check check (kind in (%s))',
    (select string_agg(quote_literal(k), ', ' order by k) from (select distinct unnest(v_kinds || array['outreach.reply']) as k) x));
  execute format('alter table private.agent_actions drop constraint agent_actions_target_kind_check, add constraint agent_actions_target_kind_check check (target_kind in (%s))',
    (select string_agg(quote_literal(k), ', ' order by k) from (select distinct unnest(v_targets || array['instantly_email']) as k) x));
end $$;

-- An answer to a cold email reply is the Sales Executive's, names the prospect's email by its Instantly id and carries that id.
alter table private.agent_actions add constraint agent_actions_outreach_reply_check check (
  kind <> 'outreach.reply' or coalesce(agent_key = 'sales_executive' and target_kind = 'instantly_email'
    and target_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and jsonb_typeof(input) = 'object' and input ->> 'emailId' = target_id, false)) not valid;
alter table private.agent_actions validate constraint agent_actions_outreach_reply_check;

-- One answer to each email a prospect sent, unless the owner turned it down or it could not be sent.
create unique index agent_actions_outreach_reply_once on private.agent_actions (target_id)
  where kind = 'outreach.reply' and status not in ('rejected', 'failed', 'expired');

-- One county report per address and state, whichever campaign or path sent it.
create table private.outreach_report_claims (
  email_hash text not null check (email_hash ~ '^[0-9a-f]{64}$'),
  state text not null check (state ~ '^[A-Z]{2}$'),
  claimed_at timestamptz not null default now(),
  primary key (email_hash, state)
);
alter table private.outreach_report_claims enable row level security;
revoke all on private.outreach_report_claims from public, anon, authenticated, service_role, hub_app_server;

-- What the Hub server knows about a reply to one of a launch's campaigns: the launch, its state, the campaign's segment, whether the
-- address already has its county report, and the facility when the launch found it (Pennsylvania's people were added by hand and have
-- none). Null for a campaign no launch made.
create or replace function private.outreach_reply_context(p_campaign text, p_email text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(p_email));
  v_launch uuid; v_state text; v_segment text;
  t private.state_launch_targets%rowtype;
begin
  perform private.require_hub_app_server();
  if p_campaign is null or p_campaign !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Invalid campaign' using errcode = '22023';
  end if;
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' or char_length(v_email) > 320 then
    raise exception 'Invalid address' using errcode = '22023';
  end if;
  select l.id, l.state, s.key into v_launch, v_state, v_segment
  from private.state_launches l cross join lateral jsonb_each(l.campaigns) s
  where jsonb_typeof(s.value) = 'object' and s.value ->> 'id' = p_campaign
  order by l.created_at desc limit 1;
  if v_launch is null then return null; end if;
  select * into t from private.state_launch_targets x where x.launch_id = v_launch and x.email = v_email
    order by (x.campaign_id = p_campaign) desc nulls last, x.updated_at desc limit 1;
  return jsonb_build_object('launchId', v_launch, 'state', v_state, 'segment', v_segment,
    'reportSent', exists (select 1 from private.outreach_report_claims c where c.email_hash = private.email_hash(v_email) and c.state = v_state)
      or coalesce(t.report_sent_at is not null, false),
    'target', case when t.id is null then null else jsonb_build_object('name', t.name, 'county', t.county, 'countyFips', t.county_fips,
      'personName', t.person_name) end);
end; $$;

-- Claims the one county report an address gets in a state: true the first time only, also when a launch's facility record already
-- had it sent (the webhook's own path before the AI team answered replies).
create or replace function private.outreach_report_claim(p_email text, p_state text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(btrim(p_email)); v_hash text;
begin
  perform private.require_hub_app_server();
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' or char_length(v_email) > 320 or p_state is null or p_state !~ '^[A-Z]{2}$' then
    raise exception 'Invalid claim' using errcode = '22023';
  end if;
  v_hash := private.email_hash(v_email);
  if exists (select 1 from private.state_launch_targets t join private.state_launches l on l.id = t.launch_id
             where t.email = v_email and l.state = p_state and t.report_sent_at is not null) then
    insert into private.outreach_report_claims (email_hash, state) values (v_hash, p_state) on conflict do nothing;
    return false;
  end if;
  insert into private.outreach_report_claims (email_hash, state) values (v_hash, p_state) on conflict do nothing;
  if not found then return false; end if;
  update private.state_launch_targets t set report_sent_at = now(), updated_at = now()
  from private.state_launches l where l.id = t.launch_id and l.state = p_state and t.email = v_email and t.report_sent_at is null;
  return true;
end; $$;

-- Gives a claim back when Intel could not send the report, so the next "yes" tries again.
create or replace function private.outreach_report_release(p_email text, p_state text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(btrim(p_email));
begin
  perform private.require_hub_app_server();
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' or char_length(v_email) > 320 or p_state is null or p_state !~ '^[A-Z]{2}$' then
    raise exception 'Invalid claim' using errcode = '22023';
  end if;
  delete from private.outreach_report_claims where email_hash = private.email_hash(v_email) and state = p_state;
  if not found then return false; end if;
  update private.state_launch_targets t set report_sent_at = null, updated_at = now()
  from private.state_launches l where l.id = t.launch_id and l.state = p_state and t.email = v_email;
  return true;
end; $$;

revoke all on function private.outreach_reply_context(text, text), private.outreach_report_claim(text, text), private.outreach_report_release(text, text)
  from public, anon, authenticated, service_role;
grant execute on function private.outreach_reply_context(text, text), private.outreach_report_claim(text, text), private.outreach_report_release(text, text)
  to hub_app_server;

-- The answers are a step of their own on the AI team page, "Cold email replies". Like every later step it starts off: until the owner
-- chooses Automatic there (or a supervised week), each answer waits for his approval.
insert into private.agent_autonomy_steps (category, label, requires_feature, changes)
values ('cold_email_replies', 'Cold email replies', 'platform.agents.instantly-replies.v1',
  '[{"agent": "sales_executive", "config_key": "auto_approve_kinds", "values": ["outreach.reply"]}]'::jsonb)
on conflict (category) do nothing;
