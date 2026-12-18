# Settings

Everything the Hub uses that is **not a secret** is a setting you change in the Hub: **Administration → Settings**
(`/admin/settings`). Turn a feature on or off, or type an address, account id or limit, and press Save. The Hub server
reads settings every 30 seconds (and at once after you save), so a change applies within a minute with nothing to
redeploy. Every change is recorded in the audit trail.

Most **secrets** (API keys and signing keys) and the service's own wiring stay in Railway. Meta and LinkedIn have guided connection
cards under **Social media**: enter account details and masked tokens together, then **Save and check**. Their tokens are encrypted
in separate private storage and never returned by Settings. See [Social media](SOCIAL_MEDIA.md#secure-connection-storage-deployment-and-recovery)
for deployment and recovery. Integration setup on the Control center (`/admin`) shows credential presence only.

## Moving off the Railway variables

1. Apply `supabase/migrations/20261109150000_hub_settings.sql`, then
   `supabase/migrations/20261109150100_hub_settings_contract.sql`.
2. Deploy. On its first start the Hub copies the value of every Railway variable a setting replaced into that setting,
   once, and only into settings nobody has saved yet. The deploy log lists what was copied, any value it could not use
   (for example an owner email that is not an address), and every variable that can now be deleted.
3. Open Settings and check the values. A copied value says "Copied in from the Railway variable …".
4. Delete the variables the log listed from the Hub service in Railway. The Settings page also says, beside each
   setting, when its old variable is still set ("… is still set in Railway but is no longer read: you can delete it").

Until the migration is applied, the Hub keeps reading the Railway variables exactly as before and the Settings page is
read-only, so the server can be deployed first. After the copy, a variable is never read again: changing it in Railway
does nothing. A setting you saved, or cleared back to its default, is never overwritten by a later copy.

## Settings and the variables they replaced

| Settings group | Setting | Replaced |
| --- | --- | --- |
| AI team | Run the AI team | `HUB_AGENTS_ENABLED` |
| AI team | Let agents send customer messages to the AI | `HUB_AGENTS_CUSTOMER_TEXT_TO_AI` |
| AI team | Your email for alerts and the daily summary | `HUB_OWNER_EMAIL` |
| Customer support | Website chat | `HUB_CHAT_ENABLED` |
| Customer support | AI answers on new support cases | `HUB_AI_AUTOMATION_ENABLED` |
| Customer support | AI answer quality | `HUB_AI_DRAFT_TIER` |
| Customer support | Follow up after (hours) | `HUB_AI_FOLLOW_UP_DELAY_HOURS` |
| Customer support | Remind me about unanswered messages after (hours) | none: a setting from the start (default 8) |
| Email | Support sender | `HUB_SUPPORT_FROM_EMAIL` |
| Email | Reply-To | `HUB_SUPPORT_REPLY_TO` |
| Email | Mailing address in email footers | `HUB_BULK_EMAIL_POSTAL_ADDRESS` |
| Email | Growth email sender | `HUB_GROWTH_FROM_EMAIL` |
| Email | Growth email display name | `HUB_GROWTH_FROM_NAME` |
| Email | Email service (SendGrid or Amazon SES) | none: a setting from the start |
| Email | Growth email service | none: a setting from the start |
| Email | Amazon SES region | none: a setting from the start |
| Email | Amazon SES configuration set | none: a setting from the start |
| Email | Amazon SES events topic | none: a setting from the start |
| Text messages | Twilio Messaging Service SID | `HUB_TWILIO_MESSAGING_SERVICE_SID` |
| Text messages | Twilio sending number | `HUB_TWILIO_FROM_NUMBER` |
| Customer growth | Send growth email | `HUB_GROWTH_SEND_ENABLED` |
| Customer growth | Most cold emails a day | none: a setting from the start |
| Customer growth | Hub cold email to prospects (off: Instantly sends all cold email; website leads still get their follow-up) | none: a setting from the start |
| Customer growth | Most people to email at one organization | none: a setting from the start (three, the contact included, until you save a number; [Customer growth](CUSTOMER_GROWTH.md#several-decision-makers-at-one-organization)) |
| Billing | Customers can buy subscriptions | `HUB_CUSTOMER_PURCHASING_ENABLED` |
| Billing | Keep Stripe in step with Intel's prices | `HUB_APP_CATALOG_SYNC` (`off` meant switched off) |
| Billing | Intel price catalog address (empty: Intel's live prices; staging only) | `INTEL_CATALOG_URL` |
| Billing | Stripe customer portal configuration | `STRIPE_PORTAL_CONFIGURATION_ID` |
| Social media | Facebook Page id | `HUB_META_PAGE_ID` |
| Social media | Instagram account id | `HUB_META_INSTAGRAM_ID` |
| Social media | Meta ad account id | `HUB_META_AD_ACCOUNT_ID` |
| Social media | Meta Graph API version | `HUB_META_GRAPH_VERSION` |
| Social media | LinkedIn Company Page id | `HUB_LINKEDIN_ORGANIZATION_ID` |
| Social media | LinkedIn ad account id | `HUB_LINKEDIN_AD_ACCOUNT_ID` |
| Social media | LinkedIn app client id | `HUB_LINKEDIN_CLIENT_ID` |
| Social media | LinkedIn advertising app client id | `HUB_LINKEDIN_ADS_CLIENT_ID` |
| Social media | LinkedIn API version | `HUB_LINKEDIN_API_VERSION` |
| Paid ads | Microsoft Advertising app client ID | `HUB_MSADS_CLIENT_ID` |
| Paid ads | Microsoft Advertising customer ID | `HUB_MSADS_CUSTOMER_ID` |
| Social media | LinkedIn API tier (Development or Standard) | none: a setting from the start ([Social media](SOCIAL_MEDIA.md#linkedins-development-and-standard-tiers)) |
| Social media | Approved brand images (one per line) | `HUB_SOCIAL_IMAGE_URLS` |
| Social media | Target cost per lead or sign-up (dollars) | `HUB_SOCIAL_TARGET_COST_PER_RESULT_CENTS` |
| Social media | Most any ad may spend per day (dollars) | `HUB_SOCIAL_AD_MAX_DAILY_BUDGET_CENTS` |
| Search | Search Console properties (one per line) | `HUB_SEARCH_CONSOLE_SITES` |
| Website analytics | Read Intel website sessions | none: a setting from the start |
| Website analytics | CareBase Google Analytics property ID | none: a setting from the start |
| Website analytics | Intel Google Analytics property ID | none: a setting from the start |
| Creative | Turn on the Creative Director | none: a setting from the start |
| Creative | Most renders a day | none: a setting from the start |
| Creative | How videos are made | none: a setting from the start |
| Course distribution | Allow legacy opt-in distribution | `HUB_LEGACY_DISTRIBUTION_OPT_IN` |
| Course distribution | Lesson video import hosts (one per line; empty: HeyGen's) | `HUB_MEDIA_IMPORT_HOSTS` (comma separated) |

Customer invitations (Billing → Invite a customer, owner request 2026-11-19; [Customer invitations](CUSTOMER_INVITATIONS.md)), all settings from
the start:

| Settings group | Setting | What it does |
| --- | --- | --- |
| Billing | CareBase sign-up address for invitations | Where an invited CareBase customer creates their sign-in once their plan is active (default `https://cmcarebase.com/signup`). The Hub adds `?hub_invite=…` |
| Billing | Breathe sign-up address for invitations | The same for Breathe (default `https://cmbreathe.com/breathe/signup`) |
| Billing | CareMetric Intel sign-up address for invitations | The same for Intel (default `https://www.caremetricintel.com/login?signup=true`, Intel's sign-up) |
| Billing | Invitations last | How many days an invitation link can be accepted, 1 to 90 (default 30). Sending it again starts a new period |

The end-of-day summary (owner decision 2026-11-18: one email a day instead of a stream of updates;
[AI_TEAM.md](AI_TEAM.md#the-end-of-day-summary) says what is held and what still comes at once):

| Settings group | Setting | What it does |
| --- | --- | --- |
| AI team | One end-of-day summary | One email a day with what needs your decision, what the team did, what came in and what went out, and where each state launch stands. New customer and prospect messages, approval requests, reports and news wait for it, and it replaces the morning brief. Urgent customer messages, a lead still unanswered after hours, anything only you can fix, and the Monday scorecard still reach you at once. Nothing is held while the Chief of Staff is paused (**on** by default) |
| AI team | Summary time | The hour the summary is sent, Eastern, 12 to 23 on a 24-hour clock (default 17, 5 PM). Each summary covers the 24 hours since the one before |
| AI team | Email new messages and approvals right away | Each new customer or prospect message, and each batch of work waiting for your approval (the week's posts, new creative, ad changes, prospect emails), is emailed as soon as it arrives instead of only in the summary (off by default) |

Settings added with the AI workforce build-out (2026-11-13), all settings from the start and all off or empty until you choose
([AI_WORKFORCE_REVIEW_2026-11-13.md](AI_WORKFORCE_REVIEW_2026-11-13.md) has the order to turn them on):

| Settings group | Setting | What it does |
| --- | --- | --- |
| AI team | Tasks at once | How many agent tasks run side by side (default 3) |
| AI team | Most the AI team may spend a month | All agents' AI spend over a calendar month, Eastern time ($300 by default, $10 to $10,000); notices at 80% and at the ceiling |
| AI team | Days before an idle agent is flagged | When the morning brief names a quiet agent (default 3; a weekly schedule waits 8 days) |
| AI team | Send the support acknowledgment on its own | The Support Concierge sends its standard "we have your message" reply to a person who writes by email or chat without waiting for your approval, once support answers are handed over (off by default) |
| AI team | Name the week's binding constraint | Each Monday the Chief of Staff names the one stage of the Intel funnel holding the rest back, with one move; the scorecard opens with it (off by default; added 2026-11-17) |
| AI team | Write articles about the roster's counties | The Content Marketer's topics include the counties with the most roster agencies: what an agency there should look at in its market, linking to Intel's county and market reports, with no figures (off by default; added 2026-11-17, stage 6) |
| AI team | Your other email addresses | Any other address you sign up or test with, one per line (empty by default). Trials, county reports and form messages from these, or from any of your addresses with a +tag, count as your own tests, never as leads or in the growth figures. Since 2026-12-06 (`20261206130000_owner_test_addresses.sql`) |
| Customer growth | Find prospects from the Medicare roster; States to prospect in; Most roster agencies to look up a day | Prospecting from Intel's roster of home health agencies and hospices |
| Customer growth | Most web prospects to match a day | Agencies found on the web matched to their Medicare record, so each gets its own market report (default 40; needs the roster switch) |
| Customer growth | Confirm websites for the LinkedIn company lists; Markets to confirm websites for; States to confirm websites in; Most audience look-ups a day; Most audience look-ups a month; Most Hunter searches a month for the lists; Keep looking up a market with a low yield | Websites for the LinkedIn company lists alone, from Intel's company directory: nobody found becomes a prospect or gets an email (off by default; [Customer growth](CUSTOMER_GROWTH.md#websites-for-the-linkedin-company-lists)) |
| Customer growth | Follow up website leads by email | County report, contact and savings-model leads get a two-email follow-up, after your approval. Your own submissions (your alert address or any CareMetric address) are tests and are never followed up |
| Customer growth | Days before asking again | When a "not now" or a silent prospect is asked once more (at least 30) |
| Customer growth | Win-back and cancellation emails | The Account Manager proposes, for your approval, one email when a trial ends unpaid and one when a plan is set to cancel |
| Customer growth | Finding people's addresses; Most address checks a day | Named decision-makers from the CMS owners file, the NPI registry and their own websites; an address they publish, or one their mail server confirms; every address waits for your review until you hand "Named people's email addresses" over on the AI team page |
| Customer growth | Learn which agencies opened their report | Reads from Intel which market report links were opened (agency and time only), alerts you on an agency's first open, and shapes its second email ([Customer growth](CUSTOMER_GROWTH.md#which-agencies-opened-their-market-report)) |
| Customer growth | County report attribution | Records a hidden reference for each Instantly lead and reads county-report opens from Intel, then shows trials and paid subscriptions by campaign on Customer growth. No Instantly campaign is changed; the state launch task signs each lead's report link with its reference (off by default) |
| Customer growth | Send your own email sequences | Sends the sequences you approve on Growth → Your own sequences: your words, plain text, from the growth sender in your name, on weekdays in the morning window; a reply, bounce or "no thanks" stops that person ([Your own email sequences](OWNER_SEQUENCES.md)) |
| Customer growth | Build your next sequence batch | Weekly, the Marketing Manager builds your next Pennsylvania batch itself and queues it in your name: any agency it never emailed, smaller ones first, each with an owner or administrator whose address it confirmed ([The AI team builds the next batch](OWNER_SEQUENCES.md#the-ai-team-builds-the-next-batch)) |
| Customer growth | Agencies in each batch | How many agencies each weekly batch holds (1 to 30, default 8); fewer than three ready and it waits a week |
| Customer growth | Approve the batches the AI team builds | On: a batch the Marketing Manager builds is approved once prepared and sends on its dates. Off: it waits for you on Growth → Your own sequences |
| Customer growth | Find owners' addresses with Hunter | For the agencies your next batch would take but for an address, the Marketing Manager asks Hunter for the owner's or administrator's work address, once in 180 days; used for your batches, never by its own cold email ([Finding the owners' addresses with Hunter](OWNER_SEQUENCES.md#finding-the-owners-addresses-with-hunter)) |
| Customer growth | Most Hunter lookups a day | Hunter lookups per Eastern day (0 to 100, default 5); Hunter charges a credit only when it finds an address |
| Customer growth | Build state launches in Instantly; Instantly mailboxes for state launches; Most emails a day from each Instantly mailbox | When you choose a state on State launches, the Marketing Manager builds its draft Instantly campaigns, sent from these mailboxes (default: the four Google mailboxes bought on November 28) at most this many a day each (default 30), after you click Launch ([STATE_LAUNCHES.md](STATE_LAUNCHES.md)) |
| Customer growth | States Instantly sends to | Your weekly sequence batches, and Hunter's lookups for them, stop for these states (default PA) |
| Customer growth | Days a mailbox warms up before Launch | State launches marks a state ready to launch only once every sending mailbox has warmed up this long in Instantly (default 14) with a warm-up health of 90 or more; until then Launch asks you to confirm ([STATE_LAUNCHES.md](STATE_LAUNCHES.md)) |
| Customer growth | Your local counties; Most Hunter searches for one state; Look up websites for facilities already gathered | Nursing homes in these counties get the local email without "Dr." (default Cambria and the seven around it). Hunter searches one state may use (default 400); a search that returns another business does not spend it. Raise it one step at a time, and only while bounces stay under Pause cold email at this bounce rate. The website pass, on by default, looks up sites for facilities already gathered that had none accepted, whose site named nobody who decides, and for chain buildings that were left out, then asks Hunter only about a confirmed domain |
| Customer growth | Fewest beds for a home to be looked up | An assisted living or personal care home with fewer licensed beds, or whose state publishes no bed count, is left out of a state launch (default 40; 0 looks up every home) ([STATE_LAUNCHES.md](STATE_LAUNCHES.md#assisted-living-and-personal-care-homes)) |
| Customer growth | Most Instantly email lookups a month | Where Hunter places no one at a facility, the Hub asks Instantly's people search and looks up one work address; at most this many lookups from the 1st of each month, Eastern time (default 300; 0 turns it off). Each address found uses an Instantly credit ([STATE_LAUNCHES.md](STATE_LAUNCHES.md#instantlys-people-search)) |
| Customer growth | Build the next state on its own; States to build next | While the switch is on (the default) and no state is open on State launches, the Marketing Manager builds the first listed state that never had a launch and that Intel has verified, as if you had chosen it; nothing is sent until you click Launch. The list defaults to Texas, Florida, California, New York, Ohio, Michigan, North Carolina, Georgia, Illinois, Tennessee (Intel's rollout order); clearing it restores that order. Off: you choose each state |
| Customer growth | Tell Instantly about opt-outs | On by default. Every five minutes the Hub adds to Instantly's blocklist each address that unsubscribed, complained or bounced through any Hub email, each business on the do-not-contact list and each "no thanks" Instantly reported, so that person stops getting email in every Instantly campaign, Pennsylvania's built by hand included. It runs whether or not the AI team runs. Off: Instantly keeps sending to them ([STATE_LAUNCHES.md](STATE_LAUNCHES.md#opt-outs-reach-instantly)) |
| Customer growth | Hold Instantly recipients on Microsoft; Instantly list for recipients on Microsoft | On by default. Every five minutes the Hub moves the people Instantly marks as on Microsoft, who still have email to come and never replied, out of the state launch campaigns into this Instantly lead list, because your Google mailboxes land in Outlook's junk. Each keeps their details, so they can go back into a campaign later. The list defaults to the one made on December 11, 2026. Off: they stay in the campaigns ([STATE_LAUNCHES.md](STATE_LAUNCHES.md#people-on-microsoft-are-held)) |
| Customer growth | Answer Instantly replies with the AI team | On by default. The Sales Executive answers every reply to a state launch's Instantly campaign, Pennsylvania's included: a "yes" gets the county report, a "no thanks" goes on the do-not-contact list, and any other reply gets a checked answer sent from the same mailbox (on its own once AI team → Cold email replies is automatic). Off: you answer in Instantly's Unibox ([STATE_LAUNCHES.md](STATE_LAUNCHES.md)) |
| Customer growth | Track opens in Instantly campaigns | Off by default, and off is recommended: the tracking image can send cold email to spam, most of all at Outlook. On: state launch campaigns, new ones and the ones already built, record when an email is opened. The count is approximate, because Apple Mail and spam filters can open mail on their own. Links are not tracked; nothing else on a campaign changes ([STATE_LAUNCHES.md](STATE_LAUNCHES.md)) |
| Customer growth | Write an account brief before the first email; Most account briefs a day; Most to spend on one account brief | A brief per Intel agency from Intel's data, its county's figures for its own setting and dated web triggers, written on the top model ([Customer growth](CUSTOMER_GROWTH.md#an-account-brief-before-the-first-email-written-and-reviewed-on-the-top-model)) |
| Customer growth | Have a reader review each first email | A second read of each first email as its reader would read it, scored 1 to 5, with one rewrite below 4. (Every email is written on Claude Opus 5.5 since December 2, 2026, so "Write first emails on the top model" is retired; see below.) |
| Customer growth | Send to the best prospects first | The day's cold emails go to the most promising prospects first; an email over the cap waits for the next day; an opened report brings its follow-up forward ([review](AI_WORKFORCE_REVIEW_2026-11-17.md)) |
| Customer growth | Send cold email from this hour; Send cold email until this hour | Eastern weekday hours for cold email (empty: any time); outside them it waits for the next opening |
| Customer growth | Spread the day's cold emails over the send hours | Off: the day's cold emails go as the hours open. On: each waits until the day's last one is the send hours divided by the day's number old (needs both send hours) |
| Customer growth | Follow up when a prospect who replied goes quiet | At most two short follow-ups after a reply that was not answered by the prospect again |
| Customer growth | Give the Sales Executive the account brief | Replies to prospects are drafted with the brief's writer part, the email that was answered and whether the report was opened |
| Customer growth | Search the web for roster agencies not found; Most agencies to search the web for a day; Most to spend on one website search | A web search proposes sites for roster agencies the name and phone searches missed; only a site the usual checks confirm is used ([review](AI_WORKFORCE_REVIEW_2026-11-17.md), stage 3) |
| Customer growth | Run a live writing evaluation each Monday | Twelve made-up Intel agencies written to on the real writer and scored by the reader; reported in the Monday scorecard, never holds up sending |
| Customer growth | Check an address before the first email | Off, Check or Strict: the business's mail server is asked whether a mailbox exists before the first cold email to it, and one that does not is never written to; Strict also holds for review an address nobody answered for and a shared address (info@) nobody confirmed ([Customer growth](CUSTOMER_GROWTH.md#checking-an-address-before-the-first-email-and-the-bounce-guard)) |
| Customer growth | Pause cold email at this bounce rate | Cold email waits for you to resume it on Growth when two or more of the last seven days' cold emails bounced for good above this percent (counted against at least 20) or one is marked as spam; a sending Instantly campaign whose last seven days are over it is paused in Instantly and you are told ([State launches](STATE_LAUNCHES.md#bounces-pause-an-instantly-campaign)) (empty: off) |
| Customer growth | Research prospects with web search; Most prospects to research a day; Most to spend researching one prospect | Deeper research within a cost ceiling |
| Customer growth | Write from what is working | Drafts use the weekly memo you approve on Growth, or each new memo at once after you hand "Learning memo" over on the AI team page |
| Creative | Have a model look at each image before you see it; Least score from the image review | A model reads each finished ad image as a person in a feed would: cut-off, overlapping, unreadable or garbled text or a wrong figure is never shown to you, and an image below the least score (1 to 5) comes with a warning ([Creative Director](CREATIVE_DIRECTOR.md#the-image-review-2026-11-16)) |
| Creative | Weeks of creative to keep ready | While approved, unused feed images cover this many weeks of a platform's planned posts (0 to 8, default 2), the Creative Director opens no new brief for the week's posts; ads are always made ([Creative Director](CREATIVE_DIRECTOR.md#enough-creative-ready-2026-12-10)) |
| Social media | Post about new CMS data and observances | The weekly plan may write one post about a new release or an observance |
| Social media | Write posts for my LinkedIn profile; Posts for my profile a week | Posts in your voice, each approved by you until you hand "Founder posts" over on the AI team page |
| Social media | Read and answer comments on ads | Comments on running Meta ads are read and handled like a post's: an interested or pricing one is recorded and you are told, and replies follow the replies step (off by default; LinkedIn ad comments are not read; added 2026-11-17, stage 6) |
| Paid ads | Most to spend on new campaigns a month | New LinkedIn, Meta and Google search campaigns are proposed only while it is set (Intel's send people to its free county report); after you hand "Ad campaign launch" over, the campaigns that start on their own share it and never pass it together |
| Paid ads | Run each month's campaign as a short flight | The month's number spent in one campaign over about this many days (3 to 30), never below the platform's least daily budget, ending on its own; empty spreads each campaign a thirtieth a day ([Social media](SOCIAL_MEDIA.md#new-campaigns-launched-on-their-own-2026-11-15)) |
| Paid ads | Meta retargeting audience; Meta Pixel (dataset) id; LinkedIn conversion rule id; Intel LinkedIn conversion rule id; Google Ads conversion action id | Where new Meta campaigns aim and where leads are reported. The Intel rule is used while Intel LinkedIn ad account and Company Page is set; the other LinkedIn rule is used when that is empty (Google: a click-import conversion action, [Social media](SOCIAL_MEDIA.md#new-campaigns-launched-on-their-own-2026-11-15)) |
| Paid ads | Report leads to the ad platforms | Lead reports to the platform whose ad was clicked: a hashed email and the click ID to Meta and LinkedIn, the click ID alone to Google |
| Paid ads | Google Ads customer id; Google Ads manager account id; Google Ads OAuth client id; Google Ads API version | The Google Ads API |
| Paid ads | Bid on competitor names | Competitor names as search keywords only, never in ad text |
| Paid ads | Most to pay for one click | The bid limit of new Google search campaigns (Maximize clicks): empty is $8.00, 0 is no limit. A campaign gets the lower of the limit its proposal showed and the one set when it is created |
| Paid ads | Platforms to advertise on | The platforms a month's new campaigns may be planned on, one per line: google, linkedin, meta (default: google and linkedin; campaigns already running are not changed) |
| Paid ads | Call button on search ads | The product's published phone number as a call button on new Google search campaigns, beside the sitelinks and callouts every one carries ([Social media](SOCIAL_MEDIA.md#new-campaigns-launched-on-their-own-2026-11-15)) |

`HUB_BULK_EMAIL_FROM` and `HUB_BOOKING_URL` are no longer used at all (CareMetric offers no demos, calls or meetings), nor is
`HUB_APOLLO_API_KEY` (the Hub finds people and their addresses itself), `ZEROBOUNCE_API_KEY` or `BOUNCER_API_KEY` (the Hub asks no
address verification service, owner decision 2026-11-28); the Hub warns at start while any of them is set. Delete them.

**Retired settings.** "Test a short first email" (Customer growth) left the Settings page on 2026-11-17: every first email built around
a market report has one form now, a short opening and the email's own sections ([Customer growth](CUSTOMER_GROWTH.md#each-agencys-own-market-report)). Its row stays in the database,
because the release gate that created it checks for it, and nothing reads it (`retiredSettings` in `server/hub-settings.mjs`).
"County snapshots a week" (Creative) left it on 2026-11-20: an image that names one county was shown in campaigns and posts that reach
the roster's whole states, and no marketing names one county unless it is shown only in that county (owner decision). Its row stays for
the same reason ([Creative Director](CREATIVE_DIRECTOR.md#county-snapshots-2026-11-13)).
"Ask a verification service when a mail server won't answer" and "Most verification service checks a day" (Customer growth) left it on
2026-11-28: the Hub no longer asks ZeroBounce or Bouncer about an address, only the business's own mail server (owner decision). Their
rows stay for the same reason, and nothing reads them.
"Write first emails on the top model" (Customer growth) left it on 2026-12-02: every email the team writes, the first one included, is
written on Claude Opus 5.5 at high effort, so there was nothing left to choose
([AI workforce review](AI_WORKFORCE_REVIEW_2026-12-02.md)). Its row stays for the same reason, and nothing reads it.
"Intel first-year introductory rates" (Billing) left it on 2026-12-13: Intel's prices are permanent (owner direction 2026-12-08), and
once Hub #454 stopped loading the first-year rates, the switch, on in production since 2026-11-30, refused every new Intel trial and
Intel checkout (503 "Intel introductory pricing is not ready"). The Hub no longer gives the offer to a new subscription; a
subscription that already carries it keeps its agreement. Its row stays for the same reason, and nothing reads it. Delete the Railway
variable `INTEL_FIXED_INTRO_ENABLED` if it is set: the Hub warns at start while it is.

**AI answer quality** (Customer support), when you have not chosen: support reply drafts are written on Claude Opus 5.5 ("Best quality")
since 2026-12-02. "Standard" writes them on Claude Sonnet 5.5, which is faster and costs less.

**Growth email display name**, when empty: a founder-signed email to a prospect arrives from "Kevin Deyarmin, CareMetric", and
every other growth email from "CareMetric". A name set there is used for all of them.

## What stays in Railway

Secrets, which are never shown on screen or stored in the database:

- `ANTHROPIC_API_KEY`
- `HUB_TELNYX_API_KEY`
- `HUB_TWILIO_AUTH_TOKEN`, `HUB_TWILIO_ACCOUNT_SID`
- `HUB_SENDGRID_API_KEY`, `HUB_SENDGRID_INBOUND_PUBLIC_KEY`, `HUB_SENDGRID_EVENT_PUBLIC_KEY`
- `HUB_SES_ACCESS_KEY_ID`, `HUB_SES_SECRET_ACCESS_KEY` (Amazon SES sending key, [AMAZON_SES.md](AMAZON_SES.md))
- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`
- `HUB_GROWTH_SIGNING_KEY`, `HUB_GROWTH_SEARCH_API_KEY`, `HUB_GROWTH_CAREBASE_EVENT_KEY`, `HUB_GROWTH_INTEL_EVENT_KEY`
- `HUNTER_API_KEY` (Settings → Customer growth → Find owners' addresses with Hunter, the roster's website search when Brave finds no confirmed site, and the people of each state launch)
- `INSTANTLY_API_KEY` (an Instantly API key with all scopes, from Instantly's Settings → Integrations: state launches build and start their campaigns with it, and the AI team reads and answers their replies with it, [STATE_LAUNCHES.md](STATE_LAUNCHES.md)). Instantly's webhook key is made from `HUB_GROWTH_SIGNING_KEY`, so it needs no variable of its own.
- `HUB_LEAD_SECRET_CAREBASE`, `HUB_LEAD_SECRET_INTEL`, `HUB_LEAD_SECRET_ADVISORS`
- `HUB_SOCIAL_CREDENTIALS_KEY` (server encryption key for the Meta, LinkedIn and Microsoft Advertising connection cards)
- `HUB_MSADS_CLIENT_SECRET` (optional: only for a Microsoft app registration whose redirect is on the Web platform; a "Mobile and desktop" redirect needs none). `HUB_MSADS_REFRESH_TOKEN` and `HUB_MSADS_DEVELOPER_TOKEN` are legacy fallbacks, read only while Microsoft Advertising is not connected on Settings → Paid ads
- `HUB_META_ACCESS_TOKEN` (legacy fallback until the Meta card is first saved)
- `HUB_LINKEDIN_ACCESS_TOKEN`, `HUB_LINKEDIN_REFRESH_TOKEN`, `HUB_LINKEDIN_CLIENT_SECRET`,
  `HUB_LINKEDIN_ADS_ACCESS_TOKEN`, `HUB_LINKEDIN_ADS_REFRESH_TOKEN`, `HUB_LINKEDIN_ADS_CLIENT_SECRET`,
  `HUB_LINKEDIN_MEMBER_ACCESS_TOKEN` (legacy fallbacks until the LinkedIn card is first saved; the last is the founder's own
  profile token, for "Share on LinkedIn")
- `HUB_SEARCH_CONSOLE_CREDENTIALS` (also reads Google Analytics for the Monday scorecard's website visitors, and signs in to
  Google Ads to create approved search campaigns once Settings → Paid ads → Google Ads customer id is set and the service
  account is a Standard user on that account or its manager)
- `HUB_VISITOR_METRICS_KEY` (dedicated shared key for Intel’s aggregate website session reports)
- `HUB_HEYGEN_API_KEY` (only for HeyGen presenter videos, Settings → Creative)
- `HUB_INTEL_FEED_SECRET` (Intel's marketing feed: the same value as Intel's `HUB_MARKETING_FEED_SECRET`)
- `HUB_GROWTH_IMPORT_SECRET` (signs prospect lists sent to `/api/growth/import`)
- `HUB_GOOGLE_ADS_CLIENT_SECRET`, `HUB_GOOGLE_ADS_REFRESH_TOKEN` (optional: only to sign in to Google Ads as a person instead
  of the service account). `HUB_GOOGLE_ADS_DEVELOPER_TOKEN` is optional too; Google stopped requiring developer tokens on
  September 9, 2026, and the Hub sends one only when it is set. Without any Google Ads sign-in, approved campaigns are
  emailed as an import file.
- Your personal LinkedIn token belongs on the LinkedIn connection card (Settings → Social media), not in Railway. Once the card
  is saved, `HUB_LINKEDIN_MEMBER_ACCESS_TOKEN` is no longer read. LinkedIn member tokens expire after about 60 days: when a founder
  post fails with `linkedin_token_invalid`, paste a new one on the card.
- `CAREBASE_DISTRIBUTION_OBSERVER_TOKEN`

The service's wiring, which has to be right before the Hub can start or sign you in:

- `HUB_DATABASE_URL`, `HUB_DATABASE_CA_PEM` and `PORT`
- `HUB_TELNYX_VERIFY_PROFILE_ID`: the sign-in codes depend on it, so a wrong value saved in the Hub could lock you out of
  the page you would fix it on.
- `HUB_PUBLIC_ORIGIN` (optional): must match the webhook addresses Twilio and SendGrid hold.
- The `VITE_*` build arguments, which are compiled into the web app.

## First email tests

Three switches under **Settings → Customer growth** stay off until you turn them on. Off, the first email is unchanged: one ask (the report), no rating, no trial, no walkthrough.

- **One fact about the agency in the first email.** Adds one sentence from Intel: a quality of patient care rating of 4 stars or higher, or a rise in Medicare patients. Never a rank, a share, a drop, or a rating under 4.
- **Trial and Founders Sale on the first email.** Adds a short P.S. with the free trial and the Founders Sale (75% off the first 12 months).
- **Walkthrough booking link.** Empty means no walkthrough line. An https link adds one line offering a short walkthrough.

Since 2026-12-02 nothing waits for you: a first email its reader still scores under 3 after its rewrite is not sent and is written again later, and one that scores 3 or better goes on as the Cold email step says (until then an email under 4 waited for you). While "Send growth email" is off, no prospect email or account brief is written at all. The 5% bounce pause and the strict address check are separate and stay as you set them.

## For developers

Do not add a Railway variable for anything that is not a secret. Add a setting:

1. A row in a new migration: `insert into private.hub_settings (key, kind) values ('<group>.<name>', '<flag|text|number|list>')`.
   A setting that never was a Railway variable has `env: null` in the catalog (the Creative Director's are).
2. An entry in `settingsCatalog` in `server/hub-settings.mjs`: its group, label, help text, input, default and the test
   a value must pass. `server/hub-settings.test.mjs` keeps the catalog and the migrations' rows equal.
3. Pass `settings.reader('<key>')` (or `() => settings.get('<key>')`) from `server/main.mjs` to the service, and read it
   with `live(value)` (`server/live.mjs`) each time it is used, so a change applies without a restart.

The Settings page renders the catalog, except the account and client IDs handled together by the guided social connection cards.
