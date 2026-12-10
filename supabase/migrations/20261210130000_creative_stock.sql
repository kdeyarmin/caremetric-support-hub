-- Settings → Creative → "Weeks of creative to keep ready" (AI workforce review, 2026-12-09). In the two weeks to December 9 the Creative
-- Director made 183 assets and 10 went live: the week's posts take approved creative first, and it opened new briefs for every week's
-- posts however much was ready. It now opens a brief for the week's posts only while less than this many weeks of that platform's planned
-- posts is approved and unused (server/agents/creative/tasks.mjs). Ads are always made. Nothing else changes, so no feature is declared:
-- until this row exists the setting reads as its default of 2 and cannot be changed on the page.
insert into private.hub_settings (key, kind) values ('creative.stock_weeks', 'number') on conflict (key) do nothing;
