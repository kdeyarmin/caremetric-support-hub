begin;
select plan(3);

-- An automatic Sales Executive answer to someone who opted out waits for the owner (20261129133000_sales_answer_optouts.sql; Phase 1
-- review, batch 5). The call itself needs the Hub server's session, which Supabase's test admin cannot take (as in
-- 136_instantly_replies), so this holds the guard in place; the review record names the scratch run that exercised it.
select ok(position($q$'code', 'opted_out'$q$ in pg_get_functiondef('private.agent_answer_begin(uuid,integer,text[])'::regprocedure)) > 0
    and position('email_suppressions' in pg_get_functiondef('private.agent_answer_begin(uuid,integer,text[])'::regprocedure)) > 0
    and position($q$gc.eligibility = 'opted_out'$q$ in pg_get_functiondef('private.agent_answer_begin(uuid,integer,text[])'::regprocedure)) > 0
    and position($q$n.kind = 'email_hash'$q$ in pg_get_functiondef('private.agent_answer_begin(uuid,integer,text[])'::regprocedure)) > 0,
  'An automatic Sales Executive answer reads the suppressions, the opted-out contacts and do-not-contact');
select ok(position($q$v_action.agent_key = 'sales_executive'$q$ in pg_get_functiondef('private.agent_answer_begin(uuid,integer,text[])'::regprocedure)) > 0
    and position($q$v_action.decided_by is null and v_action.agent_key = 'sales_executive'$q$ in pg_get_functiondef('private.agent_answer_begin(uuid,integer,text[])'::regprocedure)) > 0,
  'Only the Sales Executive''s automatic answers are held: a support answer and the owner''s own approval are not');
select ok(position('owner_sequence_contact' in pg_get_functiondef('private.agent_answer_begin(uuid,integer,text[])'::regprocedure))
    < position($q$'code', 'opted_out'$q$ in pg_get_functiondef('private.agent_answer_begin(uuid,integer,text[])'::regprocedure))
    and position($q$'code', 'opted_out'$q$ in pg_get_functiondef('private.agent_answer_begin(uuid,integer,text[])'::regprocedure))
    < position('insert into private.communication_messages' in pg_get_functiondef('private.agent_answer_begin(uuid,integer,text[])'::regprocedure)),
  'The check runs before the answer is recorded');

select * from finish();
rollback;
