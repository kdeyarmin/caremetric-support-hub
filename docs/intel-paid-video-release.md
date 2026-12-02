# Owner-reviewed December Intel video release

This release uses the unchanged 133-second, 1920×1080 all-markets flagship whose SHA-256 is `6fecde562eac35074c882c509c15c14251f4f22f3bf71c5cbda832cc4b73b3ee`. The provider identity is LinkedIn ad account `561614589`, CareMetric Intel Page `147049306`. Its accompanying copy and trial destination are fixed in the release template. It has one $100 total allocation, a $10 daily budget and ten scheduled days within December 2026. It targets the previously reviewed Pennsylvania healthcare executive or marketing/business-development audience, with expansion and offsite delivery off.

## Owner workflow

1. Import the final flagship through the approved Intel video catalog, or upload its unchanged MP4 as an all-markets LinkedIn landscape asset.
2. In **Creative → December Intel video campaign**, load the review, select that exact asset, and propose a future UTC start time. The proposal binds the complete copy, destination, media hash, dates and identity.
3. **Approve draft preparation** uses the existing audited AI-team decision endpoint. The executor checks current pause controls, marketing scope, expiry, budgets, provider account/Page permission, audience size and inventory. It uploads the exact bytes once, then creates and reads back a DRAFT group, video campaign and sponsored-only creative. This step cannot activate anything.
4. The verified draft creates a separate normal action. **Approve activation — $100 total** approves that exact flight. The executor reads the objects back, records each durable intent, activates creative and group, and activates the campaign last. The campaign remains DRAFT until the final spending gate.
5. The receipt distinguishes intended ACTIVE status, LinkedIn PENDING/APPROVED/REJECTED review and the provider serving flag. Activation alone is not proof of impressions, delivery or spend. The receipt includes its check time.

The ordinary owner approver and approval timestamp are retained and audited against the immutable release hash at every checkpoint. Pausing the Social Media Manager or the global team, turning off Intel marketing, changing the scoped media/budget/identity, expiring an approval or moving its not-before time into the future stops the next checkpoint. The older automatic/static executor and its hold remain unchanged.

## Recovery and bounded processing

Each provider intent is stored before its request. An uncertain creation is never repeated. An uncertain activation can be reconciled only when a fresh read positively confirms ACTIVE on the same recorded object. The reservation cannot be freed through the older generic release operation, including after a preflight failure. A second December release is refused.

Video processing polls use increasing delays (1, 2, 4, 8, then 10 minutes), with at most 12 automatic attempts. Uploaded media and budget remain reserved. A failed read/preflight or an activation reconciliation can return the same immutable action for a new normal owner review; returning it to review never approves or sends. Partial provider creations remain blocked for inventory reconciliation.

Apply `20261202003000_intel_paid_video_release.sql` only after its required CI and owner review. The migration adds guarded capabilities and does not create provider objects, change settings, approve actions or spend money. PR370's three foundation migrations are prerequisites.

## Official API references checked December 1, 2026 (Eastern)

- [Create and manage creatives](https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-creatives?view=li-lms-2026-10): `createInline` supports sponsored video posts. Creative activation uses POST to the account-scoped creative URN with `X-RestLi-Method: PARTIAL_UPDATE` and `patch.$set.intendedStatus=ACTIVE`; successful update returns HTTP 204. Readback supports both legacy content reference and the newer read-only `videoAd.reference`, rejects contradictory references and separately verifies the underlying post.
- [Campaign groups](https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-campaign-groups?view=li-lms-2026-10) and [campaigns](https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-campaigns?view=li-lms-2026-10): account-scoped partial updates set status. The group total budget bounds the associated campaigns; dates, account, budget, format and saved targeting are read back before activation.
- [Campaign objectives](https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/campaign-objectives?view=li-lms-2026-06) and [allowable pricing combinations](https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads-reporting/ad-budget-pricing-type-combinations?view=li-lms-2026-09): website visits with SINGLE_VIDEO supports MAX_CLICK and CPM automatic bidding, without an advertiser-specified bid.
- [LinkedIn budget guide](https://business.linkedin.com/advertise/ads/best-practices/maximize-your-budget): the platform minimum is $10 daily and $100 for a new inactive lifetime budget. Dynamic Group Budget has a higher minimum and is not used. Daily budget is paced by LinkedIn; the $100 group total remains the overall ceiling. Provider rejection never raises the authorized allocation.
- [Video ad specifications](https://business.linkedin.com/advertise/ads/sponsored-content/video-ads/specs): the 133-second 1920×1080 master fits feed video. Offsite/in-stream delivery is disabled.

Synthetic transport and database fixtures are tests of safeguards, not publication or delivery evidence. Real provider identifiers and readback receipts are produced only after the owner executes the deployed review flow.
