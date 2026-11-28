begin;
select plan(7);

-- Drafted answers to Instantly replies (20261128210000_instantly_reply_drafts.sql): the Sales Executive drafts, the owner approves.
select ok((hub.get_backend_contract() -> 'features') ? 'platform.agents.instantly-replies.v1', 'Drafted answers to Instantly replies are declared');
select ok(position('''instantly.reply''' in (select pg_get_constraintdef(oid) from pg_constraint
    where conrelid = 'private.agent_actions'::regclass and conname = 'agent_actions_kind_check')) > 0
  and position('''instantly_email''' in (select pg_get_constraintdef(oid) from pg_constraint
    where conrelid = 'private.agent_actions'::regclass and conname = 'agent_actions_target_kind_check')) > 0,
  'An answer to an Instantly reply is an admitted action');
select ok(has_function_privilege('hub_app_server', 'private.instantly_reply_blocked(text)', 'execute')
  and not has_function_privilege('authenticated', 'private.instantly_reply_blocked(text)', 'execute')
  and not has_function_privilege('anon', 'private.instantly_reply_blocked(text)', 'execute'), 'Only the Hub server reads whether an address may be answered');
select throws_ok($$select private.instantly_reply_blocked('jane@valleyhospice.com')$$, '42501', null, 'The read needs the Hub server''s connection');

-- An answer approved on its own, or from another agent, is refused by the table itself.
create temporary table answer_input as select jsonb_build_object('replyTo', '01a22349-5d29-709a-acb2-b4572decf858', 'eaccount', 'kevin@getcaremetricintel.com',
  'lead', 'jane@valleyhospice.com', 'subject', 'Re: hello', 'body', 'Hi Jane, thanks for writing back. Kevin') as input;
select throws_ok($$insert into private.agent_actions (agent_key, kind, target_kind, target_id, preview, input, status)
  select 'sales_executive', 'instantly.reply', 'instantly_email', input ->> 'replyTo',
    'To: ' || (input ->> 'lead') || E'\nSubject: ' || (input ->> 'subject') || E'\n\n' || (input ->> 'body'), input, 'auto_approved' from answer_input$$,
  '23514', null, 'An answer to an Instantly reply is never approved on its own');
select throws_ok($$insert into private.agent_actions (agent_key, kind, target_kind, target_id, preview, input, status)
  select 'marketing_manager', 'instantly.reply', 'instantly_email', input ->> 'replyTo',
    'To: ' || (input ->> 'lead') || E'\nSubject: ' || (input ->> 'subject') || E'\n\n' || (input ->> 'body'), input, 'proposed' from answer_input$$,
  '23514', null, 'Only the Sales Executive proposes an answer to an Instantly reply');

select lives_ok($$insert into private.agent_actions (agent_key, kind, target_kind, target_id, preview, input, status)
  select 'sales_executive', 'instantly.reply', 'instantly_email', input ->> 'replyTo',
    'To: ' || (input ->> 'lead') || E'\nSubject: ' || (input ->> 'subject') || E'\n\n' || (input ->> 'body'), input, 'proposed' from answer_input$$,
  'The Sales Executive''s draft waits for the owner as proposed');

select * from finish();
rollback;
