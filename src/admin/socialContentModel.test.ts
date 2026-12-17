import { expect, it } from "vitest";
import type { PerformanceReport } from "./marketingPerformanceClient";
import { instagramAudience, isContentReport, measuredValue, rankedContent, socialAccounts, socialContent } from "./socialContentModel";

const common = {id:"n.1.1.1.1",account:"17841480097789214",brand:"CareMetric Healthcare Advisors",platform:"Instagram Insights",
  since:"2026-11-18",until:"2026-12-15",capturedAt:"2026-12-16T22:42:34Z",origin:"Support Hub",state:"Reported",detail:null} as const;

function report(name: string,columns: string[],rows: PerformanceReport["rows"], overrides: Partial<PerformanceReport> = {}): PerformanceReport {
  return {...common,name,columns,rows,rowCount:rows.length,...overrides};
}

it("keeps original identifiers and places genuine zero above unavailable measurements",()=>{
  const direct = report("Published media and engagement",["Media ID","Published (UTC)","Views","Media type"],[
    ["18040132187912572","2026-12-15T15:03:09.000Z",null,"VIDEO"],
    ["18477838846139571","2026-12-02T01:35:00.000Z",21,"VIDEO"],
    ["900719925474099399","2026-11-30T18:10:00.000Z",0,"IMAGE"],
  ],{state:"Partial read"});
  const result = socialContent(direct);
  expect(result.dateLabel).toBe("Published (UTC)");
  expect(result.idLabel).toBe("Media ID");
  const ranked = rankedContent(result.rows,result.metrics[0].index);
  expect(ranked.map(row=>row.id)).toEqual(["18477838846139571","900719925474099399","18040132187912572"]);
  expect(ranked.map(row=>measuredValue(row.values[result.metrics[0].index]))).toEqual([21,0,null]);
  expect(rankedContent(result.rows,null)[0].id).toBe("18040132187912572");
});

it("preserves LinkedIn activity dates and distinct Page identities across networks",()=>{
  const older = report("LinkedIn post engagement",["Report date","Post ID","Impressions"],[
    ["2026-12-14","7528816292141809666",1],["2026-12-15","7528816292141809666",2],
  ],{origin:"Supermetrics",platform:"LinkedIn Pages",account:"111034576"});
  const daily = report("Daily Instagram audience",["Date","Unique accounts reached that day (paid and organic)"],[]);
  expect(isContentReport(older)).toBe(true);
  expect(isContentReport(daily)).toBe(false);
  expect(socialAccounts([older,daily])).toHaveLength(2);
  expect(socialContent(older)).toMatchObject({dateLabel:"Report date",idLabel:"Post ID",rows:[{date:"2026-12-14"},{date:"2026-12-15"}]});
});

it("reports an individual reach day and preserves measured zero without adding daily unique audiences",()=>{
  const daily = report("Daily Instagram audience",["Date","Unique accounts reached that day (paid and organic)","Account-wide content views"],[
    ["2026-12-15",0,0],["2026-12-13",12,34],["2026-12-14",5,8],
  ]);
  expect(instagramAudience(daily)).toEqual({day:"2026-12-15",measurements:[
    {label:"Unique accounts reached that day (paid and organic)",value:0},{label:"Account-wide content views",value:0},
  ]});
  const fullPeriod = report("Audience for the full period",["Unique accounts reached (paid and organic)","Account-wide content views"],[[81,168]]);
  expect(instagramAudience(fullPeriod)).toEqual({day:null,measurements:[
    {label:"Unique accounts reached (paid and organic)",value:81},{label:"Account-wide content views",value:168},
  ]});
});
