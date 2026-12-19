import { adsConfig } from './agents/ads/index.mjs';
import pg from 'pg';
import { assertAdvertisingRelease } from './advertising-release.mjs';
import { smsProvider } from './sms-provider.mjs';
import { smsAuth, ownerAccess } from './sms-auth.mjs';
import { passwordAuth } from './password-auth.mjs';
import { gateway } from './gateway.mjs';
import { delegations } from './delegations.mjs';
import { appServer } from './http.mjs';
import { assertBackendContract } from '../src/lib/backendContract.ts';
import { databaseConfig, guardPool, untilReachable } from './database-config.mjs';
import { guardProcess } from './process-guards.mjs';
import { publications } from './publications.mjs';
import { distributionObserver } from './distribution-observer.mjs';
import { aiAssistance } from './ai-assistance.mjs';
import { aiCaseAssistance } from './ai-case-assistance.mjs';
import { aiAutomation, sqlAutomationStore } from './ai-automation.mjs';
import { goLiveReadiness } from './go-live-readiness.mjs';
import { integrationSetup } from './integration-setup.mjs';
import { sqlAiUsageRecorder } from './ai-usage.mjs';
import { communications, defaultPublicOrigin, sendgridMail, twilioMessaging } from './communications.mjs';
import { bulkEmail, sendgridBulkMail } from './bulk-email.mjs';
import { chosenMail, sesBulkMail, sesMail, snsReceiver, snsTopicPattern } from './ses.mjs';
import { platformBilling } from './billing.mjs';
import { selfService } from './self-service.mjs';
import { reportingWorker } from './marketing/worker.mjs';
import { agentTeam } from './agents/index.mjs';
import { guideLibrary, intelHelpGuides } from './agents/concierge/knowledge.mjs';
import { leadAdmin, leadFeature, leadIntake, leadSecrets } from './leads.mjs';
import { leadRetention } from './lead-retention.mjs';
import { helpCenter } from './help-center.mjs';
import { articleHomeUrl, helpCenterOrigin, servedElsewhere } from './agents/content/facts.mjs';
import { publicArticleFeed, publicArticlesFeature } from './public-articles.mjs';
import { growthStore, ownerSequenceStore } from './growth/store.mjs';
import { ownerSequences } from './growth/owner-sequence.mjs';
import { sequenceBatches } from './growth/sequence-batches.mjs';
import { hunterCompanyFinder, hunterFinder } from './growth/hunter.mjs';
import { stateLaunches } from './outreach/launch.mjs';
import { stateLaunchStore } from './outreach/store.mjs';
import { hunterSearch, launchSiteCheck, npiOfficials } from './outreach/people.mjs';
import { instantlyClient } from './outreach/instantly.mjs';
import { instantlyPeople } from './outreach/supersearch.mjs';
import { instantlyOptOuts, optOutEveryMs, optOutStore } from './outreach/optouts.mjs';
import { holdEveryMs, microsoftHold as microsoftHolder } from './outreach/microsoft-hold.mjs';
import { bounceGuardEveryMs, instantlyBounceGuard } from './outreach/guard.mjs';
import { communicationsWaiting, waitingEveryMs, waitingStore } from './communications-waiting.mjs';
import { intelRenewalNotices, renewalNoticeEveryMs, renewalNoticeStore } from './intel-renewal-notice.mjs';
import { intelWatch, intelWatchEveryMs } from './intel-watch.mjs';
import { backgroundFailures } from './background-failures.mjs';
import { growthService } from './growth/service.mjs';
import { growthResearch } from './growth/research.mjs';
import { growthContactFinder } from './growth/contacts.mjs';
import { intelFeedReader } from './growth/intel-feed.mjs';
import { reportLinks } from './growth/report-link.mjs';
import { npiRegistry } from './growth/npi-registry.mjs';
import { mailboxChecker } from './growth/mailbox.mjs';
import { growthSender } from './growth/sender.mjs';
import { socialConfig } from './agents/social/index.mjs';
import { linkedinClient } from './agents/social/linkedin.mjs';
import { live, rebuilt } from './live.mjs';
import { nativeVisitorReader } from './agents/scorecard/visitors.mjs';
import { googleAnalyticsReader, websiteVisitors } from './agents/scorecard/google-analytics.mjs';
import { creativeConfig } from './agents/creative/index.mjs';
import { creativeAdmin } from './agents/creative/admin.mjs';
import { screenStudioAdmin } from './agents/creative/screen-studio.mjs';
import { captureClient } from './agents/creative/capture-client.mjs';
import { narrationClient } from './agents/creative/narration.mjs';
import { organicReleaseAdmin, intelOrganicClients } from './agents/social/organic-release.mjs';
import { creativeJpegFiles } from './agents/creative/jpeg.mjs';
import { learningMediaImport, mediaImportFeature } from './learning-media-import.mjs';
import { hubSettings } from './hub-settings.mjs';
import { socialConnections } from './social-connections.mjs';
import { microsoftConnection } from './marketing/microsoft-connection.mjs';
import { customerInvitations, invitationsFeature } from './customer-invitations.mjs';

const storageUrl='https://xgauehtwksmnoqhgqegm.supabase.co';
// A dropped connection is logged and replaced, never an uncaught error (guardPool).
const pool=guardPool(new pg.Pool(databaseConfig()));
// Refuse an incomplete release before replacing the running application. A database that cannot be reached yet (a restart or failover)
// is waited for, 75 seconds at most for both reads together; a release that does not match it fails at once (untilReachable).
const reachableBy=Date.now()+75_000;
await untilReachable(()=>pool.query('select c.credential_version,s.auth_method from private.password_credentials c,private.sms_sessions s limit 0'),{deadline:reachableBy});
const provider=smsProvider({apiKey:process.env.HUB_TELNYX_API_KEY,profileId:process.env.HUB_TELNYX_VERIFY_PROFILE_ID});
const api=gateway(pool);
const contract=await untilReachable(()=>api.rpc('get_backend_contract',{}),{deadline:reachableBy});
assertBackendContract(contract);
await untilReachable(()=>assertAdvertisingRelease(pool),{deadline:reachableBy});
// Optional features (declared ahead of the builds that use them) are read once at boot, like the AI team's.
const features=new Set(contract.features);
// The Hub's settings (Settings page, server/hub-settings.mjs): every switch and value that is not a secret. Railway keeps only the
// secrets and the service's wiring (docs/SETTINGS.md). Each service gets a reader, so a change applies within a minute without a restart.
// Until the settings migration is applied, the readers return what the old Railway variables say.
const settings=hubSettings({pool,features});
await settings.start();
// LinkedIn returns to this public address after Connect LinkedIn; read when an owner connects, after it is set below.
const connections=socialConnections({pool,features,settings,publicOrigin:()=>publicOrigin});
await connections.start();
const setting=settings.reader;
const observer=distributionObserver({pool,token:process.env.CAREBASE_DISTRIBUTION_OBSERVER_TOKEN});
// Breathe and Intel access changes, once the database declares their command audiences (20261117110100_app_command_audiences_contract.sql).
// Lesson media goes straight to Storage once app-media signs upload addresses (20261117140000_lesson_media_direct_storage_contract.sql).
const capabilities=delegations({pool,storageUrl,provider,observer,legacyDistributionOptIn:setting('learning.legacy_distribution_opt_in'),appCommands:features.has('platform.admin.app-commands.v1'),
  directMedia:features.has('learning.lesson-media.direct-storage.v1')});
// Large publication files go straight to Storage once the database can keep an import open (20261117130100_publication_import_window_contract.sql).
const publicationService=publications({pool,delegations:capabilities,storageUrl,directStorage:features.has('knowledge.publications.direct-storage.v1')});
const ai=aiAssistance({apiKey:process.env.ANTHROPIC_API_KEY,record:sqlAiUsageRecorder(pool).record});
const aiCases=aiCaseAssistance({ai,rpc:(name,args,sessionToken)=>api.rpc(name,args,sessionToken),rows:(name,sessionToken)=>api.rows(name,sessionToken)});
const automation=aiAutomation({ai,store:sqlAutomationStore(pool),enabled:setting('support.ai_automation'),draftTier:setting('support.ai_draft_tier'),
  followUpDelayMs:()=>settings.get('support.ai_follow_up_hours')*60*60*1000});
const publicOrigin=process.env.HUB_PUBLIC_ORIGIN||defaultPublicOrigin;
// One text sender and one mail sender, shared by the Communications inbox and the AI team's owner alerts.
const textSender=twilioMessaging({accountSid:process.env.HUB_TWILIO_ACCOUNT_SID,authToken:process.env.HUB_TWILIO_AUTH_TOKEN,messagingServiceSid:setting('sms.messaging_service_sid'),from:setting('sms.from_number')});
// One address for the Hub's email (docs/UNIFIED_COMMUNICATIONS.md, "One address"): staff replies, the AI team's alerts,
// customer emails and bulk email come from the support sender (Settings → Email, default support@caremetric.ai) and carry one Reply-To.
// Growth email (cold email and sales follow-ups) does too unless the growth email sender is set (below).
// caremetric.ai's mail is received by SendGrid Inbound Parse, so an answer to any of them lands in Communications.
const supportFrom=setting('email.support_from');
// Where customers' answers go: the address SendGrid Inbound Parse receives (Settings → Email → Reply-To), else the sender itself.
const supportReplyTo=()=>settings.get('email.reply_to')??settings.get('email.support_from');
// Which service sends it: SendGrid or Amazon SES (Settings → Email → Email service, docs/AMAZON_SES.md), read on each send. SES's access
// key is a secret in Railway; its region, configuration set and events topic are settings.
const emailService=setting('email.provider');
const sesAccess={accessKeyId:process.env.HUB_SES_ACCESS_KEY_ID,secretAccessKey:process.env.HUB_SES_SECRET_ACCESS_KEY,region:setting('email.ses_region'),configurationSet:setting('email.ses_configuration_set')};
const bulkSender=options=>chosenMail(emailService,{sendgrid:sendgridBulkMail({apiKey:process.env.HUB_SENDGRID_API_KEY,...options}),ses:sesBulkMail({...sesAccess,...options})});
const mailSender=chosenMail(emailService,{sendgrid:sendgridMail({apiKey:process.env.HUB_SENDGRID_API_KEY,from:supportFrom,replyTo:supportReplyTo}),
  ses:sesMail({...sesAccess,from:supportFrom,replyTo:supportReplyTo})});
// The mailing address in every marketing, growth and customer email footer (CAN-SPAM).
const postalAddress=()=>settings.get('email.postal_address')??'';
const messaging=communications({pool,delegations:capabilities,publicOrigin,
  twilioAuthToken:process.env.HUB_TWILIO_AUTH_TOKEN,sendgridInboundPublicKey:process.env.HUB_SENDGRID_INBOUND_PUBLIC_KEY,
  sms:textSender,email:mailSender,
  chatEnabled:setting('support.chat')});
// The Medicare roster from Intel's signed marketing feed (Settings → Customer growth; the shared secret HUB_INTEL_FEED_SECRET in Railway).
// Read trimmed, as Intel reads its HUB_MARKETING_FEED_SECRET, so a value saved with a trailing newline signs the same on both sides.
const intelFeedSecret=process.env.HUB_INTEL_FEED_SECRET?.trim();
const roster={feed:intelFeedReader({features,enabled:setting('growth.roster'),key:intelFeedSecret}),
  states:setting('growth.roster_states'),daily:setting('growth.roster_daily_resolutions'),
  // Web-found prospects matched to their Medicare record each day, so each gets its own market report (growth/agency-match.mjs).
  matchDaily:setting('growth.roster_match_daily'),
  // A web search for agencies the name and phone searches missed (Settings → Customer growth; stage 3 of the 2026-11-17 review).
  siteResearch:{enabled:setting('growth.roster_site_research'),perDay:setting('growth.roster_site_research_per_day'),cents:setting('growth.roster_site_research_cents')}};
// Decision-makers and their work addresses, found by the Hub itself: the NPI registry, the business's own website and, when the owner
// chooses it, the business's own mail server (Settings → Customer growth → Finding people's addresses).
// Hunter's Email Finder for the owners the weekly batch still needs an address for (growth/hunter.mjs; HUNTER_API_KEY, the one secret it needs).
// Pennsylvania is Instantly's (Settings → Customer growth → States Instantly sends to): its batches stop, so Hunter stops looking up for them.
const people={mode:setting('growth.enrichment_provider'),registry:npiRegistry(),hunter:hunterFinder({apiKey:process.env.HUNTER_API_KEY}),handedOver:setting('outreach.instantly_states'),
  mailbox:mailboxChecker({heloName:(()=>{try{return new URL(publicOrigin).hostname;}catch{return '';}})()})};
// The roster's website search: Brave first (HUB_GROWTH_SEARCH_API_KEY), then Hunter's company search (HUNTER_API_KEY; growth/hunter.mjs).
// One Instantly client for state launches and opt-outs (INSTANTLY_API_KEY is the secret). Opt-outs reach Instantly's blocklist every five
// minutes while Settings → Customer growth → "Tell Instantly about opt-outs" is on (server/outreach/optouts.mjs), whether or not the AI
// team runs; the owner is told, through the AI team's notifier, about an entry Instantly refuses three times.
const instantly=instantlyClient({apiKey:process.env.INSTANTLY_API_KEY});
// The facility website check shared by Hunter's and Instantly's people (outreach/people.mjs launchSiteCheck).
const launchSite=launchSiteCheck(growthContactFinder());
// The web search (HUB_GROWTH_SEARCH_API_KEY): the roster's website search, and a state launch's when Hunter gives no website (outreach/people.mjs webSite).
const research=growthResearch({apiKey:process.env.HUB_GROWTH_SEARCH_API_KEY});
let tellOwner=null;
const optOuts=instantlyOptOuts({store:optOutStore(pool),instantly,features,enabled:setting('outreach.instantly_optouts'),
  notify:message=>tellOwner?tellOwner(message):Promise.resolve()});
// Instantly recipients on Microsoft moved out of the Hub's campaigns into one Instantly list (outreach/microsoft-hold.mjs; owner, 2026-12-11).
const microsoftHold=microsoftHolder({instantly,store:stateLaunchStore(pool),enabled:setting('outreach.hold_microsoft'),listId:setting('outreach.microsoft_hold_list')});
// Websites for the LinkedIn company lists alone (Settings → Customer growth → Confirm websites for the LinkedIn company lists; growth/audience.mjs):
// Intel's company directory read with the feed's secret, and the owner's markets, states and daily, monthly and Hunter numbers. Nobody it
// confirms becomes a prospect.
const audience={feed:intelFeedReader({features,enabled:setting('growth.audience'),key:intelFeedSecret}),enabled:setting('growth.audience'),
  markets:setting('growth.audience_markets'),states:setting('growth.audience_states'),daily:setting('growth.audience_daily'),
  monthly:setting('growth.audience_monthly'),hunterMonthly:setting('growth.audience_hunter_monthly'),keepLowYield:setting('growth.audience_keep_low_yield')};
// Prospect research, account briefs and the Monday live writing evaluation only serve the Hub's own cold email: each runs only while its own
// switch and Settings → Customer growth → Hub cold email to prospects are both on (owner decision 2026-12-06: Instantly sends cold email).
const coldAnd=key=>{const own=setting(key),cold=setting('growth.hub_cold_email');return ()=>live(own)===true&&live(cold)===true;};
const growth=growthService({store:growthStore(pool),research,sites:hunterCompanyFinder({apiKey:process.env.HUNTER_API_KEY}),contacts:growthContactFinder(),roster,audience,people,
  // Deeper research with web tools (Settings → Customer growth → Research prospects with web search).
  deepResearch:{enabled:coldAnd('growth.deep_research'),perDay:setting('growth.deep_research_per_day'),cents:setting('growth.deep_research_cents')},
  // The weekly "what is working" memo, used in drafts once the owner approves it (Settings → Customer growth → Write from what is working).
  learning:{enabled:setting('growth.learning_memo')},
  // An account brief per agency, and first emails written from it with a reader's review (Settings → Customer growth).
  // Which agencies opened their market report, read from Intel with the feed's secret (Settings → Customer growth).
  views:{enabled:setting('growth.report_views'),feed:intelFeedReader({features,enabled:setting('growth.report_views'),key:intelFeedSecret})},
  // County-report attribution (Settings → Customer growth → County report attribution). Reads Instantly leads and Intel's opens. Writes nothing to Instantly.
  county:{enabled:setting('growth.county_report_views'),feed:intelFeedReader({features,enabled:setting('growth.county_report_views'),key:intelFeedSecret}),instantly},
  briefs:{enabled:coldAnd('growth.account_brief'),perDay:setting('growth.brief_per_day'),cents:setting('growth.brief_cents'),
    critic:setting('growth.draft_critic')},
  // First-email tests (Settings → Customer growth). Each stays off until the owner turns it on.
  offers:{oneFact:setting('growth.email_one_fact'),oneOffer:setting('growth.email_one_offer'),bookingUrl:setting('growth.booking_url')},
  // Stage 2 of the 2026-11-17 review (Settings → Customer growth): the best prospects first, a short first email as a test, and a
  // follow-up when a prospect who replied goes quiet. The send hours are read by the send claim itself.
  priority:{enabled:setting('growth.send_priority'),quietFollowup:setting('growth.quiet_followup')},
  // The Monday live writing evaluation (Settings → Customer growth → Run a live writing evaluation each Monday; stage 3).
  liveEvaluation:{enabled:coldAnd('growth.live_evaluation')},
  // Each Medicare roster agency's free market report on Intel, linked in its outreach (growth/report-link.mjs; the feed's shared secret).
  reports:reportLinks({key:intelFeedSecret}),
  // The owner's own email sequences (docs/OWNER_SEQUENCES.md; Settings → Customer growth → Send your own email sequences): the owner's
  // words, sent in the owner's name from the growth sender through SendGrid only (never Amazon SES), replies to the support inbox. Matching
  // an agency to its CCN is the owner's own request, so it does not wait for the roster's switch.
  // Settings → Customer growth → Build your next sequence batch: the Marketing Manager queues the next week's batch itself (growth/sequence-batches.mjs).
  sequences:({unsubscribeToken,hash})=>ownerSequences({store:ownerSequenceStore(pool),feed:intelFeedReader({features,enabled:true,key:intelFeedSecret}),
    batches:sequenceBatches({store:ownerSequenceStore(pool),feed:intelFeedReader({features,enabled:true,key:intelFeedSecret}),features,
      enabled:setting('growth.owner_sequence_batches'),size:setting('growth.owner_sequence_batch_size'),handedOver:setting('outreach.instantly_states')}),
    reports:reportLinks({key:intelFeedSecret}),features,enabled:setting('growth.owner_sequences'),publicOrigin,unsubscribeToken,hash,
    mail:sendgridBulkMail({apiKey:process.env.HUB_SENDGRID_API_KEY,category:'hub-owner-sequence',from:()=>growthIdentity().from,fromName:()=>growthIdentity().fromName,
      fromNameLocked:()=>growthIdentity().fromNameSet,replyTo:()=>growthIdentity().replyTo})}),
  // State launches (docs/STATE_LAUNCHES.md; Settings → Customer growth → Build state launches in Instantly): the owner picks a state and
  // the Marketing Manager builds its Instantly campaigns. INSTANTLY_API_KEY and HUNTER_API_KEY are the secrets it needs; Instantly's
  // webhook key is made from HUB_GROWTH_SIGNING_KEY.
  launches:stateLaunches({store:stateLaunchStore(pool),feed:intelFeedReader({features,enabled:true,key:intelFeedSecret}),
    hunter:hunterSearch({apiKey:process.env.HUNTER_API_KEY}),npi:npiOfficials(),site:launchSite,research,instantly,optOuts,features,
    // Instantly's people search for the facilities Hunter could not place (owner, 2026-12-08), at most this many lookups a month.
    peopleSearch:instantlyPeople({instantly,site:launchSite}),instantlyLookups:setting('outreach.instantly_lookups_per_month'),
    senders:setting('outreach.instantly_senders'),dailyLimit:setting('outreach.instantly_daily_limit'),localCounties:setting('outreach.local_counties'),
    hunterPerLaunch:setting('outreach.hunter_per_launch'),residentialMinBeds:setting('outreach.residential_min_beds'),aiReplies:setting('outreach.ai_replies'),warmupDays:setting('outreach.warmup_days'),nextStates:setting('outreach.next_states'),autoNext:setting('outreach.auto_next_state'),websitePass:setting('outreach.website_pass'),signingKey:process.env.HUB_GROWTH_SIGNING_KEY??'',publicOrigin,
    // Signs each lead's link to its county's report on Intel (outreach/county-link.mjs): the feed's shared secret.
    reportSecret:intelFeedSecret??'',linkRefs:setting('growth.county_report_views'),openTracking:setting('outreach.instantly_open_tracking'),
    // The campaigns it adds people to are looked at on the hold's next run (outreach/microsoft-hold.mjs).
    microsoftHold}),
  importKey:process.env.HUB_GROWTH_IMPORT_SECRET,features:new Set(contract.features),enabled:setting('growth.send'),
  // Settings → Customer growth → Hub cold email to prospects: off while Instantly sends all cold email (owner decision 2026-12-06).
  coldEmail:setting('growth.hub_cold_email'),signingKey:process.env.HUB_GROWTH_SIGNING_KEY,eventKeys:{carebase:process.env.HUB_GROWTH_CAREBASE_EVENT_KEY,'caremetric-intel':process.env.HUB_GROWTH_INTEL_EVENT_KEY},webhookPublicKey:process.env.HUB_SENDGRID_EVENT_PUBLIC_KEY,
  sesEvents:snsReceiver({topicArn:setting('email.ses_events_topic')}),sesEventsReady:()=>snsTopicPattern.test(settings.get('email.ses_events_topic')??''),publicOrigin,postalAddress});
// Cold email and sales follow-ups may come from their own address (Settings → Email → Growth email sender, normally on a subdomain), so
// prospecting can never hurt the support address's reputation. Replies still go to the support inbox. Unset: the support sender.
const growthIdentity=()=>growthSender({HUB_GROWTH_FROM_EMAIL:settings.get('email.growth_from')??'',HUB_GROWTH_FROM_NAME:settings.get('email.growth_from_name')??''},
  {supportFrom:supportFrom(),supportReplyTo:supportReplyTo()});
for(const warning of growthIdentity().warnings)console.warn(warning);
// Growth email has its own switch (Settings → Email → Growth email service, SendGrid by default): Amazon SES does not allow unsolicited
// email, so prospecting stays off SES unless the owner chooses otherwise.
// A founder-signed email arrives from the founder's own name unless a display name is saved (Settings → Email): then that name is kept.
const growthOptions={from:()=>growthIdentity().from,fromName:()=>growthIdentity().fromName,fromNameLocked:()=>growthIdentity().fromNameSet,replyTo:()=>growthIdentity().replyTo};
const growthMail=chosenMail(setting('email.growth_provider'),{sendgrid:sendgridBulkMail({apiKey:process.env.HUB_SENDGRID_API_KEY,...growthOptions}),ses:sesBulkMail({...sesAccess,...growthOptions})},{intoSes:false});
// The Account Manager's customer emails: from the support address, replies to it, one-click unsubscribe headers, and the postal address in every footer.
const customerMail=bulkSender({from:supportFrom,replyTo:supportReplyTo,category:'hub-lifecycle-email'});
// The AI team: inert until "Run the AI team" is switched on in Settings, and every agent starts paused until the owner resumes it.
// Background jobs that fail tell the owner (server/background-failures.mjs; review of November 28, finding C5): three failures in a
// row of one job, once a job a day, through the AI team's notifier, and again when it works. The
// AI team's scheduler steps are counted too (they swallow their errors); the notifier is read only once a job has run.
const failures=backgroundFailures({notify:message=>team.notifier.send({agentKey:null,...message})});
// Intel's own website measurement (Settings → Website analytics): the Monday scorecard's sessions, and the trial sign-up form's steps in
// the marketing reports.
const intelVisitors=nativeVisitorReader({features,enabled:setting('analytics.intel_visitors'),key:process.env.HUB_VISITOR_METRICS_KEY});
// Microsoft Advertising reporting, connected by signing in on Settings → Paid ads (server/marketing/microsoft-connection.mjs).
const microsoftAds=microsoftConnection({pool,settings,features,publicOrigin});
const marketingReports = reportingWorker({pool, options:() => ({
  env:process.env, settings:settings.get, google:adsConfig(process.env,settings.get).google,
  social:socialConfig(connections.resolvedEnv(),connections.getSetting), visitors:intelVisitors, microsoft:microsoftAds.access,
  linkedinRenewal:connections.linkedinRenewal
})});
const team=agentTeam({marketingReports,failures,instantly,pool,growth,growthMail,postalAddress,sms:textSender,email:mailSender,ownerEmail:setting('agents.owner_email'),publicOrigin,enabled:setting('agents.enabled'),communications:messaging,features,anthropicApiKey:process.env.ANTHROPIC_API_KEY,record:sqlAiUsageRecorder(pool).record,guides:guideLibrary({load:()=>api.rpc('list_published_content',{}),loadProducts:()=>api.rows('products'),loadExtra:intelHelpGuides(intelFeedReader({features,enabled:true,key:intelFeedSecret}))}),customerTextToAi:setting('agents.customer_text_to_ai'),autoAcknowledge:setting('agents.auto_acknowledge'),contentCountyTopics:setting('agents.content_county_topics'),
  leadSecrets:leadSecrets(process.env),
  // Website leads followed up by email (Settings → Customer growth → Follow up website leads by email).
  inboundFollowup:setting('growth.inbound_followup'),
  // The Sales Executive reads the account brief, the email answered and whether the report was opened (Settings → Customer growth).
  salesContext:setting('growth.sales_context'),
  // How many agent tasks may run side by side (Settings → AI team → Tasks at once).
  concurrentTasks:setting('agents.concurrent_tasks'),
  // Paid ads: Settings → Paid ads, with the Google Ads secrets from Railway.
  ads:()=>adsConfig(process.env,settings.get),
  // Days before the watchdog flags an agent that has not run (Settings → AI team).
  watchdogIdleDays:setting('agents.watchdog_idle_days'),
  // The weekly strategist's Monday note at the top of the scorecard (Settings → AI team → Name the week's binding constraint).
  strategist:setting('agents.strategist'),
  // One email a day instead of a stream of updates (Settings → AI team → One end-of-day summary, Summary time, Email new messages and approvals right away).
  summary:{enabled:setting('agents.daily_summary'),hour:setting('agents.summary_hour'),approvalsRightAway:setting('agents.approvals_right_away')},
  // The social media tokens from Railway, with the page ids, ad accounts, images and ad limits from Settings → Social media.
  social:()=>socialConfig(connections.resolvedEnv(),connections.getSetting),
  // The Creative Director: Settings → Creative, with HeyGen's key from Railway.
  creative:()=>creativeConfig(process.env,settings.get),searchConsoleSites:setting('seo.search_console_sites'),
  searchConsoleCredentials:process.env.HUB_SEARCH_CONSOLE_CREDENTIALS,
  // The owner analytics page's Microsoft Ads row and Bing organic search (Settings → Paid ads; Bing's key from Railway).
  microsoftAds:microsoftAds.access,bingWebmasterKey:process.env.HUB_BING_WEBMASTER_API_KEY,
  // Website visitors for the Monday scorecard: Intel's own session measurement, and Google Analytics (Settings → Website analytics) with
  // the Search Console service account key from Railway.
  visitorMetrics:websiteVisitors({native:intelVisitors,
    analytics:googleAnalyticsReader({credentials:process.env.HUB_SEARCH_CONSOLE_CREDENTIALS,properties:{carebase:setting('analytics.google_carebase_property'),'caremetric-intel':setting('analytics.google_intel_property')}})}),
  lifecycle:{mail:customerMail,get postalAddress(){return postalAddress().trim();},saveEmails:setting('growth.save_emails')},
  // Offers from the owner's menu: platform billing (created below) makes them, so the call is deferred until an offer is approved.
  offerBilling:{agentOffer:input=>billing.agentOffer(input)}});
const announcements=bulkEmail({pool,delegations:capabilities,publicOrigin:process.env.HUB_PUBLIC_ORIGIN||defaultPublicOrigin,postalAddress,features,
  mail:bulkSender({from:supportFrom,replyTo:supportReplyTo})});
// Platform billing: the Hub is the only Stripe client for every application's subscriptions.
const customerSelfService=selfService({pool,provider});
// Customer invitations (Billing → Invite a customer, docs/CUSTOMER_INVITATIONS.md), created below with billing's Stripe access; a Checkout
// an invitation started is recorded from billing's webhook.
let invitations=null;
const billing=platformBilling({onInvitationCheckout:sessionId=>invitations?.reconcileCheckout(sessionId),pool,features,secretKey:process.env.STRIPE_SECRET_KEY,authorizeCustomerBilling:customerSelfService.authorizeBilling,customerPurchasingEnabled:setting('billing.customer_purchasing'),
  webhookSecrets:(process.env.STRIPE_WEBHOOK_SECRET||'').split(',').map(value=>value.trim()).filter(Boolean),
  portalConfiguration:setting('billing.portal_configuration'),
  publicOrigin:process.env.HUB_PUBLIC_ORIGIN||defaultPublicOrigin});
// Invitation emails come from the support sender with the application's own name ("CareMetric CareBase"), replies to the support inbox,
// and carry no unsubscribe link: each is a one-to-one message the owner sent. Sign-up addresses and how long a link lasts: Settings → Billing.
invitations=customerInvitations({pool,stripe:billing.invitationStripe,setting:key=>settings.get(key),publicOrigin,enabled:features.has(invitationsFeature),
  mail:bulkSender({from:supportFrom,replyTo:supportReplyTo,fromName:'CareMetric',category:'hub-invitation'})});
console.info(`Customer invitations: ${invitations.enabled()?'ready':'waiting for the billing.customer-invitations.v1 migration'}.`);
// Intel sets its own plan prices (src/lib/planCatalog.ts in kdeyarmin/intel). After the start and every 15 minutes the Hub reads
// them and keeps Stripe in step, grandfathering current subscribers (server/app-catalog-sync.mjs). Switching off "Keep Stripe in step
// with Intel's prices" (Settings → Billing) stops it; "Intel price catalog address" (Settings → Billing) reads another Intel (staging)
// instead of www.caremetricintel.com.
let catalogSyncRunning=false;
// Each tick also refreshes which replaced Founders Sale prices keep the offer (Intel and CareBase), sync or not.
const syncCatalogs=async()=>{
  if(catalogSyncRunning)return;
  catalogSyncRunning=true;
  try{
    // The full refresh from Stripe, once: a no-op after it has run, and the retry when Stripe could not be reached at the start.
    await billing.reconcileOnce();
    const catalogUrl=settings.get('billing.intel_catalog_url');
    const result=!settings.get('billing.intel_price_sync')?null
      :await billing.syncAppCatalog('caremetric-intel',catalogUrl?{url:catalogUrl}:{});
    if(result?.applied) console.info(`Intel prices: ${result.applied} Stripe product(s) and price(s) brought in step with catalog ${result.version}.`);
    // A sync that read the catalog has refreshed them already.
    if(!result?.version) await billing.refreshFounders();
    return result;
  }finally{catalogSyncRunning=false;}
};
// A sync that couldn't read the catalog, or left some products or prices behind, answers ok: false rather than throwing. A price cut in
// Intel's catalog waits for review (server/app-catalog-sync.mjs) and is told the same way, so it never waits unseen.
const syncCatalogsGuarded=()=>failures.guard('billing.catalog_sync','The Intel price catalog sync',syncCatalogs,
  {failedWhen:result=>result&&result.ok===false?(result.reason??'catalog_incomplete'):result?.held?.some?.(held=>held.cut)?'price_cut_waiting_for_review':null,
   hint:'if the last error is price_cut_waiting_for_review, Intel\'s catalog lowers a price: it reaches every subscriber, so it is applied only once the new amount is added to REVIEWED_PRICE_MOVES in server/app-catalog-sync.mjs. Otherwise check the Hub\'s logs on Railway.'});
void billing.reconcileOnce().catch(()=>{}).then(()=>syncCatalogsGuarded());
const catalogTimer=setInterval(()=>void syncCatalogsGuarded(),15*60*1000);catalogTimer.unref();
let billingSweepRunning=false;
const billingTimer=setInterval(()=>{
  if(billingSweepRunning)return;
  billingSweepRunning=true;
  void Promise.all([
    // Both answer how many operations Stripe refused instead of throwing: a round with any is a failed round.
    failures.guard('billing.reconcile_usage','Stripe usage reconciliation',()=>billing.reconcileUsage(),
      {failedWhen:result=>Number(result?.failed)>0?'operations_failed':null}),
    failures.guard('billing.reconcile_checkouts','Customer checkout reconciliation',()=>billing.reconcileCustomerCheckouts(),
      {failedWhen:result=>Number(result?.failed)>0?'operations_failed':null}),
  ]).finally(()=>{billingSweepRunning=false;});
},60*1000);billingTimer.unref();
const readiness=goLiveReadiness({pool,rpc:(name,args,sessionToken)=>api.rpc(name,args,sessionToken),automationEnabled:setting('support.ai_automation')});
// Website leads: answered only when the database declares support.leads.v1 and the product's secret is set.
const leads=leadIntake({pool,secrets:leadSecrets(process.env),enabled:features.has(leadFeature)});
const leadDesk=leadAdmin({pool,enabled:features.has(leadFeature)});
// Leads and website conversations are deleted twelve months on (docs/LEAD_INTAKE.md, "Retention"), from the cleanup below.
const leadRetentionJob=leadRetention({pool,enabled:features.has(leadFeature)});
console.info(`Website leads: ${leads.enabled()?'database ready':'waiting for the support.leads.v1 migration'}; secrets set for ${leads.configured().join(', ')||'no product'}.`);
// Bulk lesson-media import: answered only when the database declares learning.media-import.v1. MP4s are fetched only from the
// exact hosts in "Lesson video import hosts" (Settings → Course distribution; empty: HeyGen's asset hosts), read on each request.
const mediaImport=learningMediaImport({pool,hosts:setting('learning.media_import_hosts'),enabled:features.has(mediaImportFeature),
  storage:{upload:capabilities.mediaUpload,download:capabilities.mediaDownload}});
const setup=integrationSetup({rpc:(name,args,sessionToken)=>api.rpc(name,args,sessionToken),env:connections.resolvedEnv});
// Public articles as HTML for crawlers, read exactly as an anonymous visitor's app reads them, at their canonical address.
// A product's public articles as JSON for its own website: answered only when the database declares content.public-articles.v1.
const publicArticles=features.has(publicArticlesFeature)?publicArticleFeed({load:async product=>(await pool.query({text:'select private.public_articles($1) as articles',values:[product],query_timeout:5000})).rows[0].articles}):null;
console.info(`Public article feed: ${publicArticles?'answering':'waiting for the content.public-articles.v1 migration'}.`);
// Once the feed answers, an article whose product's own website serves it (CareMetric Intel's) keeps its page here but names that
// address as canonical and leaves the sitemap. Before, the help center stays every article's home.
const help=helpCenter({load:()=>api.rpc('list_published_content',{}),...(publicArticles?{loadProducts:()=>api.rows('products'),elsewhere:(product,key)=>servedElsewhere(product)?articleHomeUrl(product,key):null}:{}),origin:helpCenterOrigin});
// The Creative screen and the approved-asset addresses Meta and LinkedIn fetch (platform.agents.creative.v1).
const creativePublicFile=token=>team.store.creativePublicFile(token);
// Instagram publishes JPEG only: the same approved image, re-encoded on request (server/agents/creative/jpeg.mjs).
const paidLinkedin=rebuilt(()=>socialConfig(connections.resolvedEnv(),connections.getSetting).linkedin,input=>linkedinClient(input));
const screenStudio=screenStudioAdmin({pool,enabled:process.env.HUB_SCREEN_STUDIO_ENABLED==='true',
  projectEnabled:process.env.HUB_VIDEO_PROJECT_ENABLED==='true',
  capture:captureClient({origin:process.env.HUB_SCREEN_WORKER_ORIGIN,token:process.env.HUB_SCREEN_WORKER_TOKEN}),
  narrator:narrationClient({apiKey:process.env.HUB_ELEVENLABS_API_KEY,voiceId:process.env.HUB_ELEVENLABS_VOICE_ID,record:sqlAiUsageRecorder(pool).record})});
const creativeWeb=features.has('platform.agents.creative.v1')?{screenStudio,admin:creativeAdmin({pool,kick:()=>team.tick(),paidVideoEnabled:features.has('platform.agents.intel-paid-video-release.v1'),paidStartAmendmentEnabled:features.has('platform.agents.intel-paid-start-amendment.v1'),paidCampaignRetryEnabled:features.has('platform.agents.intel-paid-campaign-retry.v1'),paidReleaseCloseEnabled:features.has('platform.agents.intel-paid-release-close.v1'),paidLinkedin,paidActions:team.actions}),publicFile:creativePublicFile,publicJpeg:creativeJpegFiles({publicFile:creativePublicFile})}:null;
const organicRelease=organicReleaseAdmin({pool,features,publicOrigin,uploadVideo:creativeWeb?.admin.video,resolveClient:intelOrganicClients({social:()=>socialConfig(connections.resolvedEnv(),connections.getSetting)})});
// When the AI team's scheduler last finished a tick, for /api/health (AI workforce review, 2026-12-09): nothing else watched the scheduler itself.
let schedulerLastRanAt=null;
const server=appServer({auth:smsAuth({pool,provider}),password:passwordAuth({pool}),owner:ownerAccess(pool),gateway:api,delegations:capabilities,publications:publicationService,aiCases,readiness,integrationSetup:setup,settings,socialConnections:connections,microsoftAds,communications:messaging,bulkEmail:announcements,billing,selfService:customerSelfService,agents:team.admin,growth,leads,leadAdmin:leadDesk,mediaImport,health:async()=>{await pool.query({text:'select 1',query_timeout:2000});return {schedulerLastRanAt};},origins:['https://support-hub-web-production.up.railway.app','https://help.caremetric.ai'],helpCenter:help,publicArticles,creative:creativeWeb,organicRelease,invitations});
let cleanupRunning=false;
const cleanup=async()=>{
  if(cleanupRunning) return;
  cleanupRunning=true;
  try {
    await failures.guard('media.cleanup','Private media cleanup',()=>publicationService.cleanupExpired());
    // Spent sign-in codes and used delegations, a day on (20261129134000_signin_cleanup.sql).
    await failures.guard('signin.cleanup','Sign-in records cleanup',()=>pool.query('select private.signin_cleanup()'));
    // At most once every six hours, and only while support.leads.v1 is declared; it never throws.
    await leadRetentionJob.tick();
  } finally { cleanupRunning=false; }
};
const cleanupTimer=setInterval(()=>void cleanup(),15*60*1000); cleanupTimer.unref();
void cleanup();
const checkCourses=()=>failures.guard('learning.course_observer','Course availability observation',()=>observer.tick());
const courseTimer=setInterval(()=>void checkCourses(),5*60*1000);courseTimer.unref();void checkCourses();
const sweepAi=()=>failures.guard('support.ai_automation','AI case automation',()=>automation.tick());
const aiTimer=setInterval(()=>void sweepAi(),60*1000);aiTimer.unref();void sweepAi();
const runAgents=()=>failures.guard('agents.tick','The AI team\'s tick',async()=>{const outcome=await team.tick();schedulerLastRanAt=new Date().toISOString();return outcome;});
const agentTimer=setInterval(()=>void runAgents(),60*1000);agentTimer.unref();void runAgents();
tellOwner=message=>team.notifier.send({agentKey:'marketing_manager',...message});
const blockOptOuts=()=>failures.guard('outreach.instantly_optouts','Telling Instantly about opt-outs',async()=>{const result=await optOuts.tick();if(result.blocked||result.failed)console.info(`Opt-outs told to Instantly: ${result.blocked} blocked, ${result.already} already there, ${result.failed} refused.`);});
const optOutTimer=setInterval(()=>void blockOptOuts(),optOutEveryMs);optOutTimer.unref();void blockOptOuts();
// Instantly recipients on Microsoft held out of the state launch campaigns (server/outreach/microsoft-hold.mjs; owner, 2026-12-11): every
// five minutes while Settings → Customer growth → Hold Instantly recipients on Microsoft is on, whether or not the AI team runs.
const holdMicrosoftRecipients=()=>failures.guard('outreach.microsoft_hold','Holding Instantly recipients on Microsoft',async()=>{const result=await microsoftHold.run();if(result?.held)console.info(`Instantly recipients on Microsoft held: ${result.held} moved to the holding list.`);});
const microsoftHoldTimer=setInterval(()=>void holdMicrosoftRecipients(),holdEveryMs);microsoftHoldTimer.unref();void holdMicrosoftRecipients();
// Instantly's bounce guard (server/outreach/guard.mjs; owner decision 2026-12-05): every half hour, while Settings → Customer growth →
// "Pause cold email at this bounce rate" holds a number, a sending campaign whose last seven days bounced past it is paused in Instantly
// and the owner is told. It runs whether or not the AI team runs, like the opt-outs: protecting the sending domains is not a marketing choice.
const bounceGuard=instantlyBounceGuard({instantly,percent:setting('growth.bounce_guard_percent'),notify:message=>tellOwner?tellOwner(message):Promise.resolve()});
const guardBounces=()=>failures.guard('outreach.bounce_guard','Watching Instantly\'s bounces',async()=>{const result=await bounceGuard.tick();if(result.paused?.length||result.failed?.length)console.info(`Instantly bounce guard: ${result.paused.length} paused, ${result.failed.length} could not be paused.`);});
const bounceGuardTimer=setInterval(()=>void guardBounces(),bounceGuardEveryMs);bounceGuardTimer.unref();void guardBounces();
// Conversations still waiting for an answer remind the owner every half hour from 7:00 to 21:00 Eastern, once a day and when a newer one
// joins (Settings → Support → "Remind me about unanswered messages after"; server/communications-waiting.mjs).
const waiting=communicationsWaiting({store:waitingStore(pool),features,waitHours:()=>settings.get('support.unanswered_hours'),
  notify:message=>team.notifier.send({agentKey:null,...message}),
  // After a restart: this exact reminder counts as told unless its email failed; one never tried counts as told when an earlier
  // list was reminded today (the key names the Eastern day; 36 hours covers it).
  toldToday:async(key,prefix)=>{
    const status=typeof team.store.notificationStatus==='function'?await team.store.notificationStatus(key):null;
    if(status) return status!=='failed';
    return Number(await team.store.notificationCount({prefix,since:new Date(Date.now()-36*3600_000).toISOString()}))>0;
  }});
const remindWaiting=()=>failures.guard('support.unanswered_reminders','The unanswered messages reminder',()=>waiting.tick());
const waitingTimer=setInterval(()=>void remindWaiting(),waitingEveryMs);waitingTimer.unref();void remindWaiting();
// Intel's introductory rate ends after 12 paid months; its Terms promise an email at least 30 days before a price increase. Every hour,
// from 9:00 to 17:00 Eastern, the billing contact of each subscription 40 days or less from its regular rate gets one notice
// (server/intel-renewal-notice.mjs). One that doesn't match its agreement is held for review, which keeps the round failing, so the owner
// is told rather than a customer quoted a wrong amount.
const renewalNotices=intelRenewalNotices({store:renewalNoticeStore(pool),stripe:billing.invitationStripe.client,features,
  mail:bulkSender({from:supportFrom,replyTo:supportReplyTo,fromName:'CareMetric Intel',category:'hub-billing-notice'})});
// The guard runs only when a round would look at something: a round skipped for the night is no success (Codex review of #358).
const sendRenewalNotices=()=>!renewalNotices.ready()?undefined:failures.guard('billing.intel_renewal_notices','The Intel introductory rate notices',()=>renewalNotices.tick(),
  {failedWhen:result=>result?.unconfigured?'email_service_not_configured':(result?.review||result?.errors||result?.failed)?'renewal_notice_needs_review':null,
   hint:'if the last error is email_service_not_configured, set up the email service in Settings → Email; nothing was sent or counted against a customer. Otherwise the Hub\'s logs on Railway name each subscription and why ("Intel renewal notices need review"). Check it in Stripe: a plan, price or coupon that no longer matches its introductory agreement is not emailed until it does.'});
const renewalNoticeTimer=setInterval(()=>void sendRenewalNotices(),renewalNoticeEveryMs);renewalNoticeTimer.unref();void sendRenewalNotices();
// Whether Intel answers: its readiness check and home page every five minutes (server/intel-watch.mjs). Intel can't say it is down.
const marketingTimer=setInterval(()=>void marketingReports.tick(), 5*60_000);
marketingTimer.unref();
void marketingReports.tick();
const watchIntel=intelWatch();
const checkIntel=()=>failures.guard('intel.uptime',"CareMetric Intel's website",()=>watchIntel.tick(),{hint:'check the Intel service and its database on Railway (Deployments, then Logs).'});
const intelTimer=setInterval(()=>void checkIntel(),intelWatchEveryMs);intelTimer.unref();void checkIntel();
// A delivery the email service refused outright reports `stopped` instead of throwing (server/bulk-email.mjs refusalStreak).
const deliverEmail=()=>failures.guard('email.bulk_delivery','Bulk email delivery',()=>announcements.tick(),
  {failedWhen:result=>result?.stopped?'email_service_refusing':null,hint:'check the email service in Settings → Email and its key on Railway; delivery resumes on its own once a message goes out.'});
const emailTimer=setInterval(()=>void deliverEmail(),60*1000);emailTimer.unref();void deliverEmail();
// Started: from here a stray rejection is logged and the Hub keeps running; an uncaught exception is logged and still stops it.
guardProcess();
server.requestTimeout=130000; server.headersTimeout=15000;
server.listen(Number(process.env.PORT || 8080),'0.0.0.0');
// A second signal while the first is still closing connections must not end the pool again: pg rejects that, and the
// unhandled rejection would crash the shutdown it interrupts.
let stopping=false;
for(const signal of ['SIGTERM','SIGINT']) process.on(signal,() => { if(stopping)return; stopping=true; clearInterval(marketingTimer); settings.stop(); connections.stop(); clearInterval(billingTimer); clearInterval(catalogTimer); clearInterval(cleanupTimer); clearInterval(courseTimer); clearInterval(aiTimer); clearInterval(agentTimer); clearInterval(emailTimer); clearInterval(optOutTimer); server.close(() => { void pool.end(); }); });
