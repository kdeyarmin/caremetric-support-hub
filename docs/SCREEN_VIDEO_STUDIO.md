# Screen Video Studio — private rollout

The Creative Director screen studio captures a browser tab with explicit browser permission, imports MP4/WebM, or requests an operator-reviewed automatic demo. It trims a 6–54 second source segment, fits or crops it using a selected zoom/focal point, renders branded opening and closing cards, adds user-supplied captions and optionally synchronizes ElevenLabs speech. Output is MP4 in 1920x1080, 1080x1080, 1080x1350 or 1080x1920. Original audio is discarded. Manual captures stop at 60 seconds or 30 MiB. Preview rendering does not create an approved library asset or publish anything. The owner must review the entire preview and separately approve an upload through the existing library form.

## Enablement

- Leave HUB_SCREEN_STUDIO_ENABLED unset until isolated acceptance passes. Set to true only on the authorized Hub service after review. Manual tab recording/import remains available in a compatible desktop browser; server editing requires the flag.
- The screen editor uses the current Intel or CareBase brand kit. FFmpeg must be available on the Hub host.
- Optional narration uses the existing server-side HUB_ELEVENLABS_API_KEY and HUB_ELEVENLABS_VOICE_ID. Do not supply protected information in narration text. Actual footage never goes to ElevenLabs. Rendering a narrated preview uses provider credits, even if discarded.
- Provision automatic recording separately. Do not install a browser or demo credentials into the production Hub web service. On a dedicated unprivileged worker install a reviewed, pinned Playwright release with its matching Chromium and system dependencies. Chromium sandbox support is mandatory. Build the separate worker image from the repository root with `docker build -f workers/screen-capture/Dockerfile .`; its entrypoint is `node start.mjs` in the isolated worker package, not the Hub web server.
- Set SCREEN_SYNTHETIC_ONLY=true, SCREEN_DEMO_RECIPE_FILE to an operator-owned reviewed JSON file, SCREEN_WORKER_TOKEN to a strong random separate secret, PORT to the private listener port, and SCREEN_WORKER_BIND to the private interface if necessary. Optionally set SCREEN_DEMO_STORAGE_STATE to a protected, short-lived demo-only Playwright state file. Never commit these files or secrets. In the Hub set HUB_SCREEN_WORKER_ORIGIN to the worker's private origin and HUB_SCREEN_WORKER_TOKEN to the matching secret.
- Keep the worker and demo service on a segregated network, with egress limited to the demo service and no production database or API credentials. Never expose the worker publicly. Use a disposable data store and only synthetic records. Do not reuse customer or clinical sessions. Browser request interception is defense in depth, not a network sandbox.
- Each worker currently targets one exact private demo origin. An application must provide a visible synthetic-only marker and reviewed routes, headings and optional click/fill actions before recording is enabled. The worker refuses redirects, external requests, WebSockets and non-allowlisted POSTs. Reviewed Intel market steps may specify a separate `query` object containing only bounded `state`, `county`, `report`, `setting`, `view` or `tab` selectors; the exact path and query must still match before and after every action. Do not put a query string directly in `path`. A CareBase-only worker may explicitly allow the reviewed read RPCs `/rest/v1/rpc/get_product_module_access`, `/rest/v1/rpc/get_resident_list_summary`, `/rest/v1/rpc/get_my_mfa_policy`, `/rest/v1/rpc/get_my_mfa_status`, `/rest/v1/rpc/identity_assurance_is_current`, and `/rest/v1/rpc/get_current_idle_session_lock`. These are actual read-only application and session-security checks, not a general Supabase POST allowance; authentication, MFA, locks and RLS remain enforced by the real isolated service. Its disposable backend must be exposed to the demo browser through the same isolated origin, with a pre-created synthetic-only session and writes refused by the gateway. Use same-origin fixture assets. A demo login must be completed outside the recorded session, using synthetic credentials only.

## Example recipe format (illustrative, not validated against a deployed app)

```json
{
  "origin": "http://127.0.0.1:3000",
  "syntheticOnly": true,
  "marker": "Synthetic demo",
  "recipes": [
    {
      "id": "intel-dashboard",
      "label": "Intel dashboard tour",
      "product": "caremetric-intel",
      "steps": [
        {"path": "/Dashboard", "heading": "Dashboard", "holdMs": 6000}
      ]
    }
  ],
  "readPostPaths": []
}
```

The deployment operator must confirm the exact visible labels and fixture behavior; the example alone is not a production-ready recording recipe. Add individual reviewed recipe steps for features, search results and reports as the synthetic demo app supports them. The capture supports fixed operator-reviewed steps, not arbitrary agent actions or autonomous clicks on live accounts.

## Acceptance checklist

1. Run the full Support Hub CI and independent review on the exact release head. Run the screen editor, worker, and UI tests.
2. Run a real Playwright recording against the isolated synthetic app, including the visible marker, expected headings, and safe navigation/actions. Verify network isolation, restricted recipe access, cancellation and cleanup.
3. Preview a manual browser-tab recording and import, including a rejected non-tab capture. Check trim, zoom, all four output dimensions, branding, captions, audio synchronization and file limits using synthetic video. No real data.
4. If narration is configured, authorize a bounded paid smoke test explicitly. Otherwise exercise silent rendering and mocked narration.
5. View every frame for identifiers, credentials, patient data, misleading claims, clipped text and audio problems. Automated copy checks do not detect PHI in footage. Verify a private preview is not present in the library until the owner explicitly adds it.
6. Verify existing creative library approval and publication safeguards are unchanged. Do not publish or spend on ads during acceptance.
7. Enable production flags only after acceptance. Additional applications require separately verified brand/product support and demo recipes. Longer videos, multi-scene timelines and automatic AI-selected focal points are outside this version.
