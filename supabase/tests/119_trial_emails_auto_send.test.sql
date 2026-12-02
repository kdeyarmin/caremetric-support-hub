begin;
select plan(3);

-- The trial path's three customer emails join the Account emails step (20261117245000_trial_emails_auto_send.sql).
select ok((select (c -> 'values') @> '["card_reminder", "midtrial_nudge", "value_followup"]'::jsonb
    from private.agent_autonomy_steps s, jsonb_array_elements(s.changes) c
   where s.category = 'account_emails' and c ->> 'agent' = 'account_manager' and c ->> 'config_key' = 'auto_send_templates'),
  'The Account emails step lists the card reminder and both mid-trial emails');
-- Since 20261202130000_owner_hands_off.sql (owner direction 2026-12-02: "I don't want to approve anything") the cancellation and
-- ended-trial check-ins join them.
select ok((select (c -> 'values') @> '["cancel_save", "trial_ended"]'::jsonb
    from private.agent_autonomy_steps s, jsonb_array_elements(s.changes) c
   where s.category = 'account_emails' and c ->> 'agent' = 'account_manager' and c ->> 'config_key' = 'auto_send_templates'),
  'The cancellation and ended-trial check-ins are in the Account emails step');
select is((select jsonb_array_length(c -> 'values')
    from private.agent_autonomy_steps s, jsonb_array_elements(s.changes) c
   where s.category = 'account_emails' and c ->> 'agent' = 'account_manager' and c ->> 'config_key' = 'auto_send_templates'), 9,
  'Nine templates, each listed once');

select * from finish();
rollback;
