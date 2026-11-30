import { describe, expect, it } from "vitest";
import { ownerWorkspace, ownerWorkspaces, ownerSearch, ownerSearchText } from "./ownerWorkspaces";
import { visibleNavSections } from "./navigation";

describe("owner workspace navigation", () => {
  it("has eight main destinations and preserves every original owner navigation route", () => {
    expect(ownerWorkspaces).toHaveLength(8);
    const routes = ownerWorkspaces.flatMap(workspace => workspace.destinations.map(item => item.to));
    const original = visibleNavSections({ staff: true, platformAdmin: true, organizationBilling: false }).flatMap(section => section.items.map(item => item.to));
    for (const path of original) expect(routes, path).toContain(path);
    expect(new Set(routes).size).toBe(routes.length);
  });
  it("keeps deep links in the right workspace without confusing the dashboard with nested pages", () => {
    expect(ownerWorkspace("/admin")?.label).toBe("Dashboard");
    expect(ownerWorkspace("/admin/billing/customers/tenant-1")?.label).toBe("Customers & leads");
    expect(ownerWorkspace("/admin/settings", "", "#settings-social")?.label).toBe("Marketing");
    expect(ownerWorkspace("/admin/settings", "?technical=1")?.label).toBe("Settings");
    expect(ownerWorkspace("/admin/analytics", "?view=finance")?.label).toBe("Analytics");
    expect(ownerWorkspace("/library/courses/new")?.label).toBe("Applications");
    expect(ownerWorkspace("/admin/unknown")).toBeUndefined();
  });
  it("finds destinations by everyday terminology", () => {
    expect(ownerSearch("LinkedIn").map(item => item.to)).toContain("/admin/settings#settings-social");
    expect(ownerSearch("profit").map(item => item.to)).toContain("/admin/analytics?view=finance");
    expect(ownerSearch("approvals").map(item => item.to)).toContain("/admin/team");
    expect(ownerSearch("   ")).toEqual([]);
  });
});

describe("owner search handoff", () => {
  it("accepts only bounded text in router state", () => {
    expect(ownerSearchText({ ownerSearch: " Maple Care " })).toBe("Maple Care");
    expect(ownerSearchText({ ownerSearch: "x".repeat(200) })).toHaveLength(100);
    expect(ownerSearchText({ ownerSearch: 2 })).toBe("");
    expect(ownerSearchText(null)).toBe("");
  });
});
