-- An SMS code once per session before owner commands (owner decision, November 29, 2026; sign-in review G2).
--
-- Every session lasts eight hours, so hub.authorize_app_command() admitted exactly the sessions hub.authorize_app_admin() does, and
-- it never asked how the session signed in: a password alone could approve AI drafts, change settings, billing and app access,
-- launch states and send email. Now:
-- - A session that signed in by SMS code may run commands, as before.
-- - A password session reads everything, and runs commands once it has confirmed a text code (private.sms_sessions.stepped_up_at,
--   set by the Hub server's /api/auth/step-up/verify). The confirmation lasts the rest of the session.
-- - Otherwise a command is refused with SQLSTATE P4031, which the server answers 403 step_up_required, and the page asks for a code.
-- - The six owner writes that sat behind the read gate (create, save, add to and cancel an email campaign, import communications,
--   save a phone number) also take the command gate. Their reviewed contracts look for hub.authorize_app_admin(), which they keep.
set local lock_timeout = '10s';

alter table private.sms_sessions add column if not exists stepped_up_at timestamptz;

do $$
declare
  d text := pg_get_functiondef('hub.authorize_app_command()'::regprocedure);
  anchor constant text := $q$  expires:=least(session.expires_at,session.created_at+interval '8 hours');
  if expires<=now() then
    raise exception 'Current administrator session required.' using errcode='28000';
  end if;$q$;
begin
  if position('P4031' in d) > 0 then return; end if;
  if position(anchor in d) = 0 then raise exception 'authorize_app_command changed; update this migration' using errcode = '55000'; end if;
  execute replace(d, anchor, anchor || $q$
  -- A password session confirms a text code once before its first command (owner decision, November 29, 2026).
  if session.auth_method is distinct from 'sms' and session.stepped_up_at is null then
    raise exception 'Confirm it''s you with a text code to make this change.' using errcode='P4031';
  end if;$q$);
end $$;

do $$
declare
  fn text;
  d text;
begin
  foreach fn in array array['hub.create_email_campaign(uuid[])', 'hub.save_email_campaign(uuid,text,text,jsonb,integer)',
    'hub.add_email_audience_page(uuid,uuid,integer,integer,jsonb)', 'hub.cancel_email_campaign(uuid)',
    'hub.import_communications(text,jsonb)', 'hub.save_phone_number(uuid,jsonb,integer)'] loop
    d := pg_get_functiondef(fn::regprocedure);
    continue when position('hub.authorize_app_command()' in d) > 0;
    if (length(d) - length(replace(d, 'hub.authorize_app_admin()', ''))) / length('hub.authorize_app_admin()') <> 1 then
      raise exception '% changed; update this migration', fn using errcode = '55000';
    end if;
    execute replace(d, 'hub.authorize_app_admin()', 'hub.authorize_app_admin() || hub.authorize_app_command()');
  end loop;
end $$;
