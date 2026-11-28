-- Drafted answers to Instantly replies (docs/STATE_LAUNCHES.md, "Drafted answers"): when a prospect answers a state launch's cold email in
-- Instantly, the Sales Executive drafts the answer for the owner to approve, and once approved the Hub sends it through Instantly, from the
-- mailbox that received the reply, in its own thread. The owner chose this on 2026-11-28 ("Build AI reply drafts"); his rule for cold
-- email stands: "Replies go to Kevin; he approves any answer", so an answer is never approved on its own.
--
-- 1. The action kind instantly.reply (target kind instantly_email): the Sales Executive's draft, the email it answers, the mailbox and the
--    exact text. The table refuses one that is approved automatically, comes from another agent, or is missing a fact.
-- 2. private.instantly_reply_blocked(email): whether the address, or its business's own domain, is on the do-not-contact or suppression
--    list (owner_sequence_blocked), read before a draft is made and again before it is sent. The Hub server's alone.
--
-- Nothing is sent by this migration. 20261128210100_instantly_reply_drafts_contract.sql declares platform.agents.instantly-replies.v1.
set local lock_timeout = '10s';

do $$
declare
  v_kinds text[];
  v_targets text[];
begin
  select coalesce(array_agg(distinct m[1]), array[]::text[]) into v_kinds
  from pg_constraint c cross join lateral regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') m
  where c.conrelid = 'private.agent_actions'::regclass and c.conname = 'agent_actions_kind_check';
  select coalesce(array_agg(distinct m[1]), array[]::text[]) into v_targets
  from pg_constraint c cross join lateral regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') m
  where c.conrelid = 'private.agent_actions'::regclass and c.conname = 'agent_actions_target_kind_check';
  if not v_kinds @> array['communication.reply', 'communication.answer'] or not v_targets @> array['communication']
    or exists (select 1 from unnest(v_kinds || v_targets) value where value !~ '^[a-z][a-z0-9_.]{1,60}$') then
    raise exception 'The agent action kinds could not be read' using errcode = '55000';
  end if;
  if not v_kinds @> array['instantly.reply'] then
    execute format('alter table private.agent_actions drop constraint agent_actions_kind_check, add constraint agent_actions_kind_check check (kind in (%s))',
      (select string_agg(quote_literal(k), ', ' order by k) from (select distinct unnest(v_kinds || array['instantly.reply']) as k) x));
  end if;
  if not v_targets @> array['instantly_email'] then
    execute format('alter table private.agent_actions drop constraint agent_actions_target_kind_check, add constraint agent_actions_target_kind_check check (target_kind in (%s))',
      (select string_agg(quote_literal(k), ', ' order by k) from (select distinct unnest(v_targets || array['instantly_email']) as k) x));
  end if;
end $$;

-- What an answer to an Instantly reply is: the Sales Executive's, never approved on its own, answering one email (its Instantly id, the
-- target, as an external email's target is its request) from a mailbox, to the lead the preview names, with a subject and a body the
-- owner reads in full.
alter table private.agent_actions drop constraint if exists agent_actions_instantly_reply_check;
alter table private.agent_actions add constraint agent_actions_instantly_reply_check check (
  kind <> 'instantly.reply' or coalesce(
    status <> 'auto_approved'
    and agent_key = 'sales_executive'
    and target_kind = 'instantly_email'
    and input ->> 'replyTo' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and input ->> 'eaccount' ~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$'
    and input ->> 'lead' ~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$'
    and target_id = input ->> 'replyTo'
    and char_length(input ->> 'subject') between 1 and 300
    and char_length(input ->> 'body') between 20 and 3000
    and preview = 'To: ' || (input ->> 'lead') || E'\nSubject: ' || (input ->> 'subject') || E'\n\n' || (input ->> 'body'),
    false));

-- Whether an address may be answered: null, or why not (do_not_contact, suppressed). A free mail domain is never read as a business's.
create or replace function private.instantly_reply_blocked(p_email text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v_email text := lower(btrim(p_email)); v_domain text;
begin
  perform private.require_hub_app_server();
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' or char_length(v_email) > 320 then raise exception 'Invalid address' using errcode = '22023'; end if;
  v_domain := split_part(v_email, '@', 2);
  return private.owner_sequence_blocked(v_email, case when private.growth_free_mail(v_domain) then null else v_domain end, null);
end; $$;
revoke all on function private.instantly_reply_blocked(text) from public, anon, authenticated, service_role;
grant execute on function private.instantly_reply_blocked(text) to hub_app_server;
