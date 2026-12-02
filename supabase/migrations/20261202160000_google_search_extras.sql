-- Google search campaigns, after the review of Intel's ads (owner direction 2026-12-02, "fix everything"): Settings → Paid ads →
-- "Most to pay for one click" sets the bid limit of every new search campaign (Maximize clicks bid without one in November, at about
-- $9 a click), and "Call button on search ads" adds the product's published phone number as a call button, beside the sitelinks and
-- callouts every new campaign now carries (server/agents/ads/google.mjs `searchAssets`).
insert into private.hub_settings (key, kind) values ('ads.google_max_cpc_cents', 'number'), ('ads.google_call_button', 'flag') on conflict (key) do nothing;
