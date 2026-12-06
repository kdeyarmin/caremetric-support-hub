-- Settings → Customer growth → "Hub cold email to prospects" (owner decision, December 6, 2026: Instantly sends all cold email, state by
-- state, and the Hub sends none of its own).
--
-- Why. From December 3 the Hub's Marketing Manager was writing and sending its own cold email again beside the Pennsylvania Instantly
-- campaigns: on December 6, 66 approved emails waited for Monday 8 a.m., 11 of them to people already in an Instantly campaign and 34 to
-- info@-type inboxes. Turning off "Send growth email" stops them, but it also stops the follow-up to a website lead.
--
-- What. One switch, off by default (server/hub-settings.mjs): while it is off the Marketing Manager writes no outreach email to a
-- business that never wrote to us, withdraws one already approved before it goes, and pays for nothing only cold email would use
-- (prospect assessments, discovery, research, account briefs, the Monday writing evaluation). A website lead's follow-up, a quiet
-- follow-up to a prospect who replied and every customer email go on as before. The row is all this migration adds; the server reads
-- the switch live.
set local lock_timeout = '10s';

insert into private.hub_settings (key, kind) values ('growth.hub_cold_email', 'flag') on conflict (key) do nothing;
