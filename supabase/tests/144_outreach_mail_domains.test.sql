begin;
select plan(4);

-- A domain on do-not-contact stops the agency's mail domain and its website alike (20261129131000_outreach_mail_domains.sql; Phase 1
-- review, batch 4). An Instantly opt-out writes the mail domain; an owner sequence and a growth organization carry the website.
insert into private.outreach_do_not_contact (kind, value, reason, source) values ('domain', 'acmehealth-u144.example.org', 'opted_out', 'test');

select is(private.owner_sequence_blocked('jane@acmehealth-u144.example.org', 'acmehha-u144.example.com', null), 'do_not_contact',
  'An owner sequence email is stopped by its address''s mail domain, whatever the agency''s website');
select is(private.owner_sequence_blocked('jane@clear-u144.example.org', 'acmehealth-u144.example.org', null), 'do_not_contact',
  'and by the website, as before');
select is(private.owner_sequence_blocked('jane@clear-u144.example.org', 'clear-u144.example.com', null), null,
  'An address on neither is not stopped');
select ok(position('growth_free_mail' in pg_get_functiondef('private.growth_outreach_stopped(uuid)'::regprocedure)) > 0
    and position($q$n.kind = 'ccn'$q$ in pg_get_functiondef('private.growth_outreach_stopped(uuid)'::regprocedure)) > 0,
  'The Marketing Manager''s stop reads its contacts'' mail domains, and keeps the facility rule');

select * from finish();
rollback;
