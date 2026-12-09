-- The Creative Director's daily budget goes from $3.00 to $5.00 (owner decision, 2026-12-09).
-- In the week after the December 2 workforce update it ran out of its $3.00 on December 5 and
-- December 7, and six of its runs stopped part way. It spent under $3.00 on every other day.
--
-- The AI team page (hub.set_agent_budget) needs the owner's signed-in session, so the owner chose
-- this reviewed change instead. It only raises a budget still at the $3.00 it started with: a budget
-- the owner has already changed on the page is left as it is. The audit entry records the change
-- the way the page does, with no actor because no one was signed in.

with raised as (
  update private.agents
  set daily_budget_cents = 500, updated_at = now()
  where key = 'creative_director' and daily_budget_cents = 300
  returning key
)
insert into private.audit_events (actor_id, action, entity_type, metadata)
select null, 'agent.budget', 'agent',
  jsonb_build_object('agent', key, 'from', 300, 'to', 500,
    'reason', 'Owner decision 2026-12-09: ran out of its daily budget on December 5 and 7.')
from raised;
