// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {MarketingPerformance} from "./MarketingPerformance";
import {loadPerformanceCatalog,loadPerformanceReport,performanceCsv,type PerformanceReport} from "./marketingPerformanceClient";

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
  expect(await screen.findByTitle("2026-12-14 · No row")).toBeTruthy();
  expect(screen.getByTitle("2026-12-13 · 0")).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox",{name:"Trend metric"}),{target:{value:"2"}});
  expect(screen.getByTitle("2026-12-13 · Unavailable")).toBeTruthy();
});
