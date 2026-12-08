-- Ordinary LinkedIn marketing after the December video flight was closed (2026-12-08).
-- Settings → Paid ads → "Intel LinkedIn conversion rule id" is the conversion in the Intel ad account. The other
-- LinkedIn conversion rule stays the one used when Intel LinkedIn ad account and Company Page is empty.
-- Settings → Paid ads → "Platforms to advertise on" defaults to Google and LinkedIn. A list that was saved as Google
-- only returns to that default (value cleared). Any other saved list is left as it is. Meta stays off until it is added.
insert into private.hub_settings (key, kind) values ('ads.linkedin_intel_conversion_id', 'text') on conflict (key) do nothing;

update private.hub_settings
set value = null, imported_from = null, changed_by = null, changed_at = now()
where key = 'ads.platforms' and value = '["google"]'::jsonb;
