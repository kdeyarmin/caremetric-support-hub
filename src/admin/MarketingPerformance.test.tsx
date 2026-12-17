// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {MarketingPerformance} from "./MarketingPerformance";
import {loadPerformanceCatalog,loadPerformanceReport,performanceCsv,type PerformanceOverview,type PerformanceReport} from "./marketingPerformanceClient";

vi.hoisted(()=>{vi.stubEnv("VITE_DEMO_MODE","true");});
vi.mock("./marketingPerformanceClient",async importOriginal=>({
  ...await importOriginal<typeof import("./marketingPerformanceClient")>(),
  loadPerformanceReport:vi.fn(),loadPerformanceCatalog:vi.fn(),
}));
afterEach(()=>{cleanup();vi.clearAllMocks();});

const intel: PerformanceReport = {id:"n.42.2.1.0",origin:"Support Hub",platform:"Google Analytics 4",brand:"CareMetric Intel",account:"564321623",
  name:"Daily audience",since:"2026-11-18",until:"2026-12-15",capturedAt:"2026-12-16T12:00:00.000Z",state:"Reported",
  detail:null,columns:["Date","Sessions","Key events"],rowCount:1,rows:[["2026-12-15",0,null]]};
const old: PerformanceReport = {...intel,id:"a.00000000-0000-4000-8000-000000000001",origin:"Supermetrics",platform:"Facebook Pages",
  brand:"Test Page",account:"200",name:"Monthly Page activity",state:"Blank result",since:"2026-01-01",rowCount:0,rows:[]};

it("opens the selected account and shows an archived blank result independently from live measurements",async()=>{
  vi.mocked(loadPerformanceCatalog).mockResolvedValue({days:[intel.until],nativeDay:intel.until,reports:[intel,old]});
  vi.mocked(loadPerformanceReport).mockImplementation(async id=>id===intel.id?intel:old);
  render(<MarketingPerformance/>);
  fireEvent.click(await screen.findByRole("button",{name:"Reports"}));
  expect(await screen.findByRole("heading",{name:"Daily audience"})).toBeTruthy();
  expect(screen.getByRole("cell",{name:"0"})).toBeTruthy();
  expect(screen.getByRole("cell",{name:"Unavailable"})).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox",{name:"Source"}),{target:{value:"Facebook Pages"}});
  expect(await screen.findByText("Saved from Supermetrics")).toBeTruthy();
  expect(screen.getByText("The source returned a blank row without a date or measurement.")).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();
});
it("exports source and period, preserves nulls and zero, and quotes unsafe spreadsheet labels",()=>{
  const csv = performanceCsv({...intel,columns:["Campaign","Clicks","Views"],rows:[['=X("unsafe")',0,null]]});
  expect(csv).toContain('"Account","564321623"');
  expect(csv).toContain('"Through","2026-12-15"');
  expect(csv).toContain(`"'=X(""unsafe"")","0",""`);
});
it("charts reported daily values and leaves a gap for absent dates",async()=>{
  const daily = {...intel,since:"2026-12-13",rows:[["2026-12-13",0,null],["2026-12-15",7,2]],rowCount:2};
  vi.mocked(loadPerformanceCatalog).mockResolvedValue({days:[intel.until],nativeDay:intel.until,reports:[daily]});
  vi.mocked(loadPerformanceReport).mockResolvedValue(daily);
  render(<MarketingPerformance/>);
  fireEvent.click(await screen.findByRole("button",{name:"Reports"}));
  expect(await screen.findByTitle("2026-12-14 · No row")).toBeTruthy();
  expect(screen.getByTitle("2026-12-13 · 0")).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox",{name:"Trend metric"}),{target:{value:"2"}});
  expect(screen.getByTitle("2026-12-13 · Unavailable")).toBeTruthy();
});

it("opens the overview by default and drills through to the selected property report",async()=>{
  const overview: PerformanceOverview = {
    since:intel.since,until:intel.until,capturedAt:intel.capturedAt,
    traffic:{current:{since:"2026-12-09",until:intel.until},previous:{since:"2026-12-02",until:"2026-12-08"},properties:[
      {brand:intel.brand,account:intel.account,reportId:intel.id,state:"Reported",last:intel.until,note:null,
        metrics:[{label:"Sessions",current:{value:0,days:5},previous:{value:20,days:7},change:null}]},
    ]},
    search:null,acquisition:{eventReport:null,eventNote:null,hubReport:null,hubState:"No rows",analytics:[],records:[]},
    paid:[],paidSessions:{state:"No rows",note:null,reportId:null,rows:[]},landing:[],access:[],
  };
  vi.mocked(loadPerformanceCatalog).mockResolvedValue({days:[intel.until],nativeDay:intel.until,reports:[intel],overview});
  vi.mocked(loadPerformanceReport).mockResolvedValue(intel);
  render(<MarketingPerformance/>);
  expect(await screen.findByRole("heading",{name:"Website sessions"})).toBeTruthy();
  expect(screen.getByText("5 of 7 days measured")).toBeTruthy();
  expect(loadPerformanceReport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Open CareMetric Intel website sessions report"}));
  expect(await screen.findByRole("heading",{name:"Daily audience"})).toBeTruthy();
  expect(loadPerformanceReport).toHaveBeenCalledWith(intel.id,expect.any(AbortSignal));
});

it("keeps direct and saved social measurements in their own report windows and preserves the chosen source",async()=>{
  const direct: PerformanceReport = {...intel,id:"n.42.2.1.4",platform:"Instagram Insights",account:"17841480097789214",
    brand:"CareMetric Healthcare Advisors",name:"Published media and engagement",state:"Partial read",detail:"Access denied",
    columns:["Media ID","Published (UTC)","Views","Media type"],rows:[["18040132187912572","2026-12-15T15:03:09.000Z",null,"VIDEO"]]};
  const archive: PerformanceReport = {...direct,id:"a.00000000-0000-4000-8000-000000000030",origin:"Supermetrics",detail:null,
    name:"Instagram publications",state:"Reported",columns:["Media ID","Media added (provider time)","Views","Media type"],
    rows:[["18477838846139571","2026-12-02 01:35:00",21,"VIDEO"]]};
  const audience: PerformanceReport = {...archive,id:"a.00000000-0000-4000-8000-000000000031",name:"Daily Instagram audience",
    columns:["Date","Unique accounts reached that day (paid and organic)","Account-wide content views"],rows:[["2026-12-15",1,3]]};
  const reports = [direct,archive,audience];
  vi.mocked(loadPerformanceCatalog).mockResolvedValue({days:[intel.until],nativeDay:intel.until,reports});
  vi.mocked(loadPerformanceReport).mockImplementation(async id=>reports.find(report=>report.id===id)!);
  render(<MarketingPerformance/>);
  fireEvent.click(await screen.findByRole("button",{name:"Social content"}));
  expect(await screen.findByRole("heading",{name:"Published media and engagement"})).toBeTruthy();
  expect(screen.getByText("0 of 1")).toBeTruthy();
  expect(screen.getByText("18040132187912572")).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox",{name:"Data source"}),{target:{value:"Supermetrics"}});
  expect(await screen.findByRole("heading",{name:"Instagram publications"})).toBeTruthy();
  expect(screen.getByText("1 of 1")).toBeTruthy();
  expect(screen.getByText("18477838846139571")).toBeTruthy();
  expect(screen.queryByText("18040132187912572")).toBeNull();
  expect(await screen.findByText("Unique accounts reached that day (paid and organic)")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Open report and CSV"}));
  expect(await screen.findByRole("button",{name:"Export CSV"})).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"Social content"}));
  expect(await screen.findByRole("heading",{name:"Instagram publications"})).toBeTruthy();
  expect((screen.getByRole("combobox",{name:"Data source"}) as HTMLSelectElement).value).toBe("Supermetrics");
});
