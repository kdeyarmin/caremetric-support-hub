/**
 * The weekly strategist's rules (owner decision 2026-11-16; the review's "one binding constraint at the top of the Monday scorecard").
 *
 * Pure. The week's funnel for CareMetric Intel goes in (private.growth_strategy_facts, counts only); out come the candidate binding
 * constraints, each scored 0 to 100 from the figures alone, with the figures behind it and a move written by code. The model picks one
 * and says it better; when it cannot, the top candidate goes as written here. A candidate never appears without the figures that make it
 * one, so the strategist can only name a constraint the week shows.
 *
 * The funnel, in order: agencies found (roster, discovery) → strong fits with an address the team may write to → addresses that are
 * deliverable → first emails sent (the daily cap) → read and answered (report opens, replies) → trials → activated trials → paying. Two
 * things can hold any stage: the Marketing Manager's daily budget and the owner's own approvals.
 */

// strategist.4 (2026-11-19): Intel is described as for every kind of organization that depends on referrals, not home health and hospice alone.
// strategist.5 (workforce review, 2026-12-02): the strategist is told how CareMetric sells (self-serve, in writing), and a move that
// proposes a call, a meeting, a demo or a personal walkthrough is refused: the note for the week of November 23 advised offering "to walk
// the agency through its own report".
// strategist.6 (marketing review, 2026-12-06): it reads the Instantly campaigns' week too. The state launches send Intel's cold email
// from Instantly, and the strategist read the Hub's own sends only, so a week of Instantly campaigns read as a week with nothing sent.
export const strategistVersion = 'strategist.6';

/** The constraints the strategist can name, in funnel order, with the label the scorecard shows. */
export const constraintLabels = Object.freeze({
  deliverability: 'Email is bouncing',
  supply: 'Too few agencies ready to write to',
  reach: 'Strong fits with no address',
  permission: 'Addresses waiting for your permission',
  volume: 'The daily cold-email cap',
  engagement: 'First emails are not read or answered',
  conversion: 'Interest is not becoming trials',
  activation: 'Trials are not reaching first value',
  // Team review 2026-11-17, stage 5 (20261117240000_support_truth.sql: the notes accept it).
  paying: 'Trials are ending unpaid',
  budget: 'The Marketing Manager\'s daily budget',
  approvals: 'Proposals waiting for you',
});

/** The figures a move can be judged by next Monday. */
export const watchLabels = Object.freeze({
  bounceRate: 'hard bounces as a share of cold emails sent',
  ready: 'strong fits ready for a first email',
  strongNoContact: 'strong fits with no usable address',
  awaitingPermission: 'strong fits whose address is waiting for your permission',
  firstSent: 'first emails sent',
  openRate: 'agencies that opened their report, per first email delivered',
  replies: 'replies',
  trialStarts: 'trial starts',
  activated: 'activated trials',
  paid: 'new paying customers',
  budgetDays: 'days the Marketing Manager ran out of budget',
  approvals: 'proposals waiting for you',
  // The Instantly campaigns' week (platform.agents.strategist-instantly.v1, 20261206120000_strategist_instantly.sql).
  instantlySent: 'emails the Instantly campaigns sent',
  instantlyReplies: 'replies to the Instantly campaigns',
  instantlyBounceRate: 'hard bounces as a share of the emails the Instantly campaigns sent',
});

/** The figures to watch that only a database declaring platform.agents.strategist-instantly.v1 accepts in a note. */
export const instantlyWatch = Object.freeze(['instantlySent', 'instantlyReplies', 'instantlyBounceRate']);

const n = value => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.floor(Number(value)) : 0);
const pct = (part, whole) => (whole > 0 ? Math.round((100 * part) / whole) : 0);
const clamp = value => Math.max(0, Math.min(100, Math.round(value)));

/** The week's figures as the rules and the model read them: whole numbers and whole percents only. */
export function weekFigures(facts) {
  const e = facts?.email ?? {}, p = facts?.prospects ?? {}, c = facts?.conversion ?? {}, s = facts?.spend ?? {}, i = facts?.instantly ?? {};
  const steps = p.noContactSteps ?? {}, finder = facts?.addresses?.finder ?? {};
  // Cold emails attempted in the week, counted by message as the bounce guard counts them; delivery events can lag or be missing.
  const sent = Math.max(n(e.sent), n(e.delivered) + n(e.bounced));
  return {
    strong: n(p.strong), ready: n(p.strongReachable), strongNoContact: n(p.strongNoContact), awaitingPermission: n(p.strongAwaitingPermission), briefed: n(p.briefed),
    rosterOpen: n(facts?.roster?.unresolved), rosterResolved: n(facts?.roster?.resolvedInWeek),
    checked: n(facts?.addresses?.checked), unanswered: n(facts?.addresses?.unanswered),
    // Where the strong fits with no usable address stopped, as of the read (they add up to strongNoContact), and the people finder's week.
    noWebsite: n(steps.noWebsite), notSearched: n(steps.notSearched), unnamed: n(steps.unnamed), unmatched: n(steps.unnamedUnmatched),
    namedNoAddress: n(steps.namedNoAddress), finderSearched: n(finder.searched), finderFound: n(finder.found), checksRanOutDays: n(finder.ranOutDays),
    serverConfirmed: n(finder.confirmed), serverRefused: n(finder.refused), serverAcceptsAll: n(finder.acceptsAll), serverNoAnswer: n(finder.noAnswer),
    addressChecks: n(facts?.settings?.addressChecks),
    firstSent: n(e.firstSent), followups: n(e.followups), sent, delivered: n(e.delivered), bounced: n(e.bounced), bounceRate: pct(n(e.bounced), sent),
    complaints: n(e.complaints), replies: n(e.replies), reportViews: n(e.reportViews), openRate: pct(n(e.reportViews), n(e.firstSent)),
    capDays: n(e.capDays), cap: n(facts?.settings?.coldEmailCap), waiting: n(e.approvedWaiting ?? e.waiting),
    limitDays: n(e.limitDays), productLimit: n(facts?.settings?.productDailyLimit),
    trialStarts: n(c.trialStarts), activated: n(c.activated), paid: n(c.paid),
    // Counted trials that ended with nothing paid (platform.agents.support-truth.v1). The facts' `noCard` (Intel trials with no card yet)
    // is no longer judged: since 2026-11-23 an Intel trial starts without a card, and one is added only to keep the plan after it.
    trialsLost: n(c.trialsLost),
    spendDollars: Math.round(n(s.marketingCents) / 100), budgetDollars: Math.round(n(s.budgetCents) / 100), budgetDays: n(s.budgetDays),
    approvals: n(facts?.approvals),
    // The bounce guard's own window (since the owner last saved it or resumed): cold emails sent and hard bounces.
    guardSent: facts?.guard?.on ? n(facts.guard.sent) : 0, guardBounced: facts?.guard?.on ? n(facts.guard.bounced) : 0,
    // The Instantly campaigns' week, every campaign in the workspace (as the Instantly bounce guard reads them); 0 when it was not read.
    instantlySent: n(i.sent), instantlyReplies: n(i.replies), instantlyBounced: n(i.bounced), instantlyBounceRate: pct(n(i.bounced), n(i.sent)),
    instantlyUnsubscribed: n(i.unsubscribed),
  };
}

/** The figures that are counts of the week itself; the others (strong fits, drafts waiting, approvals, the cap) are as of the read. */
export const snapshotFigures = Object.freeze(['strong', 'ready', 'strongNoContact', 'awaitingPermission', 'rosterOpen', 'waiting', 'cap', 'productLimit', 'approvals', 'budgetDollars', 'guardSent', 'guardBounced',
  'noWebsite', 'notSearched', 'unnamed', 'unmatched', 'namedNoAddress', 'addressChecks']);
export const weekOnly = figures => Object.fromEntries(Object.entries(figures).filter(([key]) => !snapshotFigures.includes(key)));

/**
 * The candidates for the week, most binding first. Each: { key, score, evidence, headline, move, watch }. `previous` is the week before
 * (its figures make "two weeks running" possible); either may be missing. Below 20 a candidate is not offered.
 */
export function candidates(facts, previous = null) {
  const f = weekFigures(facts);
  const before = previous ? weekFigures(previous) : null;
  const twoWeeksSent = f.sent + (before?.sent ?? 0);
  const list = [];
  const add = (key, score, evidence, headline, move, watch) => { if (score >= 20) list.push({ key, score: clamp(score), evidence, headline, move, watch }); };

  // Mailbox providers judge a sender by complaints and hard bounces before anything else: nothing below matters while they are high.
  if (f.complaints > 0) {
    add('deliverability', 100, { complaints: f.complaints, sent: f.sent },
      `${f.complaints === 1 ? 'Someone' : `${f.complaints} people`} marked a cold email as spam last week.`,
      'Hold the cap where it is, read the complaint on Growth, and set "Check an address before the first email" to Strict until a clean week.', 'bounceRate');
  } else if (f.sent >= 10 && f.bounceRate >= 2) {
    // Bounces the bounce guard's own window no longer shows (at least 10 sent since, under 2% bounced) weigh half: the week's bounces
    // came before the owner switched the checks on.
    const since = f.guardSent >= 10 && f.guardBounced * 100 < 2 * f.guardSent;
    add('deliverability', (f.bounceRate >= 5 ? 90 : 60) / (since ? 2 : 1),
      { bounced: f.bounced, sent: f.sent, bounceRate: f.bounceRate, rule: 2, ...(f.guardSent ? { guardSent: f.guardSent, guardBounced: f.guardBounced } : {}) },
      `${f.bounced} of ${f.sent} cold emails bounced for good (${f.bounceRate}%), above the 2% rule for raising the cap${since ? `; ${f.guardBounced} of the ${f.guardSent} sent since the bounce guard's window began did` : ''}.`,
      'Keep "Most cold emails a day" where it is and confirm the sending domain\'s SPF, DKIM and DMARC records before sending more.', 'bounceRate');
  }
  // The Instantly campaigns bounce: their own mailboxes and lists, so their own move. One deliverability candidate only, the worse one.
  if (f.instantlySent >= 10 && f.instantlyBounceRate >= 2) {
    const score = f.instantlyBounceRate >= 5 ? 90 : 60;
    const hub = list.findIndex(item => item.key === 'deliverability');
    // On equal scores the worse bounce rate is the one offered.
    if (hub < 0 || list[hub].score < score || (list[hub].score === score && f.instantlyBounceRate > f.bounceRate)) {
      if (hub >= 0) list.splice(hub, 1);
      add('deliverability', score, { instantlyBounced: f.instantlyBounced, instantlySent: f.instantlySent, instantlyBounceRate: f.instantlyBounceRate, rule: 2 },
        `${f.instantlyBounced} of ${f.instantlySent} emails the Instantly campaigns sent bounced for good (${f.instantlyBounceRate}%), above the 2% rule for sending more.`,
        'Keep the Instantly campaigns\' daily limits where they are, and add no new state until the bouncing campaign\'s list is cleaned in Instantly.', 'instantlyBounceRate');
    }
  }
  // Nothing to send: the agencies ready for a first email ran out.
  if (f.waiting === 0 && f.ready < 10) {
    add('supply', f.ready === 0 ? 85 : 75 - f.ready * 3, { ready: f.ready, waiting: f.waiting, rosterOpen: f.rosterOpen, rosterResolved: f.rosterResolved },
      `Only ${f.ready} strong-fit ${f.ready === 1 ? 'agency was' : 'agencies were'} ready for a first email, and none was waiting.`,
      f.rosterOpen > 0 ? `Raise "Most roster agencies to look up a day" (Settings → Customer growth): ${f.rosterOpen} roster agencies still have no confirmed website.`
        : 'Widen discovery to the next state the roster covers.', 'ready');
  }
  // Strong fits the team cannot write to because no address was found. Where they stopped decides the move: more address checks help
  // only when the people finder ran out of them (the first note asked to double a limit of 100 that was never reached); otherwise the
  // step that lost the most of them is named, with what can move it.
  if (f.strong >= 10) {
    const share = pct(f.strongNoContact, f.strong);
    const reach = reachMove(f, facts?.settings?.addressMode, facts?.prospects?.noContactSteps != null);
    add('reach', share >= 50 ? 40 + share / 2 : share, { strong: f.strong, strongNoContact: f.strongNoContact, share, ...reach.evidence },
      `${f.strongNoContact} of ${f.strong} strong-fit agencies (${share}%) have no address the team may write to${reach.headline}.`, reach.move, 'strongNoContact');
  }
  // Strong fits whose address was found and waits for your permission: the people finder no longer looks past it, so only your
  // decision (or handing named contacts over to the team) moves them.
  if (f.awaitingPermission >= 5) {
    const share = pct(f.awaitingPermission, Math.max(f.strong, 1));
    add('permission', 40 + Math.min(share, 50), { strong: f.strong, awaitingPermission: f.awaitingPermission, share },
      `${f.awaitingPermission} strong-fit ${f.awaitingPermission === 1 ? 'agency has an address' : 'agencies have an address'} waiting for your permission.`,
      'Decide the addresses waiting on Growth, or hand named contacts over to the team on the AI team page.', 'awaitingPermission');
  }
  // A daily limit held sending back on most days while approved drafts waited and bounces stayed low. Two limits apply: Intel's own
  // "Maximum messages per day" (Growth), which the send claim checks first, and the cold-email cap shared with CareBase. Each is judged
  // by the days it was itself reached; the one reached on more days (on a tie, the lower) is raised, and the other too only when it was
  // also reached on most days. The settings stop at 100.
  const capHeld = f.capDays >= 4 && f.cap > 0, productHeld = f.productLimit > 0 && f.limitDays >= 4;
  if ((capHeld || productHeld) && f.waiting >= 5 && f.sent >= 20 && f.bounceRate < 2 && f.complaints === 0) {
    const product = productHeld && (!capHeld || f.limitDays > f.capDays || (f.limitDays === f.capDays && f.productLimit <= f.cap));
    const limit = product ? f.productLimit : f.cap, days = product ? f.limitDays : f.capDays;
    if (limit < 100) {
      const next = Math.min(100, Math.max(limit + 5, Math.min(limit * 2, 25)));
      const capMove = `"Most cold emails a day" (Settings → Customer growth) from ${f.cap} to ${next}`;
      const productMove = `Intel's "Maximum messages per day" (Growth) from ${f.productLimit} to ${next}`;
      const raises = product ? [productMove, ...(capHeld && f.cap < next ? [capMove] : [])] : [capMove, ...(productHeld && f.productLimit < next ? [productMove] : [])];
      add('volume', 50 + days * 5, { capDays: f.capDays, limitDays: f.limitDays, cap: f.cap, productLimit: f.productLimit, waiting: f.waiting, bounceRate: f.bounceRate, suggestedCap: next },
        `${product ? `Intel's own limit of ${f.productLimit} emails a day` : `The cold-email cap of ${f.cap} a day`} was reached on ${days} of 7 days with ${f.waiting} approved drafts waiting and ${f.bounceRate}% bounces.`,
        `Raise ${raises.join(' and ')}.`, 'firstSent');
    }
  }
  // Delivered but not read or answered: the message, not the list. Judged over two weeks, sends, replies and opens alike, so one quiet
  // week is not called a pattern. While report opens are not recorded (Settings → Customer growth), none is counted, which is not zero
  // opens: the rule then rests on replies alone and says opens are unknown.
  const firstTwoWeeks = f.firstSent + (before?.firstSent ?? 0), viewsTwoWeeks = f.reportViews + (before?.reportViews ?? 0);
  const openTwoWeeks = pct(viewsTwoWeeks, firstTwoWeeks);
  const opensKnown = facts?.settings?.reportViews !== false;
  if (twoWeeksSent >= 30 && f.replies + (before?.replies ?? 0) === 0 && (!opensKnown || openTwoWeeks < 10)) {
    add('engagement', 55 + Math.min(twoWeeksSent, 100) / 5,
      opensKnown ? { sentTwoWeeks: twoWeeksSent, firstTwoWeeks, replies: 0, reportViewsTwoWeeks: viewsTwoWeeks, openRateTwoWeeks: openTwoWeeks } : { sentTwoWeeks: twoWeeksSent, replies: 0 },
      opensKnown ? `${twoWeeksSent} cold emails in two weeks drew no reply, and ${viewsTwoWeeks} ${viewsTwoWeeks === 1 ? 'agency' : 'agencies'} opened its report.`
        : `${twoWeeksSent} cold emails in two weeks drew no reply; report opens are not being recorded, so whether they were read is unknown.`,
      opensKnown ? 'Read the reader\'s weakest sentences on Growth and change the first email\'s offer, not its wording.'
        : 'Turn on recording report opens (Settings → Customer growth), and read the reader\'s weakest sentences on Growth.', opensKnown ? 'openRate' : 'replies');
  }
  // The Instantly campaigns delivered but drew no reply, over two weeks. Opens can be recorded (Track opens in Instantly campaigns)
  // but an open is approximate, so replies alone decide. Offered only when both weeks were read (a week that could not be read is not a week without replies)
  // and the Hub's own emails did not already make the message the constraint.
  const instantlyTwoWeeks = f.instantlySent + (before?.instantlySent ?? 0);
  const instantlyBothRead = facts?.instantly != null && previous?.instantly != null;
  if (instantlyBothRead && !list.some(item => item.key === 'engagement') && instantlyTwoWeeks >= 30 && f.instantlyReplies + (before?.instantlyReplies ?? 0) === 0) {
    add('engagement', 55 + Math.min(instantlyTwoWeeks, 100) / 5, { instantlySentTwoWeeks: instantlyTwoWeeks, instantlyReplies: 0 },
      `${instantlyTwoWeeks} emails from the Instantly campaigns in two weeks drew no reply.`,
      'Change what the first Instantly email offers, not its wording: lead with the free trial, or with the free county report if the trial led.', 'instantlyReplies');
  }
  // Interest without trials: replies to either sender.
  const allReplies = f.replies + f.instantlyReplies;
  if (!list.some(item => item.key === 'conversion') && (allReplies >= 2 || (opensKnown && f.reportViews >= 5)) && f.trialStarts === 0) {
    add('conversion', 55 + Math.min(allReplies * 5 + f.reportViews, 30),
      { replies: f.replies, ...(f.instantlyReplies ? { instantlyReplies: f.instantlyReplies, allReplies } : {}), reportViews: f.reportViews, trialStarts: 0 },
      `${allReplies} ${allReplies === 1 ? 'reply' : 'replies'} and ${f.reportViews} report ${f.reportViews === 1 ? 'open' : 'opens'} last week, and no trial started.`,
      // The report-opener move reaches nobody when the replies came from Instantly and no report was opened.
      f.instantlyReplies > 0 && f.reportViews === 0 ? 'Answer each reply to the Instantly campaigns with a direct trial offer in one step.'
        : 'Make the second email to agencies that opened their report a direct trial offer with one step.', 'trialStarts');
  }
  // Trials that never reach first value.
  if (f.trialStarts + (before?.trialStarts ?? 0) >= 2 && f.activated + (before?.activated ?? 0) === 0) {
    add('activation', 70, { trialStarts: f.trialStarts + (before?.trialStarts ?? 0), activated: 0 },
      `${f.trialStarts + (before?.trialStarts ?? 0)} trials started in two weeks and none reached first value.`,
      'Let the Account Manager\'s welcome and mid-trial emails go out on their own (AI team → Account emails): they point each trial to the one step that shows its own county.', 'activated');
  }
  // Trials that end with nothing paid.
  const lostTwoWeeks = f.trialsLost + (before?.trialsLost ?? 0);
  if (lostTwoWeeks >= 1) {
    add('paying', 50 + Math.min(lostTwoWeeks * 10, 40), { trialsLostTwoWeeks: lostTwoWeeks },
      `${lostTwoWeeks} ${lostTwoWeeks === 1 ? 'trial' : 'trials'} ended in two weeks with nothing paid.`,
      'Turn on the ended-trial check-in (Settings → Customer growth → Win-back and cancellation emails) and read what the replies say got in the way.', 'paid');
  }
  if (f.budgetDays >= 3) {
    add('budget', 45 + f.budgetDays * 5, { budgetDays: f.budgetDays, budgetDollars: f.budgetDollars, spendDollars: f.spendDollars },
      `The Marketing Manager ran out of its $${f.budgetDollars} daily budget on ${f.budgetDays} of 7 days.`,
      'Raise the Marketing Manager\'s daily budget on the AI team page, or lower "Most account briefs a day" (Settings → Customer growth).', 'budgetDays');
  }
  if (f.approvals >= 10) {
    add('approvals', 40 + Math.min(f.approvals, 40), { approvals: f.approvals },
      `${f.approvals} proposals were waiting for you at the end of the week.`,
      'Clear the approvals queue, or let the kinds you always approve go on their own on the AI team page.', 'approvals');
  }
  return list.sort((a, b) => b.score - a.score || Object.keys(constraintLabels).indexOf(a.key) - Object.keys(constraintLabels).indexOf(b.key));
}

/**
 * The reach constraint's move, from where the strong fits with no usable address stopped (facts.prospects.noContactSteps) and the people
 * finder's week (facts.addresses.finder). Returns the headline's tail, the move and the evidence. A raise of "Most address checks a day"
 * is offered only when the finder ran out of the day's checks on two or more days.
 */
export function reachMove(f, addressMode = 'verify', known = true) {
  const settings = 'Settings → Customer growth';
  const importStep = 'on Growth ("Import a list of prospects")';
  if (f.checksRanOutDays >= 2 && f.addressChecks > 0 && f.addressChecks < 500) {
    const next = Math.min(500, Math.max(f.addressChecks + 10, f.addressChecks * 2));
    return { evidence: { checksRanOutDays: f.checksRanOutDays, addressChecks: f.addressChecks, suggestedChecks: next },
      headline: `; the people finder ran out of address checks on ${f.checksRanOutDays} of 7 days`,
      move: `Raise "Most address checks a day" (${settings}) from ${f.addressChecks} to ${next}.` };
  }
  const steps = { unnamed: f.unnamed, namedNoAddress: f.namedNoAddress, noWebsite: f.noWebsite, notSearched: f.notSearched };
  const [step, count] = Object.entries(steps).sort((a, b) => b[1] - a[1])[0];
  const evidence = { ...steps, ...(f.unmatched ? { unmatched: f.unmatched } : {}), checksRanOutDays: f.checksRanOutDays,
    ...(f.addressChecks ? { addressChecks: f.addressChecks } : {}) };
  // Facts from before the steps were counted: say nothing about why, and offer no raise.
  if (!known || count === 0) {
    return { evidence: f.addressChecks ? { addressChecks: f.addressChecks, checksRanOutDays: f.checksRanOutDays } : {}, headline: '',
      move: `Read on Growth who the people finder named at the highest-fit of them, and import the work addresses you know ${importStep}.` };
  }
  if (step === 'unnamed') {
    return { evidence, headline: `; the people finder named nobody at ${count} of them${f.unmatched ? `, ${f.unmatched} not matched to a Medicare record` : ''}`,
      move: `Import the owner's or administrator's work address you know for the highest-fit of them ${importStep}; no daily limit held the finder back.` };
  }
  if (step === 'namedNoAddress') {
    if (addressMode !== 'verify') {
      return { evidence, headline: `; at ${count} of them the people finder named someone but found no address`,
        move: `Set "Finding people's addresses" (${settings}) to also guess and check addresses with the business's mail server.` };
    }
    const servers = f.serverAcceptsAll + f.serverNoAnswer;
    return { evidence: { ...evidence, serverAcceptsAll: f.serverAcceptsAll, serverNoAnswer: f.serverNoAnswer },
      headline: `; at ${count} the finder named someone but no mail server confirmed an address${servers ? ` (${f.serverAcceptsAll} accept any, ${f.serverNoAnswer} no answer)` : ''}`,
      move: `Import the named people's work addresses you know ${importStep}; their mail servers cannot confirm a guessed one.` };
  }
  if (step === 'noWebsite') {
    return { evidence, headline: `; ${count} of them have no website of their own to search`,
      move: `Raise "Most roster agencies to look up a day" (${settings}) so more of them get a confirmed website.` };
  }
  return { evidence, headline: `; the people finder has not reached ${count} of them yet`,
    move: 'Leave the people finder running: it has not reached them yet, and no daily limit held it back.' };
}

/** Every number the model may write: the week's figures, the week before's, the candidates' evidence and any `extra` it was given. */
export function allowedNumbers(facts, previous, list, extra = []) {
  const values = new Set([7, ...extra.filter(Number.isFinite)]);
  for (const figures of [weekFigures(facts), previous ? weekFigures(previous) : null]) for (const value of Object.values(figures ?? {})) values.add(value);
  for (const candidate of list) for (const value of Object.values(candidate.evidence)) if (Number.isFinite(value)) values.add(value);
  return values;
}

/** Why a text may not go: a number not in the figures, an address, a link or a person's name prefix. Null when it may. */
export function textProblem(text, numbers) {
  const value = String(text ?? '');
  if (/@|https?:\/\/|www\./i.test(value)) return 'contact_detail';
  if (/\b(?:Mr|Mrs|Ms|Dr)\.\s/.test(value)) return 'personal_information';
  for (const match of value.replace(/(\d),(\d{3})\b/g, '$1$2').matchAll(/\d+(?:\.\d+)?/g)) if (!numbers.has(Number(match[0]))) return 'unlisted_number';
  return null;
}
