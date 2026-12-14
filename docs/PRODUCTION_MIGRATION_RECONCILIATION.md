# Production migration reconciliation register

**Observed 2026-12-14.** Scope: Support Hub production Supabase project
`xgauehtwksmnoqhgqegm`; repository baseline `ce12cf641b5055cc6f9592f1ecd2521cbd9dc656`.
This register is an append-only operational evidence document, not a migration,
repair command, or assertion that history is byte-identical. Never re-execute
old migrations or rewrite production history just to make a ledger match.

## Baseline and evidence limits

The December 14 audit found 429 committed versions in 442 unique production
history rows (all 429 present; 13 extra versions). The preceding stored-SQL
comparison classified 392 as hash matches after statement-boundary/outer
formatting handling, 15 as token matches, nine as application receipts, seven
as missing SQL bodies and six as historical SQL differences. Those are
historical classifications from that audit, not claims of semantic equivalence.
This follow-up independently rechecked the 35 listed exception records,
the catalog correction row, and the history counts (442 unique, seven without
stored SQL). A full fresh schema replay is a separate acceptance check.

## PennTrain catalog — historical difference, current data verified

Source: [20260907143500_import_penntrain_catalog.sql](../supabase/migrations/20260907143500_import_penntrain_catalog.sql)
(blob `7462bdd134d243a7976a4747a5a9aed338931cdc`). The committed SQL contains 80 course rows (in two
identical catalog payloads) and 70 help articles. A read-only comparison of
stored production JSONB fixtures confirmed both the 80-course and 70-article
payloads exactly equal the committed payloads. A second comparison split the
stored SQL at the literal dollar-quote delimiters and confirmed that all
three embedded payloads (both course occurrences and the help occurrence)
match and that all three insertion sections are present.

The historical stored SQL updates existing course and help revisions on
conflict, initially publishes help to `all`, and does not guard either
publication upsert by publication date. The committed version preserves
existing revisions on conflict, restricts source-role articles to staff
review, and protects newer publications. This is a real conflict-handling,
audience and replay/provenance difference, not a missing SQL section.
The original ledger is retained. Use the reviewed
committed migration chain for a fresh database and never replay this seed over
production or over a restored live database with existing history.

Read-only production queries against deterministic IDs and source fingerprints
derived from the committed fixtures returned:

| Evidence | Courses | Help |
| --- | ---: | ---: |
| Original source rows | 80 | 70 |
| Matching item ID, key and kind | 80 | 70 |
| Original revision ID and item relation | 80 | 70 |
| Original source-hash match | 80 | 70 |
| Any publication | 80 | 70 |
| Original revision still referenced by a publication | 72 | 70 |
| Active published item | 80 | 70 |
| Retired item | 0 | 0 |
| Missing expected object | 0 | 0 |

All 80 native course-link IDs and launch paths matched. Eight courses have
publication references that no longer include the original revision; the
original revisions still exist. This is not evidence of lost content.
There were 70 help-publication rows, 29 source-restricted; zero restricted
or unrestricted audience mismatches. The subsequent recorded migration
`20260907151801_restrict_imported_help_audiences` establishes that fail-closed
mapping. Across 550 active PennTrain publication rows, zero had an invalid
revision reference or an unapproved revision. These checks verify catalog
metadata and audience assignments, not an end-to-end learner authorization
or full course content/media audit. No learner or clinical records were read.

**Disposition:** no live correction indicated. Preserve the historical
difference; the new pgTAP regression in
`supabase/tests/999_penntrain_catalog_replay.test.sql` asserts the original
catalog IDs, revision hashes, native links and audience protection in the
existing disposable full-chain replay. Its CI execution is a required
acceptance check; do not claim it passed until the job succeeds.

## Historical records without stored SQL

| Version | Name | Disposition |
| --- | --- | --- |
| 20261015120000 | ai_case_assistance | Historical missing body |
| 20261015120100 | ai_case_assistance_contract | Historical missing body |
| 20261015130000 | course_creation_super_admin_only | Historical missing body |
| 20261027120000 | platform_billing | Historical missing body |
| 20261027120100 | platform_billing_contract | Historical missing body |
| 20261108210000 | marketing_switches | Historical missing body |
| 20261108210100 | marketing_switches_contract | Historical missing body |

Retain the original rows. Source files remain authoritative for clean replay.
Do not fabricate replacement SQL bodies or infer exact historical execution.

## Historical application receipts

| Version | Evidence from stored receipt |
| --- | --- |
| 20261017120000 | Go-live readiness contract already declared by 20261020024925; not separately executed |
| 20261017140000 | CareBase course publication bridge applied without recorded body; subsequent function replacement 20261107150000 |
| 20261020163000 | Unified communications applied in six parts, listed below |
| 20261021160000 | Bulk email applied in five parts, listed below |
| 20261108180000 | Sales executive, commit 79940fb, PR 153 |
| 20261108180100 | Sales executive contract, commit 79940fb, PR 153 |
| 20261108190000 | Social manager, commit 79940fb, PR 153 |
| 20261108190100 | Social manager contract, commit 79940fb, PR 153 |
| 20261205170000 | Outreach customer exclusions, squash d5979ec4 |

The receipts are evidence of provenance, not executable scripts or exact hashes
of the statements that originally ran. The 2026-11-13 historical audit is in
[evidence/growth-people-finder-and-migration-history-2026-11-13.json](evidence/growth-people-finder-and-migration-history-2026-11-13.json).

## Six recorded SQL-body differences

| Version | Historical difference | Disposition |
| --- | --- | --- |
| 20260907143500 | PennTrain conflict/publication and audience logic | Current catalog checked above; cold replay check added |
| 20260907145431 | Support contact policy wording | Prior audit checked current expected policies |
| 20261020150000 | Advisors application FAQ wording | Prior audit verified later correction |
| 20261113150000 | Growth reply normalization | Prior audit verified current intended function |
| 20261117130100 | Publication import contract error-message reference | Prior audit verified live contract and constraint |
| 20261117210000 | Growth reach roster/function transformation | Prior audit verified expected live fields and constraint |

The latter five are carry-forward assessments from the earlier December 14
audit; this follow-up reconfirmed that the historical records exist, not the
complete live function or policy equivalence. Keep evidence and investigate
any new changes rather than treating these as fresh missing migrations.

## 13 database-only historical versions

- Unified communications (consolidated source 20261020163000):
  `20261020041536`, `20261020041609`, `20261020041639`,
  `20261020041942`, `20261020042207`, `20261020042239`.
- Bulk email (consolidated source 20261021160000):
  `20261021152444`, `20261021153232`, `20261021153308`,
  `20261021153831`, `20261021155902`. The last row is a provenance
  comment identifying owner-applied SQL; it does not store the original body.
- `20261113162202`: documented repeat execution of growth_reask_ready;
  prior audit found matching stored SQL against the other recorded run.
- `20261114013032`: documented historical owner setting change enabling
  win-back emails.

No new database-only version was found in the preceding audit. Retain all
13 rows. There is no recommendation to delete, renumber, insert, or repair
history. For subsequent checks, compare every current source version/name
and source blob to actual production history, preserve new exception
evidence, and distinguish version presence, exact stored SQL, historical
provenance, observed live effects and full clean replay.

## Operational boundaries

Only read-only SQL catalog queries were used for live evidence in this
follow-up; no production writes, credentials, grants or deployment actions.
A PostgreSQL/Supabase engine was not available in the local sandbox, so the
actual clean replay and pgTAP results must come from the repository's
disposable database CI, not this register. New intentional changes require
new reviewed migrations, not edits to historical ones.
