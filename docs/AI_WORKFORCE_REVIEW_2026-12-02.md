# AI workforce review: intelligence, knowledge and running itself

Reviewed December 2, 2026, against Hub `main` at `cf5df99`.

- **Production figures:** read only, on December 2, for the 30 days before it. No message text, name or address was read.
- **Code:** in one pull request, with one migration (`20261202120000_agent_effort.sql`). It changes no budget, no approval and no
  permission.
- **Not verified here:** no live model call could be made from the review, so nothing below is a measured change in the quality of what
  the team writes. The tests that need a database run only in the pull request's checks.

**The owner's ask:** a thorough review of the AI workforce, with the highest intelligence working on everything, so the business
comes close to running itself, and above all the marketing, the advertising and the emails. During the review the owner chose the
model: Claude Opus 5.5 for all of it.

## Answer in one paragraph

- **The team was not short of rules. It was short of room, of reach and of knowledge of its reader.**
- **Room.** The model's reasoning and its answer shared one limit, so the answers that needed the most thought were the ones cut off.
  A weaker model mended and judged what the top model wrote.
- **Reach.** The prompt cache expired before the next call nearly every time, so the team paid to resend its whole briefing with almost
  every email. That is what made the top model look too expensive to use everywhere.
- **Knowledge.** Everything the writers read was about the products. Nothing said how a referral reaches a provider, who the reader is,
  or what they are judged on.
- **Its own instructions contradicted its own checks** in six places, so work was written, refused and handed to you.
- All of that is fixed in this pull request. Every agent now runs on Claude Opus 5.5 with room to reason, at about the same cost as
  before, inside the same daily budgets.
- **What this does not fix:** 95 cold emails in the two weeks to November 30 drew no reply. Better writing helps, but that is a question
  of offer and audience too, and the emails going out now are your own copy in Instantly, which this review did not touch.

## The team on December 2

All 11 agents are active and set to act. Spending is for the 30 days before the review.

| Agent | Model before | Effort before → now | Daily budget | Spent in 30 days | Paid calls |
| --- | --- | --- | --- | --- | --- |
| Marketing Manager | Sonnet 5.5, with first emails and briefs on Opus 5.5 | medium → high | $15.00 | $124.70 | 2,947 |
| Creative Director | Opus 5.5, with variants on Sonnet 5.5 | medium → high | $3.00 | $8.62 | 210 |
| Content Marketer | Sonnet 5.5 | medium → high | $1.50 | $0.72 | 8 |
| Social Media Manager | Sonnet 5.5 | medium → high | $4.00 | $0.68 | 6 |
| Chief of Staff | Sonnet 5.5 | low (unchanged) | $1.00 | $0.12 | 4 |
| SEO Analyst | Haiku 5.5 | low → medium | $0.50 | $0.01 | 6 |
| Support Concierge | Sonnet 5.5 | medium → high | $3.00 | $0.01 | 1 |
| Sales Executive | Sonnet 5.5 | medium → high | $3.00 | $0.00 | 0 |
| Account Manager | Haiku 5.5 | low (unchanged) | $0.50 | $0.00 | 0 |
| Growth Manager | Haiku 5.5 | not set (unchanged) | $0.50 | $0.00 | 0 |
| Platform Engineer | Haiku 5.5 | low (unchanged) | $0.50 | $0.00 | 0 |

Every one of them now runs on Claude Opus 5.5. The Marketing Manager is 92% of the spending, and nine of the eleven agents made fewer
than ten paid calls in a month, so putting the top model everywhere costs almost nothing outside the Marketing Manager.

## What the review found

### 1. The answers that needed the most thought were the ones cut off

Claude Opus 5.5 reasons before it answers, and that reasoning counts toward the same token limit as the answer.

- The reader that scores each first email was cut off 9 times in 30 days, at low effort, with limits of 1,500 and 4,000 tokens. An email
  whose review is cut off has no score.
- The week's social plan used 7,344 and 7,368 of its 8,000 tokens. One more post would not have fitted.
- Raising effort without raising the limit would have made both worse.

### 2. The prompt cache was written and almost never read

The team sends the same long briefing (its instructions, the fact sheet, a product catalog) with every call, and marks it to be cached
for five minutes. Its calls are further apart than that.

| Call | Calls in 30 days | Paid to write the whole cache again | Tokens each time | Usual gap between calls |
| --- | --- | --- | --- | --- |
| First email, on Opus | 145 | 135 | about 42,600 | 15 minutes |
| Account brief | 102 | 102 | about 19,600 | 20 minutes |
| Creative concept | 11 | 10 | | |

The Marketing Manager ran out of its $15 on 3 days, and 99 calls were refused. Most of that money bought the same 42,600 tokens again.

### 3. A weaker model mended and judged the top model's work

- A first email written from a brief was written on Opus, while a setting was on. Every other email, and the one repair after a failed
  check, was written on Sonnet at medium effort.
- The reader that decides whether an email needs a rewrite read on Sonnet at low effort.
- Creative variants, social replies, ad copy and article outreach were written on Sonnet beside concepts written on Opus.
- Support reply drafts were written on Sonnet with no effort set, and a draft that was cut off could be posted as it stood.

### 4. Budget reservations were about four times too large

Before each call the Hub sets aside the worst it could cost. It sized the prompt by its length in bytes, which is about four times the
real token count for English. With room to reason added, that would have refused calls the day's budget could easily afford.

### 5. The writers knew the products and almost nothing about the reader

- The fact sheet and the catalogs are thorough about what each product does and what each care setting can do with it.
- Nothing a model was shown named an admissions director or a clinical liaison, said how a patient or a resident reaches each kind of
  provider, or said what a reader in each role is judged on.
- The marketing playbook's table of opening questions by role is good, and no model reads it, because the playbook names competitors.
- One stale fact: the enrollment freeze line told the writer to check the freeze's status on cms.gov before mentioning it. The writers
  cannot look anything up. CMS extended the freeze from November 12, 2026.

### 6. Six instructions contradicted the checks

Each of these made the team write something its own check then refused, or that was simply wrong.

| Where | The instruction said | The check or the fact says |
| --- | --- | --- |
| Sales Executive, on cost and on the next step | Offer Intel "founding member pricing", which "keeps the starting price" | Refused as a retired offer since November 29. Intel's offer is an introductory plan rate. |
| Creative Director, on offers | Intel's "founding member pricing (the price never goes up)" may be stated; the trial "includes everything Pro does" | The same refusal. Intel has no Pro plan. |
| Creative goals | An offer ad is "the Founders Sale", for every product. Data news sends people to "the free market report for their agency" | The Founders Sale is CareBase's. The agency market report was retired on November 19 for the county report. |
| Email writer, on voice | Write in the first person: "I", "my agency" | "My agency" is refused: the founder manages a company and owns no agency. |
| Email reader, on the rules | The writer must never mention the SSVI | The writer had never been told. |
| Learning memo, on an unclear ask | "End with one plain question" | A first email may not ask a question. |

Three more, of the same kind:

- **The trial play** told the Account Manager that an Intel plan "bills automatically" when the trial ends. Since November 23 a trial
  with no card simply ends.
- **The email reader** read every first email as a home health or hospice owner would, a nursing home's included.
- **The Sales Executive's checks** refused correct answers: a plain "no, we don't guarantee that", the name of Intel's own AI Assistant,
  and the county a prospect had asked about.

### 7. The strategist advised something the company does not do

The weekly note for the week of November 23 said to "offer to walk the agency through its own report". CareMetric sells in writing and
does no personal demos, and the strategist had never been told. Its rules also read only the Hub's own cold emails, so now that
Instantly does the sending, a week with nothing sent from the Hub would have been reported as "no single stage of the funnel held the
week back".

### 8. Support search ignored short words

It matched a question to the help guides on words of four letters or more. "How do I fax the MAR?" matched nothing and was left for a
person. So would a question about a PDF, a CSV, a PIN or pay.

## What changed

### Intelligence

- **One model.** Every tier of every agent is Claude Opus 5.5 (`agentModels`). The tier names stay, so nothing in the database changes.
- **Effort.** High for the six agents whose work a customer or the public reads, and medium for the SEO Analyst
  (`20261202120000_agent_effort.sql`). The email reader reads at medium effort.
- **Room to reason.** Every call gets 8,000 tokens for reasoning on top of the room for its answer.
- **Time.** A call has three minutes, and the long ones (the week's social plan, an article) five. A task has ten minutes, where it had
  four.
- **No weaker hand on the work.** Every email, its repair and its rewrite are written on the same model at the same effort. The setting
  "Write first emails on the top model" is retired: there is nothing left to choose.
- **Support replies.** Drafts are written on Opus 5.5 at high effort with room to reason, and a draft that is cut off is tried again
  instead of posted. Settings → Customer support → AI answer quality can put them back on Sonnet.

### Cost

- **An hour-long cache** for the email writer, the account brief and the catalogs. Writing it costs twice the input price instead of
  1.25 times, and it is then read at a twentieth of the price for the next hour.
- **Reservations sized by a real count.** The Hub asks the provider to count the prompt (free), and falls back to the byte bound when it
  cannot.

### Knowledge

- **The reader's world** (`server/agents/content/market.mjs`): how patients and residents reach home health agencies, hospices, nursing
  homes, and assisted living and personal care homes; who the reader is in six roles, what each is judged on and a question each would
  recognize; the words they use; what shapes their year. Every writer reads it at the end of the fact sheet. It is written out in
  [GTM_FACTS.md](GTM_FACTS.md#the-readers-world) for you to correct.
- It is background for choosing what to say, never something to state. It holds no number (the checks would let a writer quote it), no
  claim wording (an ad could then make the claim) and no competitor's name, and a test keeps it that way.
- **The enrollment freeze** line now says CMS extended the freeze in November, and tells the writer never to say when it ends.

### Instructions that agree with the checks

- Every contradiction in section 6 is corrected, and `server/agents/prompt-consistency.test.mjs` now holds the instructions to what the
  checks enforce.
- The Sales Executive may say no, name Intel's AI Assistant and name the county a prospect asked about.
- The email reader reads as the kind of organization the email went to.
- The strategist is told how CareMetric sells, and a move that proposes a call, a meeting, a demo or a personal walkthrough is refused.
  A week with nothing sent from the Hub is reported as nothing to measure.
- Support search matches three-letter words, as whole words.

## What was looked at and left alone

| Item | Why it stays |
| --- | --- |
| Budgets, what each agent may do alone, and every approval | They are your controls. Section "Decisions for you" says which I would change. |
| Your cold email copy in Instantly | It is yours, word for word, and a test pins it. |
| The keyword rules that file a support message as billing or cancellation | They are cautious on purpose: a false alarm costs you a glance. 16 of about 46 messages in 30 days were filed as billing, and the rule that matched is not recorded, so nobody can say how many were really billing. Recording it is the next step, before any rule is loosened. |
| The recipient's job title in the email writer | The contact's title is stored, and the writer is not given it. Emails are addressed to the organization on purpose, and passing the title needs a database change that could not be tested here. Worth doing next: the reader's world tells the writer what to do with a role. |
| The earlier email's text in a follow-up | A follow-up is written from its plan, without seeing what the first email said. Same reason. |
| Today's date in the email writer | Code already chooses the one dated reason an email may give. |
| A fallback model, streaming, and effort above high | No measured need. |
| The Instagram image fallback | It would fail on an image that is not a JPEG. All five of your brand images are JPEGs. |
| The 20% text warning on ad images | It is a warning, and every asset comes to you for review already. |

## Decisions for you

1. **Read [The reader's world](GTM_FACTS.md#the-readers-world).** You know this work better than anything written there. Correct what
   is not how it is, and tick the two boxes under "Owner confirmation" in GTM_FACTS.md.
2. **Reconnect your LinkedIn profile.** Founder posts fail with `linkedin_token_invalid`.
3. **Leave the Marketing Manager's $15 a day for one week, then look.** It ran out on 3 of 30 days. The cache change should stop that
   on its own. If it still runs out, raise it on the AI team page.
4. **Decide what you still want to approve.** In 30 days you reviewed 106 creative assets yourself (21 rejected), and on December 2
   there were 10 assets, 21 social posts and 14 growth emails waiting for you. That queue is the largest thing between today and a
   business that runs itself. Organic social posts are the safest kind to let go on their own first (AI team page). Paid ads and
   budget increases should keep waiting for you.
5. **Check your Instagram bio.** Instagram posts say "the link is in the bio". Nothing in the Hub sets that link.
6. **Check the freeze again in May 2027**, and update Intel's own dated CMS notices, which live in the Intel repository.

## What to expect

- **Cost:** about the same to a third more than today's roughly $135 a month, and never more than the daily budgets allow ($32.50 a
  day across all agents, unchanged). The Marketing Manager's research and scoring calls cost about twice as much on Opus as on Sonnet;
  the cache change takes more than that off its emails and briefs. This is an estimate from 30 days of usage, not a measurement.
- **Speed:** calls take longer at high effort. Nothing the team does is waited on by a person in real time except a support reply
  draft, which is why that one can be set back to Sonnet.
- **Quality:** expected to rise, and not measured. The next weekly strategy note and the reader's scores are where to look.

## After this merges

The migration `20261202120000_agent_effort.sql` must be applied to production. Until it is, the agents run on Opus 5.5 at their old
effort.

## How it was checked

- The full server test suite and the build pass locally (`npm run check`).
- The Sales Executive's checks were run against the answers they had refused, before and after, and against answers they must still
  refuse (a guarantee, a claim to be a person).
- Tests that need a database, and the migration's own test, run only in the pull request's checks.
- The enrollment freeze was confirmed from three published summaries of the Federal Register notices:
  [American Hospital Association](https://www.aha.org/news/headline/2026-05-13-cms-announces-6-month-enrollment-moratorium-home-health-and-hospice-providers),
  [Baker Donelson](https://www.bakerdonelson.com/cms-extends-home-health-and-hospice-enrollment-moratoria-but-lets-existing-providers-expand-within-limits)
  and [CHAP](https://chapinc.org/hospice-and-home-health-moratoria/).
