begin;
select plan(13);

select ok(hub.get_backend_contract() -> 'features' @> '["platform.settings.v1"]'::jsonb, 'The Hub settings are declared in release metadata');

-- The seed: every setting the server knows, none set (the settings migration's 32, and the Creative Director's 3 in Settings → Creative, website session measurement, the 5 Amazon SES settings in Settings → Email, and the 2 Google Analytics properties in Settings → Website analytics, Settings → Customer growth → Most people to email at one organization, and the daily number of web prospects matched in Settings → Customer growth, Settings → Social media → LinkedIn API tier, Settings → Customer growth → Send cold email in each agency's own time zone, Settings → Paid ads → Google Ads conversion action id, the 3 first-email tests in Settings → Customer growth, and Settings → Customer growth → Send your own email sequences, and the 6 state launch settings in Settings → Customer growth, and Settings → Billing → Intel first-year introductory rates, and Settings → Paid ads → Most to pay for one click and Call button on search ads). Settings → Paid ads → Platforms to advertise on (2026-12-05) makes 145, and Settings → AI team → Your other email addresses (2026-12-06) 146, and Settings → Customer growth → Hub cold email to prospects (2026-12-06) 147, and Settings → Customer growth → Build the next state on its own and States to build next (2026-12-07) 149, and Settings → Customer growth → Most Instantly email lookups a month (2026-12-08) 150, and Settings → Customer growth → Fewest beds for a home to be looked up (2026-12-08) 151, and Settings → Customer growth → Look up websites for facilities already gathered (2026-12-08) 152, and Settings → Paid ads → Intel LinkedIn conversion rule id (2026-12-08) 153, and Settings → Customer growth → Track opens in Instantly campaigns (2026-12-08) 154, and Settings → Customer growth → County report attribution (2026-12-09) 155, and Settings → AI team → Most the AI team may spend a month (2026-12-10) 156, and Settings → Creative → Weeks of creative to keep ready (2026-12-10) 157, and Settings → Customer growth → Hold Instantly recipients on Microsoft and Instantly list for recipients on Microsoft (2026-12-11) 159, and Settings → Paid ads → Microsoft Advertising app client ID and customer ID (2026-12-18) 161.
select is((select count(*)::int from private.hub_settings), 161, 'Every setting the Hub server knows has a row');
select is((select kind::text from private.hub_settings where key = 'ads.linkedin_intel_identity'), 'text', 'The separate Intel paid identity is seeded as a text setting');
select is((select count(*)::int from private.hub_settings where value is not null or imported_from is not null or changed_by is not null), 0,
  'No setting starts with a value');
select throws_ok($$update private.hub_settings set value = '"on"' where key = 'support.chat'$$, '23514', null,
  'A switch holds only true or false');
select throws_ok($$update private.hub_settings set value = '["https://example.com", 5]' where key = 'social.image_urls'$$, '23514', null,
  'A list holds only texts');

-- The boundary: the table closed to every role, the server operations the Hub server's alone, the owner operations self-authorizing.
select ok((select relrowsecurity from pg_class where oid = 'private.hub_settings'::regclass), 'The settings have row level security');
select ok(not bool_or(has_table_privilege(role_name, 'private.hub_settings', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),
  'No browser, service or server role can touch the settings table')
from unnest(array['anon', 'authenticated', 'service_role', 'hub_app_server']) role_name;
select ok(has_function_privilege('hub_app_server', 'private.hub_settings_values()', 'execute')
  and has_function_privilege('hub_app_server', 'private.hub_settings_import(jsonb)', 'execute')
  and not bool_or(has_function_privilege(role_name, 'private.hub_settings_values()', 'execute')
    or has_function_privilege(role_name, 'private.hub_settings_import(jsonb)', 'execute')), 'Only the Hub server reads and imports settings')
from unnest(array['public', 'anon', 'authenticated', 'service_role']) role_name;
select throws_ok('select private.hub_settings_values()', '42501', 'Application server required.', 'Reading the settings needs the Hub server');
set local role authenticated;
select throws_ok('select hub.get_hub_settings()', '28000', null, 'A signed-in user without an administrator session cannot read the settings');
select throws_ok($$select hub.set_hub_setting('support.chat', 'true', now())$$, '28000', null, 'A signed-in user without a command session cannot change one');
reset role;
set local role anon;
select throws_ok('select hub.get_hub_settings()', '42501', null, 'Anonymous callers cannot read the settings');
reset role;

-- The import, the owner's changes and the server's read run through the real roles in server/settings-integration.mjs.

select * from finish();
rollback;
