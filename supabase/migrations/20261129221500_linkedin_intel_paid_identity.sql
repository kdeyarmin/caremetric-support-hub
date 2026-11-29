-- Keep the legacy Page/ad account and encrypted tokens intact. The owner supplies the dedicated
-- account:organization pair via the authenticated Paid ads settings workflow, never by migration.
insert into private.hub_settings (key, kind) values
  ('ads.linkedin_intel_identity', 'text')
on conflict (key) do nothing;
