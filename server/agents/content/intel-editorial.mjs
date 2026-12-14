// Owner-approved editorial strategy (2026-12-01). Internal guidance, not new product claims or release authority.
import { intelVisualGuidance } from './intel-visual.mjs';

export const intelContentMix = Object.freeze([
  Object.freeze({ kind: 'product_demonstration', weight: 40 }),
  Object.freeze({ kind: 'market_insight', weight: 25 }),
  Object.freeze({ kind: 'founder_education', weight: 15 }),
  Object.freeze({ kind: 'brand', weight: 10 }),
  Object.freeze({ kind: 'conversion', weight: 10 }),
]);
export const intelWeeklyThemes = Object.freeze([
  'Monday: short, concrete product demonstration',
  'Tuesday: verified healthcare market insight with source and release',
  'Wednesday: founder-led educational perspective within the approved founder facts',
  'Thursday: useful guide, workflow, or market research method',
  'Friday: brand or conversion creative with an approved, matching destination',
]);
export const intelEditorialGuidance = `CareMetric Intel editorial direction (internal, not copy to publish):
- Favor problem-led, benefit-led product demonstrations over abstract feature lists. Show an actual decision the workflow supports: targeting possible referral sources, evaluating competitors, understanding the market, recording outreach and referrals, preparing an outcomes packet, or planning team activity. Use the current product catalog and approved fact sheet; do not invent screenshots, metrics, testimonials, claims or live integrations.
- Across a rolling editorial cycle, allocate creative production effort approximately ${intelContentMix.map(item => `${item.kind.replaceAll('_', ' ')} ${item.weight}%`).join(', ')}. These are creative planning weights, not publishing counts, spend, new schedules or campaign permissions.
- Weekly themes (adapt to the existing configured post slots): ${intelWeeklyThemes.join('; ')}. Rotate care settings nationwide across home health, hospice, skilled nursing, personal care homes and assisted living. Avoid treating personal care as Pennsylvania-only or treating assisted living and personal care as interchangeable.
- Include market entry and geographic expansion regularly in the existing industry rotation. Demonstrate county research and Site Finder for founders and expanding operators, with appropriate reporting periods, service-line and territory coverage. Use the free county report as the initial conversion step. Do not change approved audiences or publication gates.
- Make short videos answer one question with one concrete workflow and one next step. Rotate several reviewed professional office backgrounds for the founder avatar; never repeat one set for an entire batch. Maintain Ember branding, branded office environments, captions, and the shared closing card listing all five primary markets. No permanent square corner-logo overlay. Reuse successful backgrounds rather than commissioning one per clip. Do not fake app UI: use reviewed actual Intel recordings or screenshots with no patient or personal information; hold a screen demonstration if that evidence is unavailable.
- Use the broad all-markets flagship for general organic distribution and broad paid audiences; reserve sector-specific commercials for verified matching audiences under the separate distribution gate. This guidance never authorizes activation, publication, budget increases, or bypassing the owner review.
- Learn from competitor positioning privately, but never name competitors in creative, reproduce their claims, copy their material, or treat their reported customer results as Intel results. Use the current approved facts and matching destination; do not publish price comparisons until billing/catalog discrepancies are resolved.

${intelVisualGuidance}`;
