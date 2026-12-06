begin;
select plan(6);

-- Marketing review of December 6, 2026: the owner's test sign-ups (a +tag on his address, his other addresses, example.invalid) are
-- tests, never leads (20261206130000_owner_test_addresses.sql).
update private.hub_settings set value = to_jsonb('Owner@Example.net'::text) where key = 'agents.owner_email';
update private.hub_settings set value = '["work@clinic.example.org"]'::jsonb where key = 'agents.owner_other_emails';

select is((select kind from private.hub_settings where key = 'agents.owner_other_emails'), 'list', 'The owner''s other addresses are a list setting');
select ok(private.growth_internal_address('owner+trial3@example.net') and private.growth_internal_address('OWNER+x@Example.net')
  and private.growth_internal_address('owner@example.net'), 'The owner''s address with any +tag is his own');
select ok(private.growth_internal_address('work@clinic.example.org') and private.growth_internal_address('work+test@clinic.example.org'),
  'and so is each of his other addresses');
select ok(private.growth_internal_address('owner@example.invalid') and private.growth_internal_address('a@sub.example.invalid')
  and private.growth_internal_address('success@simulator.amazonses.com'), 'A reserved .invalid domain and the SES simulator are never a person');
select ok(not private.growth_internal_address('owner2@example.net') and not private.growth_internal_address('owner@example.net.co')
  and not private.growth_internal_address('colleague@clinic.example.org') and not private.growth_internal_address('director@valleyhospice.example')
  and not private.growth_internal_address('a@invalid.com') and not private.growth_internal_address('a@gmail.com')
  and not private.growth_internal_address('') and not private.growth_internal_address(null), 'Nobody else is, a colleague on the same domain included');

-- An empty or blank entry never matches an empty address.
update private.hub_settings set value = '["   "]'::jsonb where key = 'agents.owner_other_emails';
select ok(not private.growth_internal_address('') and not private.growth_internal_address('+@'), 'A blank entry matches nothing');

select * from finish();
rollback;
