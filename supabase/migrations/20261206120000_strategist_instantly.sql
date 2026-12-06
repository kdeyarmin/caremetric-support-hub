-- The weekly strategist reads the Instantly campaigns (marketing review, December 6, 2026).
--
-- Why. Since the first state launch, CareMetric Intel's cold email goes out from Instantly campaigns. The strategist read the Hub's own
-- cold emails only (private.growth_strategy_facts), so a week of Instantly campaigns read as a week with nothing sent, and nothing it
-- named could be judged by Instantly's figures.
--
-- What. The Hub server reads each week's Instantly figures itself (sent, replies, hard bounces; counts only, summed over the workspace's
-- campaigns) and judges them beside the Hub's own (server/agents/strategist). A note can now name three of them as the figure to watch
-- next Monday: instantlySent, instantlyReplies and instantlyBounceRate. No constraint is added: an Instantly week can be bouncing
-- (deliverability), go unanswered (engagement) or bring replies without trials (conversion), which the notes already accept.
--
-- Nothing is read, sent or stored differently by this migration; it only widens the figures a note may watch.
set local lock_timeout = '10s';

alter table private.agent_strategy_notes drop constraint if exists agent_strategy_notes_watch_check;
alter table private.agent_strategy_notes add constraint agent_strategy_notes_watch_check check (watch in (
  'bounceRate', 'ready', 'strongNoContact', 'awaitingPermission', 'firstSent', 'openRate', 'replies', 'trialStarts', 'activated', 'paid', 'budgetDays', 'approvals',
  'instantlySent', 'instantlyReplies', 'instantlyBounceRate'));
