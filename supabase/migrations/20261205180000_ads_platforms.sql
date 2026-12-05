-- Paid ads on the platforms the owner chose (owner decision 2026-12-05): Settings → Paid ads → "Platforms to advertise on" lists the
-- platforms a month's new campaigns may be planned on (server/agents/ads/index.mjs). Empty is its default: Google search only, within
-- the monthly budget. LinkedIn waits until its conversion tracking is live, and Meta runs no campaign. Campaigns already running are not
-- changed, and December's one-time LinkedIn test keeps its own rule.
insert into private.hub_settings (key, kind) values ('ads.platforms', 'list') on conflict (key) do nothing;
