// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import { OwnerSidebar, OwnerWorkspaceTools } from "./OwnerWorkspaceNav";
import { ownerSearchText } from "./ownerWorkspaces";
afterEach(cleanup);
function SearchReceipt(){const location=useLocation();return <output data-testid="search-receipt">{location.pathname+location.search+" | "+ownerSearchText(location.state)}</output>;}
describe("owner workspace shell",()=>{
  it("shows eight top-level links and groups secondary links under More",()=>{
    render(<MemoryRouter initialEntries={["/admin/settings"]}><nav aria-label="Primary"><OwnerSidebar onNavigate={()=>{}}/></nav><OwnerWorkspaceTools products={[]} cases={[]}/></MemoryRouter>);
    expect(within(screen.getByRole("navigation",{name:"Primary"})).getAllByRole("link")).toHaveLength(8);
    const workspace=screen.getByRole("navigation",{name:"Settings workspace"});
    const more=within(workspace).getByText("More").closest("details")!;
    expect(more.open).toBe(false);
    fireEvent.click(within(workspace).getByText("More"));
    expect(more.open).toBe(true);
    expect(within(more).getByRole("link",{name:"Account security"}).getAttribute("href")).toBe("/security");
  });
  it("passes customer search to its existing workspace without putting the search text into the URL",()=>{
    render(<MemoryRouter initialEntries={["/admin"]}><OwnerWorkspaceTools products={[]} cases={[]}/><SearchReceipt/></MemoryRouter>);
    fireEvent.change(screen.getByRole("searchbox",{name:"Find in the Hub"}),{target:{value:"Maple Care"}});
    fireEvent.click(screen.getByRole("link",{name:"Search customer accounts for “Maple Care”"}));
    expect(screen.getByTestId("search-receipt").textContent).toBe("/admin/billing?tab=customers | Maple Care");
  });
});
