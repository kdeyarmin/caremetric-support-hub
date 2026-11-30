# Owner workspace

The platform administrator sidebar has eight workspaces. Customer and support-staff navigation is unchanged. Existing URLs still work. The owner dashboard reads the existing verified analytics, financial, team and integration-status endpoints; it does not make financial estimates, send communications, change budgets, or approve actions. Different website traffic metrics stay separate.

Business preferences use an explicit frontend allowlist; unreviewed new settings default to technical maintenance. Existing setting values, validation, authorization, concurrency checks and audit logging stay unchanged. Guided social connections remain available at /admin/settings#settings-social. No database migration is required. Technical setup and the original comprehensive control center are available under /admin/system.

Search currently indexes destination labels and aliases, loaded applications and loaded support cases. It does not claim to search every customer, prospect, campaign or external-provider record. Those records retain their existing workspace search/filter capabilities. This is a presentation-layer change, not a change to data retention or access rules.

Follow-up: add authenticated, paginated cross-workspace record search after reviewing each source's authorization and data-minimization contract; refine individual application/marketing/workforce screens based on owner review and mobile screenshots.
