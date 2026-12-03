// Only a closed, reconstructed object can enter the writer. No historical text or identifiers.
export const growthOutreachContinuityFeature = 'platform.agents.growth-outreach-continuity.v1';
const focuses = Object.freeze(['referral_sources','territory','competitors','visit_prep','hospital_outcomes','slipping_sources']);
export function safePreviousOutreach(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.previouslySent !== true) return null;
  return { previouslySent: true, plannedFocus: focuses.includes(value.plannedFocus) ? value.plannedFocus : 'unknown' };
}
