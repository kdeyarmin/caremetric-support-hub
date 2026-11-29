# Initial backend contract

The original API inventory below predates the current app-owned SMS gateway. The implemented DocStudio import endpoints, permissions, exact-file requirements, and deployment gates are documented in [Publication imports](PUBLICATION_IMPORTS.md). Its executor is separate from the pure preview function described here.

Version `0.1.0` uses RLS-governed reads and narrow atomic RPCs in the `hub` schema.

## Reads

- `hub.get_backend_contract()`: anonymous/authenticated, security-invoker
  release metadata with `api_version: 4` and the 35 distinct features listed in
  [the release contract](BACKEND_RELEASE_CONTRACT.md), required by
  `src/lib/backendContract.ts`. DocStudio retirement removes only
  `knowledge.docstudio.v1`; the shared `knowledge.publications.v1` boundary remains. It reads no
  application tables and grants no actor access. Connected production builds
  check it before bundling. Required migrations must precede frontend rollout;
  increment the required contract when a future frontend requires a new
  incompatible backend capability. This is a compatibility marker, not an
  end-to-end health check or authorization mechanism.

- `hub.products`: active product registry.
- `hub.support_contacts`: verified public product/contact routing only.
- `hub.support_case_queue`: requester/tenant-scoped or staff-permission-scoped safe case rows.
- `hub.list_published_content()`: sanitized, audience-authorized article, video, and course revisions with exact product placements.
- `hub.get_support_actor_context()`: current profile, role, and every active
  tenant/product membership as an exact pair. Each pair includes its tenant
  name, membership role, and required boolean `intake_enabled` state. Legacy
  top-level tenant fields contain the first deterministic active membership for
  older clients.
- `hub.get_support_case_thread(case_id)`: customer correspondence plus internal notes only for authorized staff.

The actor bootstrap is intentionally callable before verification and reveals only the minimum identity and role. Deleted, banned, and anonymous Auth principals are rejected even if an older JWT remains unexpired. For staff, tenant context and every protected data path remain unavailable until the request carries a verified session: the Hub server's SMS app session ([details](APP_SMS_SIGNIN.md)) or, for existing integrations, a legacy AAL2 JWT. Customers without a verified second factor keep their tenant memberships at AAL1. Authenticator apps (TOTP) are turned off, so no new factor can be enrolled.

## Commands

The read-only central-admin pilot uses `hub.authorize_platform_admin()` and
the `platform-admin` Edge Function. It requires a live first-party AAL2 session
and current portfolio-wide relational permission. CareBase independently checks
an explicit native identity mapping and native authority before returning
projected counts/course metadata. See [the request and deployment contract](CENTRAL_ADMIN_PILOT.md).

- `hub.create_support_case(..., p_request_key uuid)`: validates active exact tenant/product membership and a private, explicit intake activation, then creates the case, participant, first message, and audit metadata atomically. A repeated identical key returns the original case; changed data with the same key fails.
- `hub.reply_to_support_case(..., p_request_key uuid)`: validates `case.write` independently from requester/participant/tenant-scoped membership authority, keeps staff notes private, derives the stored author role from the path that authorized the write, updates case state, and appends metadata-only audit history. A repeated identical key returns the original message or note.
- `hub.update_support_case(...)`: requires `case.write`, verifies assignee product authorization plus a currently usable non-anonymous Auth account and provisioned profile, and changes only operational fields.

The original nine-argument create and three-argument reply signatures remain as compatibility wrappers. They generate a server-side request key for each call, so only the keyed overloads provide caller-stable retry replay; new clients must use those keyed overloads and supply a non-null UUID. The private idempotency ledger contains a request digest and identifiers only; it has RLS enabled and no browser-role grants. New case intake defaults off per tenant/product and requires an active entitlement plus a currently usable staff route with a verified SMS sign-in number. Disabling intake does not strand already-created cases or prevent an authorized replay from returning a previously committed create result.

Every command derives the actor from `auth.uid()`. No caller may set requester identity, requester display name, staff role, data classification, or audit actor.

## Client launch contract

`@caremetric/help-sdk` 0.4 provides `buildHelpUrl`/`openHelp`, `buildLearningUrl`/`openLearning`, `buildCourseEditorUrl`, and `buildMyLearningUrl`. Learning links use `/learn` and may include only one compile-time registered product slug. Authoring uses `/library/courses/new`; personal learning uses `/learn/my`. Help links may additionally include only caller-allowlisted static route/feature context and format-validated app version, locale, and environment. Launchers require HTTPS, reject credentials and loopback destinations, and default to the permanent Railway Hub origin.

Course metadata never supplies an arbitrary destination. Published Hub-owned courses open at `/learn/courses/<uuid>`, including contextual-help links and courses retaining legacy provenance. Courses awaiting migration launch only when the configured origin is exactly `https://cmcarebase.com` and the stored relative path is exactly `/app/courses` or `/app/courses/<uuid>`.

## Central learning RPCs

The staged [central learning runtime](CENTRAL_LEARNING.md) adds editor, import,
publication, enrollment, grading, progress, certificate, and media RPCs in `hub`.
Answer keys and learner state remain in private tables without browser table
grants. Publication creates an immutable version; enrollment pins that version.
Every mutation derives identity from the current usable Auth principal and
checks the required permissions and MFA. Deploy the migration before the UI.

## Publication preview boundary

`previewPublicationImport()` is an in-process, credential-free validation and planning function, not an HTTP endpoint. It accepts the closed DocStudio v1 manifest, caller-supplied bytes, and a bounded catalog snapshot; requires the upstream PHI-review attestation plus usable, in-range timed WebVTT and transcript sidecars for video; and enforces a security-restricted plain-text caption profile. BOM, standard header text, HLS `X-TIMESTAMP-MAP`, comments, regions, safe cue settings, and non-fetching style rules are supported, while inline WebVTT/HTML tags and external-resource CSS are intentionally rejected. It rejects obvious identifier, HTML, and unsafe-link patterns in text; verifies asset hashes and a supported MP4 `ftyp` major brand; rejects same-version mutation, rollback, gaps, and unapproved next versions; and binds governance plus the canonical input catalog-snapshot hash into plan identities. It returns only deterministic `create`, `no_op`, `new_immutable_revision`, `place`, approval-required `replace_placement`, approval-required `retire_preview`, approval-required `retire_content_preview`, or approval-required `reactivate_content_preview` actions. The text scan is not PHI certification and cannot inspect video pixels. The function performs no fetch, upload, database/storage write, retirement, reactivation, or deletion; a future executor must re-check the authoritative snapshot identity and apply approved placement replacements, retirements, and reactivations transactionally against the existing unique product-publication row.

## Planned service endpoints

```text
GET  /api/v1/help/resolve
GET  /api/v1/content/{content_key}
GET  /api/v1/search
GET  /api/v1/courses
POST /api/v1/context/exchange
POST /api/v1/media/{asset_id}/playback-session
POST /internal/v1/imports
POST /internal/v1/video-renders
```

The HTTP layer will be added as authenticated Supabase Edge Functions after the dedicated project exists. It will never proxy a browser service-role key.

## AI case assistance (server endpoints)

Implemented in the app server (`server/ai-assistance.mjs`, `server/ai-case-assistance.mjs`,
`server/ai-automation.mjs`); the Anthropic key is server-only (`ANTHROPIC_API_KEY`) and never
reaches the browser. Without the key, every AI endpoint refuses with
`503 {"error":{"code":"AI_NOT_CONFIGURED"}}` and the rest of the Hub is unaffected.

Staff actions (SMS session required; the caller must hold a staff role in
`get_support_actor_context` and see the case in their queue). All three are advisory:
none of them posts, sends, or updates anything.

- `POST /api/ai/cases/{caseId}/summary` — `{}` → `{ summary }` for the case thread.
- `POST /api/ai/cases/{caseId}/draft-reply` — `{ qualityTier?: "draft" | "quality" }` →
  `{ draft }`, generated from the thread plus published knowledge articles the caller
  may read. The draft is returned for the staffer's reply box; sending stays manual.
- `POST /api/ai/cases/{caseId}/triage-suggestion` — `{}` → `{ category, priority }`,
  validated against the case enums. Applying it is the staffer's action through the
  normal `update_support_case` path.

Customer auto-resolution (portal cases only) runs as an in-server sweep when
**AI answers on new support cases** switched on (Settings → Customer support): up to two automated attempts authored by the
CareMetric AI Assistant identity, a follow-up nudge after
**Follow up after** (Settings → Customer support, default 24 hours), then permanent escalation to staff.
The customer's explicit answer goes through the gateway RPC
`hub.record_ai_resolution_response(p_case_id, p_fixed, p_request_key)` (idempotent,
customer-side only); free-text replies are classified by the sweep as a fallback.
Loop state lives in `hub.case_ai_automation`; the queue view exposes `ai_stage` /
`ai_attempts` (backend features `support.ai-assistance.v1`, `support.ai-automation.v1`).

The sweep runs on the Hub server pool, which connects as `hub_app_server` (no
`BYPASSRLS`, no privilege on case, content, or audit tables). Each store step is a
narrow `private.ai_automation_*` security definer function executable by
`hub_app_server` only, refusing any other session user: find eligible cases,
claim, list active cases, read the case thread, read customer-safe knowledge,
post the AI reply, post the internal escalation note, escalate, resolve, and save
loop state. They act only on cases under automation at the stage each step belongs
to, write only as the AI assistant identity, keep finished stages final, and never
let the attempt count decrease (backend feature `support.ai-automation-server.v1`,
migrations `20261020120000` / `20261020120100`). The active batch returns only cases
with something to do (a due attempt or escalation, an unclassified customer reply, a
due follow-up, or a halt), and posting a reply consumes its attempt or follow-up in
the same transaction, so concurrent Hub processes, or a retry after the database was
lost between posting and saving state, cannot double-post (`20261020140000`). In
that second case the follow-up the loop would have saved is missing; recording the
failure schedules it, so a customer who never answers still gets the one nudge.

A draft longer than the 5,000-character reply limit is cut back to a paragraph
or sentence boundary and closed with the "did this fix it" question and the
required "— CareMetric AI Assistant (automated reply)" signature before it is
posted. A step that fails for a case leaves it at its stage and records the
failure (`hub.case_ai_automation.consecutive_failures`, `retry_at`); the active
batch skips the case until `retry_at`, with the backoff doubling from 5 to at
most 30 minutes. A provider outage (no response, timeout, 408/409/429/5xx) is
retried for as long as it lasts. On the third other failure in a row the case
becomes due for escalation, and the next sweep hands it to staff through the
normal escalation step (internal note, `in_progress`, high priority) without a
further provider call; a handoff that fails backs off like any other step and
never posts the staff note twice. A failing case therefore never costs a
provider call on every sweep. Any step that goes through clears the streak (backend feature `support.ai-automation-failure-policy.v1`,
migrations `20261020160000` / `20261020160100`; the Hub server does not start
without it).

## AI go-live readiness (server endpoint)

Implemented in the app server (`server/go-live-readiness.mjs`) for the admin
panel at `/admin/go-live-readiness` (backend feature `support.go-live-readiness.v1`).

- `POST /api/admin/go-live-readiness` — `{}` → the four go-live prerequisites,
  each evaluated during the request, never stored: the AI migrations
  (`20261015120000` proven by the objects it creates in the connected
  database, `20261020120000` by its automation operations being executable by
  the Hub server role, and `20261015120100` / `20261020120100` by the backend
  contract features they register, read through the gateway as `anon`),
  Anthropic key presence on this service (a boolean only — the key's value,
  length, and prefix are never returned or logged), the
  the **AI answers on new support cases** setting, and a live DNS lookup
  for `help.caremetric.ai` including what it resolves to. SMS session
  required; the caller must be the platform administrator
  (`get_support_actor_context` role `platform_admin`), everyone else gets 403.
  The endpoint reports only: it applies nothing and changes nothing.

## Unified communications (server endpoints)

Implemented in `server/communications.mjs` (backend feature
`support.communications.v1`). See [UNIFIED_COMMUNICATIONS.md](UNIFIED_COMMUNICATIONS.md).

Provider webhooks (POST only; any `Origin`, `Cookie` or query string is refused):

- `POST /api/channels/sms/twilio` — Twilio form post, verified with
  `X-Twilio-Signature` against `HUB_PUBLIC_ORIGIN`. Returns empty TwiML.
- `POST /api/channels/email/inbound` — SendGrid Inbound Parse (parsed mode,
  signed webhook, at most 32 MiB, as SendGrid posts up to 30 MB; attachments are never stored), verified with
  `X-Twilio-Email-Event-Webhook-Signature` and `-Timestamp` (ten-minute window).

Website chat (same-origin; the visitor's token is the `__Host-caremetric_chat` cookie):

- `GET /api/chat/availability` — `{ chat: boolean }`.
- `POST /api/chat/start` — `{ name, email, product?, message, noPhi: true }` →
  `{ reference }` and the chat cookie. 503 unless **Website chat** is switched on in Settings.
- `GET /api/chat/thread` — the visitor's messages and staff replies; never notes.
- `POST /api/chat/message` — `{ message }`.
- `POST /api/chat/end` — `{}`; clears the cookie.

Staff (same-origin, SMS session, `case.read`/`case.write` for the application):

- `POST /api/communications/list` — `{ status?, channel?, productId?, search?, offset, limit ≤ 50 }`.
- `POST /api/communications/get` — `{ id }` → conversation with messages and notes.
- `POST /api/communications/update` — `{ id, expectedUpdatedAt, status?, inquiryType?, changeProduct?, productId?, changeAssignment?, assignedTo? }`; a stale `expectedUpdatedAt` returns 409.
- `POST /api/communications/note` — `{ id, body, requestKey }`.
- `POST /api/communications/reply` — `{ id, body, requestKey }` → `{ delivery, deliveryChannel, replay }`.
  A `requestKey` replays only the exact text it first carried; reusing it with different text returns 400.
- `POST /api/communications/sync` — `{ source: "breathe.phone" | "advisors.web", offset? }` →
  `{ source, read, created, skipped, nextOffset }`; platform administrator only. Reads up to 200 messages from
  `offset` (default 0); `nextOffset` is where the next batch starts, or `null` when none remain.
- `GET /api/communications/channels` — which channels are configured, as booleans only.

## Website leads (server endpoints)

Implemented in `server/leads.mjs` (backend feature `support.leads.v1`, migrations `20261103120000` /
`20261103120100`). See [LEAD_INTAKE.md](LEAD_INTAKE.md), the contract all four repositories implement.

- `POST /api/leads` — server to server from CareBase, Intel and Healthcare Advisors. Signed with
  `X-CareMetric-Source`, `X-CareMetric-Timestamp` (300-second window) and `X-CareMetric-Signature`
  (`v1=` + hex HMAC-SHA256 of `<timestamp>.<raw body>` under that product's `HUB_LEAD_SECRET_*`); raw body at most
  16384 bytes. Answers 202 `{ id, duplicate: false, conversation }` for a new lead, 200 with `duplicate: true` for a
  repeat, 400 `invalid_lead`, 401 `unauthorized` (also for any `Origin`, `Cookie` or query string), 413 `too_large`,
  429 `rate_limited` (60 signed requests a minute per product), 503 `not_configured` (no usable secret for that
  product) or `unavailable` (feature not declared, database unreachable), 405 to anything but `POST`. It calls
  `private.lead_intake` as `hub_app_server` and logs only the product, the outcome and the status.

Owner (same-origin, SMS session):

- `POST /api/rpc/list_leads` — `{ p_kind, p_source, p_include_test, p_offset ≤ maxOffset, p_limit ≤ 50 }` → `{ items,
  total, offset, limit, maxOffset }`, newest first; test leads only when `p_include_test` is true. `maxOffset` (10000)
  is the deepest offset the function serves; the Leads screen stops paging there. Needs the administrator session.
- `POST /api/admin/leads/status` — `{ id, status: "new" | "contacted" | "qualified" | "won" | "lost" | "spam",
  expectedUpdatedAt }` → the lead. Needs the command session (under eight hours old); a stale `expectedUpdatedAt`
  returns 409, a lapsed session 401, an unknown lead 404. Unknown keys are refused with 400.

## AI team (server endpoints)

Implemented in `server/agents/` (backend feature `platform.agents.v1`). See [AI_TEAM.md](AI_TEAM.md).

- `GET /api/health` — public liveness for uptime probes: `{ "ok": true }` when this process can reach
  its database, 503 otherwise. It reveals nothing else and needs no session.

Owner controls (POST only, same-origin, SMS session, no query string, at most 8 KiB). Each runs inside the
owner's session and the database authorizes it: reads need the administrator session, changes need the
command session (under eight hours old). Unknown keys in a body are refused with 400.

- `POST /api/admin/team/overview` — `{}` → `{ team, services, waitingActions }`: the roster (status, autonomy,
  model tier, budget and today's spend, last run, task counts, schedules), what is waiting for approval, which
  services the team can use right now (scheduler on, task kinds with a handler, text, email, owner address,
  and whether a model key is set: `ai`),
  and how many approved replies could not be sent yet and wait for the owner's session.
- `POST /api/admin/team/status` — `{ key, status: "active" | "paused", expectedUpdatedAt }` → the agent.
- `POST /api/admin/team/autonomy` — `{ key, autonomy: "observe" | "propose" | "act", expectedUpdatedAt }` → the agent.
- `POST /api/admin/team/budget` — `{ key, dailyBudgetCents: 0–100000, expectedUpdatedAt }` → the agent.
  A stale `expectedUpdatedAt` returns 409; hand back the `updatedAt` the roster returned, untouched.
- `POST /api/admin/team/decide` — `{ actionId, decision: "approve" | "reject", note? }` →
  `{ id, kind, status, decided, error? }`. An approval is carried out straight away, with the owner's session
  when the action needs it (`status` becomes `executed` or `failed`; `error` is the failure's code, such as
  `thread_changed`); deciding twice, or after the proposal expired, changes nothing and reports `decided: false`.
- `POST /api/admin/team/run` — `{ agentKey, taskKind }` → `{ id, status }`. Queues one of the agent's own
  scheduled tasks ("Run now"); the agent must be active. A task that reads another application needs the
  owner's session, so it starts at once and answers `status: "running"`.
- `POST /api/admin/team/cancel` — `{ taskId }` → `{ id, status }`.
- `POST /api/admin/team/waiting` — `{}` → `{ started, actions }`. Runs the work that was waiting for the
  owner's sign-in: imports from Advisors and Breathe (`started` tasks, up to three) and approved replies that
  never went out (`actions`, sent one at a time). It confirms a current administrator session first (401
  otherwise), answers at once and lets the work finish in the background; 409 when the scheduler is off and
  no reply was waiting.

The history pages are reads through the browser RPC allowlist (`POST /api/rpc/<name>`):
`get_agent_team`, `list_agent_activity` (`p_kind`: `runs`, `tasks`, `actions` or `notifications`, optional
`p_agent_key`, `p_offset`, `p_limit ≤ 50`) and `list_audit_events` (optional `p_action_prefix`, such as
`agent.`, with `p_offset` and `p_limit ≤ 50`).

## Public help center pages (server)

Implemented in `server/help-center.mjs`; no session, GET and HEAD only, every response keeps the Hub's security
headers and Content Security Policy. The articles are the ones `hub.list_published_content()` returns without a
session (public, published articles), read at most once every five minutes.

- `GET /help/articles/<content key>` — a public article as HTML inside the app's own `index.html`: its title,
  description, canonical address (`https://help.caremetric.ai/help/articles/<content key>`, or, for an article
  published for CareMetric Intel alone, `https://www.caremetricintel.com/resources/<content key>`, where Intel's
  website serves it from the public article feed below, once that feed is declared; the Open Graph address and
  JSON-LD follow it), Open Graph and
  Twitter tags, an Article in JSON-LD, and the body rendered from Markdown by `src/lib/markdown.ts` (every piece of
  the source is escaped; only https and same-site links are kept). The app's script then takes over at the same
  address. `Cache-Control: public, max-age=300`. An address with no public article answers 404 with the app shell
  and `noindex`; the form with a trailing slash answers 301 to the one without; 503 with `Retry-After` when the
  list cannot be read and none is cached. A read that failed is tried again at most once a minute; meanwhile every
  request gets the last list read (or the 503).
- `GET /sitemap.xml` — `/help`, `/learn` and every public article whose canonical address is in the help center,
  at `https://help.caremetric.ai` (`public, max-age=3600`). Once the public article feed is declared, CareMetric Intel's articles are left
  out: they belong in Intel's sitemap. Which product an article belongs to comes from `hub.products`, read with the articles.
- `GET /robots.txt` — everything except `/api/` and `/admin`, and the sitemap's address (`public, max-age=86400`).

## Public article feed (server)

Implemented in `server/public-articles.mjs`, for a product's own website: Intel's website reads it to serve the
Content Marketer's CareMetric Intel articles at `https://www.caremetricintel.com/resources/<content key>`, their
canonical address. Answered only when the database declares `content.public-articles.v1`
(`supabase/migrations/20261109130000_public_articles.sql` and its contract); before that the addresses answer 404.
No session or cookie is read or set, GET and HEAD only, and every response keeps the Hub's security headers. It sends
no CORS headers: read it server to server.

- `GET /api/public/articles?product=<product slug>` — `{ "product": "caremetric-intel", "articles": [Article, …] }`,
  newest publication first.
- `GET /api/public/articles/<content key>?product=<product slug>` — `{ "product": …, "article": Article }`, or 404
  (`public, max-age=60`) when the product has no such public article.

`product` is required, exactly once, and is one of `carebase`, `caremetric-intel` or `advisors` (anything else is 400,
an unknown slug 404); no other query parameter is accepted (400). An `Article`:

```json
{
  "key": "home-health-referral-marketing",
  "title": "…", "description": "…", "locale": "en-US", "revision": 1,
  "publishedAt": "2026-11-10T12:00:00.000Z", "updatedAt": "2026-11-10T12:00:00.000Z",
  "markdown": "**In short:** …\n\n## …",
  "summary": "…", "body": "## …",
  "questions": [{ "question": "…?", "answer": "…" }],
  "citations": [{ "label": "CMS provider data: home health services", "url": "https://data.cms.gov/…" }],
  "internalLinks": [{ "label": "CareMetric Intel", "url": "https://www.caremetricintel.com/" }],
  "disclaimer": null
}
```

`markdown` is the article exactly as the help center shows it. The other fields are its parts as the Content Marketer
assembles it: the "In short" summary, the body's own sections, the questions and answers, the sources, the "Learn more"
links and, for a regulation article, the closing "not legal advice" line. Markdown of any other shape is left whole in
`body` with empty lists, so nothing is dropped. Render Markdown as untrusted text (escape it; keep only https links), as
`src/lib/markdown.ts` does. `description` is the meta description, `revision` the published revision's number,
`publishedAt` when the current publication went live and `updatedAt` the later of that and the revision's approval.

**What is returned.** Only what an anonymous help-center visitor can already read, for one product: articles that are
published and public, published for every visitor (audience `all`), whose approved revision is live (published, not
expired) under a product that is not retired and is open to support, and whose every such publication is for that
product (an article shared with another product stays the help center's).

**What is never returned.** Drafts and revisions waiting for review, customer and staff articles, other audiences, future
or expired publications, retired articles, courses and other kinds, and no internal field: no ids, authors, approvers,
owner team, revision variables (topic, agent, approving action), source hashes or anything about the publishing action.
The read, `private.public_articles(text)`, is a security definer executable by the Hub server alone.

**Caching.** As the help center caches its reads: each product's list is read at most once every five minutes, by one
request at a time; while the database cannot answer the last list is served, a failed read is tried again at most once
a minute, and with no list at all the answer is 503. Responses carry `Cache-Control: public, max-age=300`, so an article
published, changed or retired appears on the product's website within about ten minutes.

## Healthcare Advisors administration reads

`POST /api/admin/read` with `product: "advisors"` accepts only `capabilities`,
`overview` and `inquiries.list` (`{ search?, limit ≤ 50, offset }`). See
[ADVISORS_ADMIN_CONNECTION.md](ADVISORS_ADMIN_CONNECTION.md) (backend feature
`platform.admin.advisors.v1`).

## Reviewed article corrections

Support Hub issue #334 registers the exact approved correction of the November 17 Intel marketing article. Applying `20261129140001_reviewed_article_corrections.sql` installs a narrow command only; it never edits or publishes production content. In the signed-in Hub, open **Knowledge**, select the home health focused outreach article, and choose **Preview reviewed correction**. Read the two replacements and complete corrected article, check the explicit approval box, and choose **Publish approved revision**. The existing owner command step-up applies. The closed `POST /api/rpc/review_article_correction` accepts `p_key` and `p_publish: false` for a read-only preview; publishing requires `p_publish: true`, `p_expected_revision: 2` and the returned `p_expected_body_sha256`. The SQL command permits only this registered exact correction, checks current owner authority, scope, source fingerprint, revision and placement, serializes concurrent calls and rejects stale, ambiguous, shared or unreviewed records. It preserves revisions 1 and 2, the original canonical slug, placement and `published_at`, records revision 3 with the authenticated approver and an audit event, and returns a replay-safe receipt. No table grants or new agent publishing authority are added. Future corrections require their own reviewed registration; this is not a general arbitrary Markdown editor. After publication, verify the public Intel feed (normally refreshes within five minutes), sync Intel via its existing reviewed snapshot workflow, regenerate fingerprints and verify the deployed canonical article before closing issue #334.
