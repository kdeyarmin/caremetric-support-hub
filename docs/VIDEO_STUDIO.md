# CareMetric Video Studio: narrated and hybrid production

The existing Creative Director remains the production workspace at /admin/creative. This change extends the existing branded renderer rather than introducing another library or publication path.

## Choose a production mode

Settings → Creative → How videos are made:

- **Made by the Hub (no paid narration)**: unchanged local render path, with licensed bundled music if present.
- **HeyGen presenter videos**: existing behavior; requires the existing avatar and voice in the product's brand kit and its API key.
- **Hub videos with ElevenLabs narration**: the existing scene renderer, plus one timed speech request and local AAC/MP4 encoding.
- **Hybrid**: six-second bumpers remain internal; other video slots use narrated Hub videos, except longer proof pieces (30 or 45–60 seconds) with a configured HeyGen avatar and voice, which use HeyGen.

New modes are opt-in; the default and existing setting values are unchanged. The current Creative Director supports CareMetric Intel and CareBase. Other products need verified brand kits, fact catalogs and governed audience/placement support before expanding the production scope.

## Setup (owner action)

1. Keep the existing HeyGen subscription and key if desired.
2. Use an ElevenLabs account/plan and voice licensed for the intended commercial usage. In Railway's server-only environment set HUB_ELEVENLABS_API_KEY (restricted text-to-speech credential) and HUB_ELEVENLABS_VOICE_ID (licensed voice). Do not put either in browser settings or commit them. No credentials are provisioned by this release.
3. Review the daily render cap and provider account credit limits before enabling either new mode. Start with a small cap and a single short demo brief. There is no separate hard dollar budget in this change.
4. Select narrated or hybrid in Settings → Creative. Draft a video in Creative Director using a current fact sheet and a screenshot attested free of personal data. All existing copy, fact, platform, branding and screenshot checks continue to apply.
5. Listen to the final video; verify pronunciation, captions, readable UI, CTA and placement. New narrated and hybrid presenter renders carry a warning and need explicit asset approval before they enter the existing approved library. Publishing and ad spend still follow the existing governance.
6. To stop new paid narration, select the previous mode or turn off Creative Director. Previously submitted HeyGen jobs can still be collected when the existing key remains configured and the Creative Director is running.

## Implementation and limits

- ElevenLabs Flash v2.5 timestamped speech, PCM 24 kHz, then AAC in local FFmpeg. The only external payload is the already checked marketing script. No screenshot, credential, customer message or patient data is sent.
- Scene-level alignment uses the original character timestamps. Missing, altered, malformed or overly long narration fails instead of cutting words or silently returning a muted video. A small speed correction is allowed; captions and scene boundaries follow it. Optional licensed music is mixed quietly underneath. Render files are cleaned up.
- One speech request per claimed asset, bounded by the existing render cap and a 650-character limit. The claim attempt counter prevents repeat narration requests after a crash or interrupted attempt; a failed attempt requires a new brief. Existing HeyGen-only behavior is retained.
- The existing AI usage ledger records completed/failed ElevenLabs calls, not quoted dollar costs or actual billed credits. The approved-asset library and existing attribution/creative performance reporting remain unchanged. Exact cost reconciliation and cross-provider cost-per-trial comparison are follow-up work.
- This release uses the existing placement formats, video lengths, screenshot library and compliance checks. It does not record interactive browser sessions, add new video placements, integrate AI Studios/Creatify, or alter the shared learning/course publishing runtime. Those require separate acceptance and provider configuration.
- Verify the mocked adapter tests, real FFmpeg synthetic-audio test, existing Creative Director tests and complete application CI before deployment. A live provider smoke test and side-by-side visual/audio review are required before enabling the new modes. Never send live customer data or use an unlicensed voice during acceptance.

Provider reference: https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps
