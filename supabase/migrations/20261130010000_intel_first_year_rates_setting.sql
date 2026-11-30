-- The switch for Intel's fixed first-year introductory rates becomes a Hub setting (CLAUDE.md: only secrets and the service's wiring
-- stay in Railway): billing.intel_first_year_rates, Settings -> Billing -> Intel first-year introductory rates. It was the Railway
-- variable INTEL_FIXED_INTRO_ENABLED, which production never set. It stays off until the owner turns it on; turning it on lets the
-- Hub activate the staged regular prices once and start new Intel trials with the introductory agreement. Trials and subscriptions
-- that began before then keep their price. On its next start the Hub copies a value still set in the variable into the setting, once.
insert into private.hub_settings (key, kind) values
  ('billing.intel_first_year_rates', 'flag')
on conflict (key) do nothing;
