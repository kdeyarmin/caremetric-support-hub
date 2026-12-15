import { transaction, withSession } from '../sms-auth.mjs';

/** The state launch functions (20261128100000_state_launches.sql): the Hub server's own, and the owner's commands under the owner's session. */
export function stateLaunchStore(pool) {
  const run = (client, fn, args) => client.query(`select ${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as result`, args).then(r => r.rows[0].result);
  const server = (fn, args = []) => transaction(pool, db => run(db, fn, args));
  const owner = (token, fn, args = []) => withSession(pool, token, db => run(db, fn, args));
  // node-pg sends a JavaScript array as a Postgres array, not JSON: jsonb arguments that are arrays or objects go as JSON text.
  const json = value => JSON.stringify(value);
  return {
    next: () => server('private.state_launch_next'),
    save: (id, patch) => server('private.state_launch_save', [id, json(patch)]),
    addTargets: (id, rows) => server('private.state_launch_add_targets', [id, json(rows)]),
    pending: (id, limit) => server('private.state_launch_pending', [id, limit]),
    targetSave: (target, patch) => server('private.state_launch_target_save', [target, json(patch)]),
    leads: id => server('private.state_launch_leads', [id]),
    mark: (ids, status, note, campaign) => server('private.state_launch_mark', [json(ids), status, note, campaign]),
    event: (campaign, email, kind) => server('private.state_launch_event', [campaign, email, kind]),
    reportClaim: target => server('private.state_launch_report_claim', [target]),
    // The outreach guards (20261129110000_outreach_guards.sql): a claim given back when the report could not be sent, and the
    // business domains a launch already put in a campaign.
    reportRelease: target => server('private.state_launch_report_release', [target]),
    usedDomains: id => server('private.state_launch_used_domains', [id]),
    // The campaigns earlier launches of the same state built (20261207020000_state_launch_assisted_living.sql): a state chosen again
    // gathers only the kinds of organization none of them reached. Before that migration, none.
    // Instantly's people search (20261208020000_state_launch_instantly.sql): the lookups this month, and the facilities Hunter missed that
    // could not be asked about this time put back as they were. Before that migration, none (the people search stays off).
    instantlyUsed: () => server('private.state_launch_instantly_used').catch(error => (error?.code === '42883' ? null : Promise.reject(error))),
    returnMisses: id => server('private.state_launch_return_misses', [id]).catch(error => (error?.code === '42883' ? 0 : Promise.reject(error))),
    covered: id => server('private.state_launch_covered', [id]).catch(error => (error?.code === '42883' ? [] : Promise.reject(error))),
    // The next state on its own (20261207010000_state_launch_next_states.sql; launch.mjs autoQueue): the listed states in order, and those
    // Intel verified.
    autoRequest: (wanted, verified) => server('private.state_launch_auto_request', [json(wanted), json(verified)]),
    // The AI team's answers to Instantly replies (20261128200000_instantly_replies.sql; replies.mjs).
    replyContext: (campaign, email) => server('private.outreach_reply_context', [campaign, email]),
    // Each Instantly lead's hidden reference, to sign its report link with (20261211020000_outreach_link_refs_for.sql; link-refs.mjs).
    linkRefsFor: leadIds => server('private.outreach_link_refs_for', [json(leadIds)]).catch(error => (error?.code === '42883' ? {} : Promise.reject(error))),
    claimReport: (email, state) => server('private.outreach_report_claim', [email, state]),
    releaseReport: (email, state) => server('private.outreach_report_release', [email, state]),
    // Why an address may not be emailed now (suppressed or on do-not-contact), or null (20261129110000_outreach_guards.sql).
    emailStopped: email => server('private.outreach_email_stopped', [email]),
    // `dueAt` for a later try at a county report the reply asked for (replies.mjs reportFailed); null is now.
    enqueueReply: (requestKey, payload, dueAt = null) => server('private.agent_task_enqueue',
      ['sales_executive', 'outreach.reply', requestKey, json(payload), 4, dueAt, 'communication', 'instantly', false]),
    // One more try at a county report Intel could not send for a "yes" (launch.mjs targetReport), due at `dueAt`: the Marketing
    // Manager's task, on the agent task queue every kind shares. Null when the same reply already queued one.
    enqueueReport: (requestKey, payload, dueAt) => server('private.agent_task_enqueue',
      ['marketing_manager', 'outreach.report', requestKey, json(payload), 4, dueAt, 'communication', 'instantly', false]),
    list: token => owner(token, 'hub.state_launches'),
    detail: (token, id) => owner(token, 'hub.state_launch_detail', [id]),
    request: (token, state) => owner(token, 'hub.state_launch_request', [state]),
    approve: (token, id) => owner(token, 'hub.state_launch_approve', [id]),
    more: (token, id) => owner(token, 'hub.state_launch_more', [id]),
    lookUp: (token, id) => owner(token, 'hub.state_launch_instantly', [id]),
    // The website pass (20261208180000_state_launch_website_pass.sql). Before that migration, nothing opens.
    websiteOpen: () => server('private.state_launch_website_open').catch(error => (error?.code === '42883' ? null : Promise.reject(error))),
    // The end-of-day summary (20261208210000_state_launch_picture.sql). Before that migration, the summary says nothing about launches.
    picture: () => server('private.state_launch_picture').catch(error => (error?.code === '42883' ? null : Promise.reject(error))),
    // Campaigns the Hub built, so open tracking can be set on them (20261208220000). Before that migration, none.
    campaignIds: () => server('private.state_launch_campaign_ids').catch(error => (error?.code === '42883' ? [] : Promise.reject(error))),
    // Later batches in a state the owner already launched (20261210110000_state_launch_auto_start.sql): the open ready launch that may
    // start on its own, and starting it, or keeping why it waits. Before that migration, none.
    autoCandidate: () => server('private.state_launch_auto_candidate').catch(error => (error?.code === '42883' ? null : Promise.reject(error))),
    autoStart: (id, waiting = null) => server('private.state_launch_auto_start', [id, waiting]),
    websites: (token, id) => owner(token, 'hub.state_launch_websites', [id]),
    cancel: (token, id) => owner(token, 'hub.state_launch_cancel', [id]),
    campaign: (token, id, campaign, action) => owner(token, 'hub.state_launch_campaign', [id, campaign, action]),
  };
}
