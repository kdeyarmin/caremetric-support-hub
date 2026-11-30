# Owner workspace

The platform administrator sidebar has eight workspaces. Customer and support-staff navigation is unchanged. Existing URLs still work. The owner dashboard reads the existing verified analytics, financial, team and integration-status endpoints; it does not make financial estimates, send communications, change budgets, or approve actions. Different website traffic metrics stay separate.

Business preferences use an explicit frontend allowlist; unreviewed new settings default to technical maintenance. Existing setting values, validation, authorization, concurrency checks and audit logging stay unchanged. Guided social connections remain available at /admin/settings#settings-social. No database migration is required. Technical setup and the original comprehensive control center are available under /admin/system.

Search currently indexes destination labels and aliases, loaded applications and loaded support cases. It does not claim to search every customer, prospect, campaign or external-provider record. Those records retain their existing workspace search/filter capabilities. This is a presentation-layer change, not a change to data retention or access rules.

Follow-up: add authenticated, paginated cross-workspace record search after reviewing each source's authorization and data-minimization contract; refine individual application/marketing/workforce screens based on owner review and mobile screenshots.

The application control catalog now lists only controls supported by the selected application's verified capabilities. Unavailable functions are opt-in diagnostics. Duplicate shared-workspace links are removed from the everyday application workspace. Jobs, releases and audit views are grouped as technical controls. Additional secondary workspace navigation is behind More. The owner search can hand a bounded term to the existing customer account, communications, and settings searches using router state rather than embedding the search term in a URL. These are scoped searches, not a claim of unified external campaign indexing.
