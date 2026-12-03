// A closed category is context for feature selection only. The database maps the stored title, never a name or mailbox.
export const growthRecipientRoleFeature = 'platform.agents.growth-recipient-role.v1';
const categories = Object.freeze(['executive','marketing_lead','outreach','admissions','strategy','clinical','unknown']);
export const safeRecipientRole = value => categories.includes(value) ? value : 'unknown';
