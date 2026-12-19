/** Explicit owner-facing allowlist. New settings are maintenance-only until reviewed. */
const essential = new Set([
  "agents.enabled", "agents.owner_email", "agents.daily_summary", "agents.summary_hour", "agents.approvals_right_away",
  "support.chat", "support.ai_automation", "support.unanswered_hours",
  "email.postal_address", "email.growth_from_name",
  "growth.send", "growth.cold_email_daily_cap", "growth.people_per_organization", "growth.roster_states",
  "growth.inbound_followup", "growth.bounce_guard_percent", "growth.owner_sequences", "growth.owner_sequence_batches",
  "growth.owner_sequence_batch_approve", "outreach.instantly_states", "outreach.instantly_daily_limit",
  "billing.customer_purchasing", "ads.monthly_budget_cents", "ads.flight_days",
  // The Microsoft Advertising card's own inputs, shown beside it in Paid ads (Codex review of #514: the card asked for a hidden field).
  "ads.microsoft_client_id", "ads.microsoft_customer_id",
  "social.target_cost_cents", "social.max_daily_budget_cents", "creative.enabled", "creative.daily_render_cap",
]);
export const isEssentialSetting = (key: string) => essential.has(key);
export const isMaintenanceView = (search: string, hash: string) => new URLSearchParams(search).get("technical") === "1" || ["#settings-social", "#settings-analytics"].includes(hash);
