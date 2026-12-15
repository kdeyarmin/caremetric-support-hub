import { transaction } from '../sms-auth.mjs';
import { attemptFor } from './task-context.mjs';

/**
 * The Hub server's only path to the AI team tables. hub_app_server holds no table
 * privilege (supabase/migrations/20261102120000_agent_control_plane.sql), so every
 * method is one call to a private.agent_* security definer operation that refuses any
 * other role. Nothing here decides anything: the database keeps the rules (leases,
 * autonomy, idempotency, budgets) and this module only carries values to and from it.
 *
 * `fenced` is true when the database declares platform.agents.hardening.v1. Then a task's heartbeat
 * and finish quote the attempt it was claimed under (a worker whose lease ran out and whose task was
 * handed out again can no longer touch it), an action's settlement quotes the execution it started,
 * the ready list can be narrowed by kind before it is limited, and an execution that never began its
 * work can be handed back. Against a database without those operations the calls keep their old shape
 * and the extras are ignored, so a server can be deployed before the migration is applied.
 */
/** Work recovery (20261117180000_work_recovery.sql, review 2026-11-17): blocked images rendered again, and why an ad platform refused. */
export const workRecoveryFeature = 'platform.agents.work-recovery.v1';
/** Reach outside cold email (20261117250000_reach.sql, team review 2026-11-17, stage 6). */
export const reachFeature = 'platform.agents.reach.v1';
/**
 * Pause means pause, the AI team's monthly ceiling, proposals fenced by attempt and old-task pruning (20261210120000_pause_and_ceiling.sql,
 * AI workforce review 2026-12-09).
 */
export const ceilingFeature = 'platform.agents.pause-and-ceiling.v1';

export function sqlAgentStore(pool, { fenced = false, growthPriority = false, trialPath = false, growth = false, social = false, socialVideo = false, intelPaidVideo = false, intelPaidRelease = false, organicRelease = false, marketing = false, scorecard = false, creative = false, creativeData = false, creativeReview = false, ads = false, watchdog = false, handover = false, workRecovery = false, strategist = false, reach = false, summary = false, honestScoreboard = false, ceiling = false, instantlyLearning = false } = {}) {
  const call = (operation, args = []) => transaction(pool, async client =>
    (await client.query(`select ${operation}(${args.map((_, index) => `$${index + 1}`).join(', ')}) as result`, args)).rows[0].result);
  return {
    fenced,
    // A deferred growth message waits 15 minutes, or, with its reason (platform.agents.growth-priority.v1), until the next Eastern day
    // over the cap with "Send to the best prospects first" on, or the next opening of the send hours; a social post waits for its time
    // slot (platform.agents.social.v1).
    ...(growth || social || trialPath || intelPaidRelease ? { deferExecution:(actionId,execution,kind=null,reason=null)=>(kind==='social.intel_paid_video'
      ? (intelPaidRelease ? call('private.intel_paid_release_defer',[actionId,execution]) : false)
      : String(kind??'').startsWith('social.')
      ? (social ? call('private.social_schedule',[actionId,execution]) : false)
      // A customer email refused for the day's cap or the growth contact gap waits (platform.agents.trial-path.v1).
      : kind === 'email.send' ? (trialPath ? call('private.agent_lifecycle_defer',[actionId,execution,reason]) : false)
      : (growth ? (growthPriority ? call('private.growth_defer_action',[actionId,execution,reason]) : call('private.growth_defer_action',[actionId,execution])) : false)) } : {}),
    ...(social ? {
      /** Targets with an open social action ("kind:target"), so a change is never proposed twice. */
      socialOpenTargets: () => call('private.social_open_targets'),
      /** Holds a proposed or approved post until its `scheduledFor`. */
      socialSchedule: (actionId, execution = null) => call('private.social_schedule', [actionId, execution]),
    } : {}),
    // The owner's 2026-11-15 hand-over (20261115200000_autonomy_handover.sql): an automatic approval re-checked when it is carried out, and
    // a live campaign's share of the month's number reserved before it is launched (and given back when it is not).
    ...(handover ? {
      actionTrusted: (actionId, execution) => call('private.agent_action_trusted', [actionId, execution]),
      adsLaunchReserve: (actionId, execution, dailyCents, leastCents, days) => call('private.ads_launch_reserve', [actionId, execution, dailyCents, leastCents, days]),
      adsLaunchRelease: (actionId, execution) => call('private.ads_launch_release', [actionId, execution]),
    } : {}),
    // A declared database ledger is not an authorization to start or activate an ad.
    ...(intelPaidVideo && handover && fenced ? {
      intelPaidVideoCheckpoint: (actionId, execution, event) => call('private.intel_paid_video_checkpoint', [actionId, execution, JSON.stringify(event)]),
      intelPaidVideoReceipts: (actionId, execution) => call('private.intel_paid_video_receipts', [actionId, execution]),
    } : {}),
    ...(intelPaidRelease && handover && fenced ? {
      intelPaidReleaseContext: (actionId, execution) => call('private.intel_paid_release_context', [actionId, execution]),
      intelPaidReleaseFile: (actionId, execution) => call('private.intel_paid_release_file', [actionId, execution]),
      intelPaidReleaseCheckpoint: (actionId, execution, event) => call('private.intel_paid_release_checkpoint', [actionId, execution, JSON.stringify(event)]),
      intelPaidReleaseFinish: (actionId, execution, receipt) => call('private.intel_paid_release_finish', [actionId, execution, JSON.stringify(receipt)]),
    } : {}),
    ...(socialVideo ? {
      /** Durable upload/publish intent, fenced by the current action execution and its approved video asset. */
      socialVideoStage: (actionId, execution, phase = 'read', providerId = null) => call('private.social_video_stage', [actionId, execution, phase, providerId]),
    } : {}),
    ...(organicRelease && socialVideo && fenced ? {
      socialReleaseReady: (actionId, execution) => call('private.intel_organic_release_check', [actionId, execution]),
    } : {}),
    // The Creative Director (platform.agents.creative.v1). Briefs, assets and files are reached only through these operations.
    ...(creative ? {
      /** Marketing plan output with no creative yet: CareMetric's own words, product, platform and pillar. */
      creativePlanInputs: (days = 7) => call('private.creative_plan_inputs', [days]),
      /** Both brand kits, no file bytes. */
      /** Records a brief once per request key: `{ id, created, status }`. */
      creativeBriefCreate: brief => call('private.creative_brief_create', [JSON.stringify(brief)]),
      creativeBriefContext: id => call('private.creative_brief_context', [id]),
      // County snapshots and article links (20261113210000_creative_data.sql); absent until the database declares them.
      // The watchdog (20261113240000_agent_watchdog.sql).
      ...(watchdog ? { watchdogFacts: () => call('private.agent_watchdog_facts') } : {}),
      // Paid ads (20261113230000_ads_buildout.sql).
      ...(ads ? {
        adsConversionCandidates: (platform, limit) => call('private.ads_conversion_candidates', [platform, limit]),
        adsConversionRecord: (lead, platform, status, code) => call('private.ads_conversion_record', [lead, platform, status, code]),
        // How each lead found the website (20261210230000_lead_ad_clicks.sql): leads whose Google ad click is not looked up yet, and what
        // Google Ads reported for one. Before that migration, none.
        leadAdClicksDue: limit => call('private.lead_ad_clicks_due', [limit]).catch(error => (error?.code === '42883' ? [] : Promise.reject(error))),
        leadAdClickSave: (lead, click) => call('private.lead_ad_click_save', [lead, JSON.stringify(click)]),
        socialCampaignProposed: (kind, target) => call('private.social_campaign_proposed', [kind, target]),
        // 20261117120000_ads_flights.sql: read only while flights are on, which needs that migration's setting.
        adsMonthCampaigns: month => call('private.ads_month_campaigns', [month]),
        // Which platform last refused the team, and when it was last reconnected (20261117180000_work_recovery.sql).
        ...(workRecovery ? { adsPlatformRefusals: () => call('private.ads_platform_refusals') } : {}),
      } : {}),
      // Reach outside cold email (20261117250000_reach.sql, team review 2026-11-17, stage 6): interest read in a comment, leads per social
      // post, images with a warning about to lapse, and the roster's counties.
      ...(reach ? {
        socialInterestRecord: ({ platform, itemId, url = null, product = null, intent, ad = false }) => call('private.social_interest_record', [platform, itemId, url, product, intent, ad === true]),
        socialPostLeads: since => call('private.social_post_leads', [since]),
        creativeExpiringWarnings: hours => call('private.creative_expiring_warnings', [hours]),
        contentRosterCounties: limit => call('private.content_roster_counties', [limit]),
      } : {}),
      // Images blocked only by checks the 2026-11-17 release corrects, rendered once more (20261117180000_work_recovery.sql).
      ...(workRecovery ? { creativeRenderRequeue: visionOn => call('private.creative_render_requeue', [visionOn === true]) } : {}),
      ...(creativeData ? {
        creativeDataCounties: (perWeek, weekStart) => call('private.creative_data_counties', [perWeek, weekStart]),
        socialRecentArticles: days => call('private.social_recent_articles', [days]),
      } : {}),
      // Every county of the roster's states, least recently pictured first, and the vision review (20261116130000_creative_review.sql).
      ...(creativeReview ? {
        creativeDataCountiesAll: (perWeek, weekStart, counties) => call('private.creative_data_counties', [perWeek, weekStart, counties === null ? null : JSON.stringify(counties)]),
      } : {}),
      creativeBriefFinish: (id, status, result = null) => call('private.creative_brief_finish', [id, status, result === null ? null : JSON.stringify(result)]),
      creativeDraftsSave: (briefId, taskId, assets) => call('private.creative_drafts_save', [briefId, taskId, JSON.stringify(assets)]),
      /** Claims drafts to render within the day's cap: `{ claimed, renderedToday, cap }`. */
      creativeRenderClaim: (limit, dailyCap, products) => call('private.creative_render_claim', [limit, dailyCap, products]),
      creativeRenderJobs: (limit = 5) => call('private.creative_render_jobs', [limit]),
      creativeRenderJob: (assetId, job) => call('private.creative_render_job', [assetId, JSON.stringify(job)]),
      creativeRenderFinish: (assetId, outcome, file, contentType, compliance, meta = {}) =>
        call('private.creative_render_finish', [assetId, outcome, file, contentType, compliance === null ? null : JSON.stringify(compliance), JSON.stringify(meta ?? {})]),
      creativeReady: (limit, products) => call('private.creative_ready', [limit, products]),
      creativeLegacyReviews: (limit, products) => call('private.creative_legacy_reviews', [limit, products]),
      creativeLegacyReviewFinish: (assetId, actionId, updatedAt, sha256, compliance) =>
        call('private.creative_legacy_review_finish', [assetId, actionId, updatedAt, sha256, JSON.stringify(compliance)]),
      creativeLegacyReviewDefer: (assetId, actionId, updatedAt, sha256, reason) =>
        call('private.creative_legacy_review_defer', [assetId, actionId, updatedAt, sha256, reason]),
      creativeAssetProposed: (assetId, actionId) => call('private.creative_asset_proposed', [assetId, actionId]),
      /** The owner's logo or a screenshot, as bytes. */
      creativeBrandFile: id => call('private.creative_brand_file', [id]),
      creativeHandoff: (actionId, execution) => call('private.creative_handoff', [actionId, execution]),
      creativeRetire: (actionId, execution) => call('private.creative_retire', [actionId, execution]),
      /** Approved creative the Social Media Manager may use, for a product and platform. */
      creativeApproved: ({ product, platform, limit = 5 }) => call('private.creative_approved', [product, platform, limit]),
      creativeMarkLive: (assetId, ref) => call('private.creative_mark_live', [assetId, ref]),
      /** `{ contentType, bytes }` for an approved or live asset's public token, or null. */
      creativePublicFile: token => transaction(pool, async client => {
        const row = (await client.query('select content_type, bytes from private.creative_public_file($1)', [token])).rows[0];
        return row ? { contentType: row.content_type, bytes: row.bytes } : null;
      }),
      creativeLiveAssets: products => call('private.creative_live_assets', [products]),
      creativePerformanceSave: rows => call('private.creative_performance_save', [JSON.stringify(rows)]),
      creativeLearningsSave: rows => call('private.creative_learnings_save', [JSON.stringify(rows)]),
      creativeLeads: (since, until) => call('private.creative_leads', [since, until]),
      /** Intel leads from an ad or social link that names no asset, as their link names them (#368): { leads, trials, groups }. */
      creativeIntelCampaignLeads: (since, until) => call('private.creative_intel_campaign_leads', [since, until]),
      creativeOpenTargets: () => call('private.creative_open_targets'),
      /** Counts for the morning brief. */
      creativeBriefFacts: () => call('private.creative_brief_facts'),
    } : {}),
    // The owner's marketing switches (platform.agents.marketing.v1): the product keys switched on right now.
    ...(marketing ? { marketedProducts: () => call('private.marketed_products') } : {}),
    // The Chief of Staff's Monday scorecard (platform.agents.scorecard.v1).
    ...(scorecard ? {
      /** Whether the five weekly reports' scheduled runs email the owner beside the scorecard (the owner's setting; off by default). */
      individualReports: () => call('private.agent_individual_reports'),
      /** Per product, between `since` and `until`: county reports, trial sign-ups, first activations, outbound email outcomes and replies, and the AI spend. Counts only. */
      scorecardFacts: ({ since, until }) => call('private.agent_scorecard_facts', [since, until]),
      /** Each agent's period, for the scorecard's table of the team: jobs done and failed, actions carried out and failed, AI runs and
       *  spend (platform.agents.honest-scoreboard.v1). Counts only. */
      ...(honestScoreboard ? { scorecardTeam: ({ since, until }) => call('private.agent_scorecard_team', [since, until]) } : {}),
      // Each state launch campaign's state and kind of organization (20261210140000_instantly_learning.sql) for the Monday scorecard.
      ...(instantlyLearning ? { scorecardCampaigns: () => call('private.state_launch_campaign_map') } : {}),
    } : {}),
    // The weekly strategist (platform.agents.strategist.v1): the week's Intel funnel, counts only, and one note per reported week.
    ...(strategist ? {
      strategyFacts: ({ since, until }) => call('private.growth_strategy_facts', [since, until]),
      strategyNote: week => call('private.agent_strategy_note', [week]),
      strategySave: (week, note) => call('private.agent_strategy_save', [week, JSON.stringify(note)]),
      /** Whether the strategist's task is running or due within five minutes (the scorecard waits for its note while it is). */
      strategyPending: () => call('private.agent_strategy_pending'),
    } : {}),
    ...(growth ? { reserveBudget:(taskId,cents)=>call('private.growth_budget_reserve',[taskId,cents]),releaseBudget:id=>call('private.growth_budget_release',[id]),accountsPage: ({limit=200,offset=0}={})=>call('private.agent_accounts_page',[limit,offset]), notificationStatus: key=>call('private.growth_notification_status',[key]) } : {}),
    /** Turns due schedules of the given task kinds (the ones this server can handle) into tasks. */
    fireSchedules: (kinds, limit = 10) => call('private.agent_schedule_fire', [limit, kinds]),
    maintenance: () => call('private.agent_maintenance'),
    claim: (limit, leaseSeconds) => call('private.agent_task_claim', [limit, leaseSeconds]),
    heartbeat: (taskId, leaseSeconds, attempt = null) => (fenced && Number.isInteger(attempt)
      ? call('private.agent_task_heartbeat', [taskId, leaseSeconds, attempt])
      : call('private.agent_task_heartbeat', [taskId, leaseSeconds])),
    finish: (taskId, status, { result = null, errorCode = null, retryAt = null, attempt = null } = {}) => (fenced && Number.isInteger(attempt)
      ? call('private.agent_task_finish', [taskId, status, result, errorCode, retryAt, attempt])
      : call('private.agent_task_finish', [taskId, status, result, errorCode, retryAt])),
    enqueue: (agentKey, kind, requestKey, { payload = {}, priority = 5, dueAt = null, sourceKind = null, sourceRef = null, requiresSession = false } = {}) =>
      call('private.agent_task_enqueue', [agentKey, kind, requestKey, payload, priority, dueAt, sourceKind, sourceRef, requiresSession]),
    sessionTasks: (limit = 10) => call('private.agent_session_tasks', [limit]),
    claimSessionTask: (taskId, leaseSeconds) => call('private.agent_session_task_claim', [taskId, leaseSeconds]),
    startRun: (taskId, model, promptVersion) => call('private.agent_run_start', [taskId, model, promptVersion]),
    finishRun: (runId, outcome, usage = {}, summary = null, errorCode = null) =>
      call('private.agent_run_finish', [runId, outcome, usage, summary, errorCode]),
    budget: agentKey => call('private.agent_budget', [agentKey]),
    // Inside a task's handler the proposal quotes the attempt it runs for, and one from an attempt the task has moved past is refused
    // (task-context.mjs). Anywhere else, or before the migration, it is proposed as before.
    proposeAction: ({ taskId, runId = null, kind, targetKind = null, targetId = null, preview, input = {} }) => {
      const attempt = ceiling ? attemptFor(taskId) : null;
      return attempt === null
        ? call('private.agent_action_propose', [taskId, runId, kind, targetKind, targetId, preview, input])
        : call('private.agent_action_propose_current', [taskId, attempt, runId, kind, targetKind, targetId, preview, input]);
    },
    ...(ceiling ? {
      /** The team's month: `{ budgetCents, spentCents, monthStart }` (Settings → AI team → Most the AI team may spend a month). */
      teamBudget: () => call('private.agent_team_budget'),
      /** Removes up to `limit` old scheduled tasks that cost nothing and left nothing behind; returns how many. */
      pruneTasks: (limit = 500) => call('private.agent_tasks_prune', [limit]),
    } : {}),
    /** Approved actions ready to carry out, oldest first. `kinds` and `excludeKinds` narrow the list before the limit (hardened databases only). */
    readyActions: (limit = 10, { kinds = null, excludeKinds = null } = {}) => (fenced
      ? call('private.agent_actions_ready', [limit, kinds, excludeKinds])
      : call('private.agent_actions_ready', [limit])),
    beginExecution: actionId => call('private.agent_action_execution', [actionId]),
    /** `execution` is the number beginExecution reported for this start; a report for any other start is refused. */
    completeExecution: (actionId, ok, result = null, execution = null) => (fenced && Number.isInteger(execution)
      ? call('private.agent_action_executed', [actionId, ok, result, execution])
      : call('private.agent_action_executed', [actionId, ok, result])),
    /** Hands an execution that never began its work back to its approved state. False when the database cannot (not hardened) or it is no longer that execution. */
    releaseExecution: async (actionId, execution = null) => (fenced && Number.isInteger(execution)
      ? call('private.agent_action_release', [actionId, execution])
      : false),
    notifyBegin: ({ channel, severity, subject, body, dedupeKey, agentKey = null, taskId = null }) =>
      call('private.agent_notify_begin', [channel, severity, subject, body, dedupeKey, agentKey, taskId]),
    notifyFinish: (id, delivery, providerMessageId = null) => call('private.agent_notify_finish', [id, delivery, providerMessageId]),
    // The end-of-day summary (20261118120000_owner_summary.sql, platform.agents.owner-summary.v1).
    ...(summary ? {
      /** Records a message as held for the summary (`update` or `decision`) instead of sent. */
      notifyHold: (id, attention) => call('private.agent_notify_hold', [id, attention]),
      /** Between `since` and `until`: the team's work, what came in and went out, the approvals waiting by kind, and the alerts held or sent. Counts, kinds and alert subjects only. */
      summaryFacts: ({ since, until }) => call('private.agent_summary_facts', [since, until]),
      /** Where the last scheduled summary's window ended, or null before the first. */
      summaryCutoff: () => call('private.agent_summary_cutoff'),
      /** Whether a summary will be sent (the Chief of Staff is active and its summary scheduled): nothing is held while it will not. */
      summaryReady: () => call('private.agent_summary_ready'),
    } : {}),
    ownerContact: () => call('private.owner_contact'),
    /** Counts and times for the morning brief: what needs the owner, what the team did yesterday. No names, no text. */
    briefFacts: async () => {
      const facts = await call('private.agent_brief_facts');
      const withGrowth = growth ? { ...facts, customerGrowth: await call('private.growth_brief_counts') } : facts;
      // A failure to read the creative counts never holds back the brief: the section says they could not be read.
      return creative ? { ...withGrowth, creative: await call('private.creative_brief_facts').catch(() => ({ unavailable: true })) } : withGrowth;
    },
    /** Conversations whose newest inbound message has settled and nobody has answered or triaged. Ids and counts only. */
    conciergePending: ({ limit = 10, settleSeconds = 90, windowHours = 72, channels = null } = {}) =>
      call('private.agent_concierge_pending', [limit, settleSeconds, windowHours, channels]),
    conciergeRecoveryPending: ({ limit = 10, channels = null } = {}) =>
      call('private.agent_concierge_recovery_pending', [limit, channels]),
    conciergeAckPending: ({ limit = 10, channels = null } = {}) => call('private.agent_concierge_ack_pending', [limit, channels]),
    communicationFollowupSnapshot: ({ id, messageId }) => call('private.agent_communication_followup_snapshot', [id, messageId]),
    communicationReconcilePending: ({ limit = 10 } = {}) => call('private.agent_communication_reconcile_pending', [limit]),
    communicationReconcileSnapshot: ({ id, messageId }) => call('private.agent_communication_reconcile_snapshot', [id, messageId]),
    communicationNoticeDisposition: ({ id, messageId, taskId = null, attempt = null }) => call('private.agent_communication_notice_disposition', [id, messageId, taskId, attempt]),
    communicationReviewHandoff: ({ id, messageId, agentKey, category }) => call('private.agent_communication_review_handoff', [id, messageId, agentKey, category]),
    /**
     * The inbox sort (platform.agents.communications-junk.v1): whether a message may be read for junk (an email from a sender with no
     * CareMetric relationship, nothing waiting to be sent or approved for it), closing it as junk with a note under the Concierge's own
     * task (the kind closed, or null when the database refused), and the open conversations triaged without a sort. Ids only, never text.
     */
    communicationJunkEligible: ({ id, messageId }) => call('private.agent_communication_junk_eligible', [id, messageId]),
    communicationJunkDisposition: ({ id, messageId, taskId, attempt, kind }) => call('private.agent_communication_junk_disposition', [id, messageId, taskId, attempt, kind]),
    conciergeSortPending: ({ limit = 10 } = {}) => call('private.agent_concierge_sort_pending', [limit]),
    /**
     * Hands one prospect message to the Sales Executive when it is working and the message is a CareBase or Intel prospect's
     * (platform.agents.sales-executive.v1): `{ handoff: true, product }`, or `{ handoff: false, reason }`. Ids only, never text.
     */
    salesHandoff: ({ communicationId, messageId }) => call('private.sales_handoff', [communicationId, messageId]),
    /** A minimal view of one conversation (no contact details, no notes) with up to `messages` recent messages clipped to `chars`. */
    communicationSnapshot: ({ id, requestKey = null, messages = 0, chars = 2000 }) =>
      call('private.agent_communication_snapshot', [id, requestKey, messages, chars]),
    /** How many alerts whose dedupe key starts with `prefix` went out on `channel` (any when null) since `since`. */
    notificationCount: ({ prefix, channel = null, since }) => call('private.agent_notification_count', [prefix, channel, since]),
    /** A snapshot of every account's billing facts, usage and case counts for the weekly report: names and numbers, never a contact address. */
    accountsSnapshot: ({ limit = 200 } = {}) => call('private.agent_accounts_snapshot', [limit]),
    /**
     * The facts the customer emails need, per account and product (or one account and product): names, dates and flags, never an
     * address. Newest first, `limit` rows from `offset`; `truncated` says more rows follow this page.
     */
    lifecycleSnapshot: ({ limit = 200, tenant = null, product = null, offset = 0 } = {}) => call('private.agent_lifecycle_snapshot', [limit, tenant, product, offset]),
    /**
     * Records one approved customer email before it is sent and returns the one address it goes to (`{ state: 'ready', to }`), or why
     * it may not go (`no_address`, `suppressed`, `daily_limit`, `auto_send_off`), or what an earlier attempt recorded (`recorded`, `status`).
     * With no `unsubscribeHash` it only says whether a send was recorded (`recorded` or `unrecorded`) and changes nothing.
     */
    lifecycleBeginSend: ({ actionId, execution = null, unsubscribeHash }) => call('private.agent_lifecycle_begin_send', [actionId, execution, unsubscribeHash]),
    lifecycleFinishSend: ({ actionId, delivery, providerMessageId = null }) => call('private.agent_lifecycle_finish_send', [actionId, delivery, providerMessageId]),
    /** The owner-authored email ledger returns a prior outcome, or claims exactly one send of its immutable payload. */
    externalEmailBeginSend: ({ actionId, execution, claim = true }) => call('private.agent_external_email_begin_send', [actionId, execution, claim]),
    externalEmailFinishSend: ({ actionId, execution, delivery, providerMessageId = null }) => call('private.agent_external_email_finish_send', [actionId, execution, delivery, providerMessageId]),
    /** Lists approved/stale external emails; only the owner's command opts into recovering stale executions. */
    externalEmailReady: ({ limit = 10, recover = false } = {}) => call('private.agent_external_email_ready', [limit, recover]),
    /**
     * What the Content Marketer needs to choose a topic: its latest article action per topic, which of `slugs` another content
     * item already uses, recent inbox conversations counted by product and inquiry type (never text) and the months whose
     * outreach email is recorded.
     */
    contentState: (slugs = []) => call('private.agent_content_state', [slugs]),
    /** Publishes the article an approved content.publish action carries, as the AI assistant with the owner's approval. */
    contentPublish: (actionId, execution = null) => call('private.agent_content_publish', [actionId, execution]),
    /**
     * Autonomy steps the hourly task acts on: supervised ones whose week has ended (`due`), switches the owner has not been told about
     * (`announce`), and supervised ones with their code that end within a day (`soon`). Categories, labels and dates, nothing else.
     */
    autonomyDue: () => call('private.agent_autonomy_due'),
    /** Switches one due step to automatic, or says why not (`{ graduated: false, reason: 'not_due' | 'code_missing' }`). */
    autonomyGraduate: category => call('private.agent_autonomy_graduate', [category]),
    /** Records that the owner was told about the switch a step made at `automaticAt`, so it is not announced again. */
    autonomyAnnounced: (category, automaticAt) => call('private.agent_autonomy_announced', [category, automaticAt]),
    // The Account Manager's offers from the owner's menu (platform.agents.offers.v1).
    /** Switched-on offers with room left this month and the accounts that qualify: offer keys, slugs, names, dates and Stripe ids; never an address. */
    offerCandidates: (limit = 50) => call('private.agent_offer_candidates', [limit]),
    /** Checks one approved offer again and records it before Stripe is asked (`ready`), or says what an earlier attempt recorded or why not. */
    offerBegin: (actionId, execution = null) => call('private.agent_offer_begin', [actionId, execution]),
    /** Records a coupon offer's request before it is sent; the first one recorded is kept and returned, to be sent verbatim. */
    offerRequest: (actionId, execution, discounts) => call('private.agent_offer_request', [actionId, execution, JSON.stringify(discounts)]),
    /** Records Stripe's answer for a recorded offer: applied, refused (its place is given back) or unconfirmed. */
    offerSettle: (actionId, status) => call('private.agent_offer_settle', [actionId, status]),
    /** One health check for one product. The database decides when that opens or closes an incident. */
    probeRecord: ({ targetKey, ok, statusCode, latencyMs, failure = null, threshold = 2, agentKey = 'platform_engineer' }) =>
      call('private.agent_probe_record', [targetKey, ok, statusCode, latencyMs, failure, threshold, agentKey]),
    // The Growth Manager's reads (platform.agents.growth.v1). None returns a contact's name, address, phone number or message.
    /** Website leads the Growth Manager has not looked at yet, oldest first, from the last `windowHours`: ids, kinds and products only. Test leads never appear. */
    growthPending: ({ limit = 50, windowHours = 24 } = {}) => call('private.agent_growth_pending', [limit, windowHours]),
    /** One lead as an alert may name it: kind, product, organization, a few facts, where it came from and its conversation's reference. */
    growthLead: id => call('private.agent_growth_lead', [id]),
    /** Marks leads as looked at, so each is handled once. Returns how many were newly marked. */
    growthMarkSeen: ids => call('private.agent_growth_mark_seen', [ids]),
    /** One website lead into growth (20261113171000_growth_inbound.sql): what it did, never the person's details. */
    growthLeadCapture: id => call('private.growth_lead_capture', [id]),
    /** The Sales Executive's reading of one inbound message, which corrects the keyword reading of the same message. */
    growthReplyDisposition: (messageId, intent, objection = null) => call('private.growth_reply_disposition', [messageId, intent, objection]),
    /**
     * Lead conversations to remind the owner about: waiting at least the smallest of `steps` (minutes) and less than `maxMinutes`, whose
     * current step has not been reminded yet, the most recent first, each with its step. Reminded steps are left out before the limit.
     */
    growthUnanswered: ({ steps, maxMinutes, limit = 50 }) => call('private.agent_growth_unanswered', [steps, maxMinutes, limit]),
    /** Counts for the reports: leads by kind, product and source, trials, replies and what is still unanswered, between `since` and `until`. */
    growthFacts: ({ since, until }) => call('private.agent_growth_facts', [since, until]),
    /** Whether a test lead from `source` reached the Hub at or after `since`: the end of a lead form check. */
    leadProbeSeen: ({ source, since }) => call('private.agent_lead_probe_seen', [source, since]),
  };
}
