# Intel feature series release

Issue [#368](https://github.com/kdeyarmin/caremetric-support-hub/issues/368) assigns the finished eight-video feature series to all five Intel markets. The owner has authorized publication. This screen makes the exact files, destinations, copy, schedule and decisions reviewable through the Hub.

## Owner flow

1. Open **Intel release queue**, attest to the reviewed files, and choose **Import approved release videos**. The server fetches only the fixed nine official website URLs, rejects redirects, checks exact byte counts and SHA256, and calls the normal scoped video intake with deterministic request IDs. Shorts receive Meta and LinkedIn vertical placements; the unchanged master receives LinkedIn landscape. This imports assets without publishing. The ordinary file upload remains available: select **All five markets** and both vertical placements for each short. An unrelated upload cannot fill a release slot.
2. Open **Intel release queue**. It reads the specific Intel LinkedIn Page (`147049306`), Facebook Page (`921764454357420`) and Instagram account (`17841480097789214`) with the existing organic connections. A read check is not a promise of write permission; actual publishing receipts remain the evidence of publication.
3. Review the eight videos, platform-specific copy and Eastern dates. Prepare the posts for the selected destinations. Preparation creates only `proposed` `social.post` actions, with a one-use provider-verification proof tied to the owner session. It sends nothing and changes no autonomy setting.
4. **Approve and schedule** uses the existing `/api/admin/team/decide` route for each exact action. Territory Research is due immediately; the seven other episodes retain their specified dates. Future actions use the existing `not_before` boundary and expire two days after their scheduled date. There is no global scheduler-window expansion.

**Since December 5, 2026 (owner decision: one schedule)** the release no longer waits for the owner to approve each post. The county
report revision of December 3 set the eighteen remaining posts back to `proposed`; migration `20261205090000_intel_release_on_its_own`
approved the waiting ones in software (`auto_approved`, each audited as `social.release.auto_approved`, no owner decision recorded)
while the Social Media Manager is active, acting and trusted with `social.post`, and the release check now accepts the software's
approval through `private.agent_action_trusted`, the rule every automatically approved post meets at publish time. Everything else
the check reads is unchanged: the exact copy (ledger hash), the stored bytes, the Intel destination, the publishing window and the
agent's state. Pausing the Social Media Manager, setting it to **Propose**, or **Keep approving** social posts on the AI team page holds
every release post not yet published, and any one can still be rejected. The weekly social plan counts each episode as that week's
post on its platforms and keeps its own posts off those days ([Social media](SOCIAL_MEDIA.md)). The screen words each post's state:
waiting for your approval, scheduled to publish on its own, published.

The scheduled feature order is 04 now, 01 December 3, 02 December 7, 07 December 9, 03 December 11, 06 December 15, 05 December 17 and 08 December 21, 2026. The seven scheduled posts are at 10 a.m. America/New_York. No past episode is silently rescheduled into an immediate batch.

## Identity and duplicate protection

The global legacy LinkedIn organization setting remains unchanged. Intel organic posts use an explicit Intel Page client with the organic credential; the paid credential is not substituted. A changed Meta destination is refused. The release rechecks the specific destination, owner decision, agent state, immutable action input and SHA256 of the actual stored bytes before upload and final publication.

Each episode/platform/destination and each file-hash/platform/destination is unique in the release ledger. A retry returns existing actions. A prior unresolved attempt with the same bytes cannot create a new action. The existing durable video publisher records upload/publish intent and refuses to replay uncertain provider mutations. Review a failed or uncertain action; do not create another post to compensate for an unconfirmed result.

All nine imported hashes are reserved from the model-written weekly planner as soon as the migration exists, including the interval between upload and preparing the release. The eight shorts belong to the exact organic queue; the master remains available only for the website and its separately reviewed fixed paid flight. Other queued posts are not deleted or modified. Pausing the Social Media Manager holds the exact release. Existing automatic approval settings are preserved and rechecked where the existing pipeline uses them.

## Content

Every accompanying caption names home health, hospice, skilled nursing, personal care homes and assisted living. Episodes 02 and 05 identify their Pennsylvania Penn report examples. Synthetic workflow labels remain in the approved videos. Instagram copy points to the website shown in the video; it does not invent a verified bio link. The source videos, original audio and report values are unchanged.

Only approved final media is used. Raw report PDFs, signed-in screenshots, source SVGs, quality records and editable packages are not published by this workflow. It creates no paid campaign and changes no audience or budget.

## Verification

Focused Node and UI tests exercise exact selections, current text checks, authenticated API boundaries, product-specific identity, unverified destination refusal, normal owner decisions, paused releases, changed destination bindings and preserved automatic trust checks. The pgTAP suite checks real privilege boundaries before its isolated rolled-back fixtures exercise file-byte substitution, exact input binding, duplicate preparation, uncertain attempts, long scheduling holds and expiry. Full schema execution is gated by the isolated CI database job.
