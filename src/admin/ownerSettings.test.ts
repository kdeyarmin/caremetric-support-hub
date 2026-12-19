import { describe, expect, it } from "vitest";
import { isEssentialSetting, isMaintenanceView } from "./ownerSettings";

describe("business settings presentation", () => {
  it("keeps budgets, approval preferences and pause controls visible", () => {
    for (const key of ["agents.enabled", "growth.send", "ads.monthly_budget_cents", "growth.owner_sequence_batch_approve"]) expect(isEssentialSetting(key), key).toBe(true);
  });
  it("shows the Microsoft Advertising card's client ID and customer ID beside it, in the owner view", () => {
    for (const key of ["ads.microsoft_client_id", "ads.microsoft_customer_id"]) expect(isEssentialSetting(key), key).toBe(true);
  });
  it("defaults infrastructure and newly introduced settings to maintenance", () => {
    for (const key of ["email.ses_region", "social.linkedin_api_version", "billing.intel_catalog_url", "billing.intel_price_sync", "analytics.google_intel_property", "future.unknown"]) expect(isEssentialSetting(key), key).toBe(false);
  });
  it("preserves guided connection and analytics deep links", () => {
    expect(isMaintenanceView("", "")).toBe(false);
    expect(isMaintenanceView("", "#settings-ads")).toBe(false);
    expect(isMaintenanceView("", "#settings-social")).toBe(true);
    expect(isMaintenanceView("", "#settings-analytics")).toBe(true);
    expect(isMaintenanceView("?technical=1", "")).toBe(true);
  });
});
