import { Activity, Bot, Boxes, Inbox, LayoutDashboard, Send, SlidersHorizontal, UserPlus, type LucideIcon } from "lucide-react";

export interface OwnerDestination { to: string; label: string; keywords?: string }
export interface OwnerWorkspace { label: string; icon: LucideIcon; destinations: readonly OwnerDestination[] }
const item = (to: string, label: string, keywords = ""): OwnerDestination => ({ to, label, keywords });

/** One owner-facing home for each workflow. Legacy URLs remain valid; this only changes presentation. */
export const ownerWorkspaces: readonly OwnerWorkspace[] = [
  { label: "Dashboard", icon: LayoutDashboard, destinations: [item("/admin", "Business dashboard", "home control center decisions urgent"), item("/overview", "Support overview")] },
  { label: "Analytics", icon: Activity, destinations: [item("/admin/analytics", "Performance", "traffic visitors signups trials conversions metrics reporting"), item("/admin/analytics?view=finance", "Financial performance", "revenue expenses operating margin profit costs spending"), item("/admin/portfolio", "Portfolio reports", "rollup coverage")] },
  { label: "Customers & leads", icon: UserPlus, destinations: [item("/admin/leads", "Leads", "inquiries prospects signups"), item("/admin/billing", "Customers & subscriptions", "stripe invoices discounts billing plans pricing trials"), item("/admin/billing?tab=customers", "Customer accounts", "organizations tenants invitations")] },
  { label: "Marketing", icon: Send, destinations: [item("/admin/growth", "Campaigns & outreach", "prospects sequences email marketing seo articles search social paid ads"), item("/admin/launches", "State launches", "instantly mailboxes hunter"), item("/admin/email", "Bulk email", "newsletter mailing list"), item("/admin/creative", "Content & creative", "images videos brand posts"), item("/admin/settings#settings-ads", "Advertising budgets", "google meta linkedin spend campaign budget"), item("/admin/settings#settings-social", "Social connections", "facebook instagram linkedin tokens ads accounts") ] },
  { label: "AI Workforce", icon: Bot, destinations: [item("/admin/team", "Workforce", "agents approvals decisions automation social media manager tasks activity audit budget"), item("/admin/settings#settings-agents", "Workforce preferences", "notifications summary automation")] },
  { label: "Communications", icon: Inbox, destinations: [item("/communications", "Inbox", "email chat sms texts customer messages replies"), item("/cases", "Support cases", "tickets issues requests"), item("/phone", "Phone messages", "voicemail calls")] },
  { label: "Applications", icon: Boxes, destinations: [item("/admin/apps", "Manage applications", "products access users training organizations"), item("/products", "Products & contacts"), item("/knowledge", "Knowledge articles"), item("/manuals", "User manuals"), item("/learn", "Learning library"), item("/library", "Course authoring"), item("/imports/docstudio", "Material imports")] },
  { label: "Settings", icon: SlidersHorizontal, destinations: [item("/admin/settings", "Business preferences", "email contact alerts budget security notifications"), item("/admin/system", "System health", "technical control center integrations credentials status"), item("/admin/settings?technical=1", "Technical maintenance", "api versions identifiers railway AWS analytics integration configuration"), item("/phone-numbers", "Phone numbers & routing", "twilio sms"), item("/integration", "App connections"), item("/admin/go-live-readiness", "Readiness checks"), item("/admin/settings?technical=1#settings-billing", "Billing maintenance", "intel first year introductory rates release switch pricing rollout"), item("/self-service", "Customer center"), item("/account/profile", "My profile & training"), item("/security", "Account security", "password mfa")] },
];

export function ownerWorkspace(pathname: string, search = "", hash = "") {
  // The settings page is shared by workflows; keep the active group meaningful on deep links.
  if (pathname === "/admin/settings") {
    if (hash === "#settings-social" || hash === "#settings-ads") return ownerWorkspaces[3];
    if (hash === "#settings-agents") return ownerWorkspaces[4];
    return ownerWorkspaces[7];
  }
  if (pathname === "/admin/tenants") return ownerWorkspaces[2];
  const exact = pathname + search + hash;
  const matches = ownerWorkspaces.flatMap(workspace => workspace.destinations.map(destination => ({ workspace, destination })));
  const direct = matches.find(entry => entry.destination.to === exact);
  if (direct) return direct.workspace;
  return matches.filter(({ destination }) => !/[?#]/.test(destination.to) && (pathname === destination.to || (destination.to !== "/admin" && pathname.startsWith(destination.to + "/"))))
    .sort((a, b) => b.destination.to.length - a.destination.to.length)[0]?.workspace;
}

export function ownerSearch(query: string): OwnerDestination[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return ownerWorkspaces.flatMap(workspace => workspace.destinations.filter(destination => terms.every(term =>
    (workspace.label + " " + destination.label + " " + (destination.keywords ?? "")).toLowerCase().includes(term))));
}

/** A submitted search is kept in router state, not added to query strings or sent to unrelated services. */
export function ownerSearchText(state: unknown): string {
  if (!state || typeof state !== "object" || !("ownerSearch" in state) || typeof state.ownerSearch !== "string") return "";
  return state.ownerSearch.trim().slice(0, 100);
}
