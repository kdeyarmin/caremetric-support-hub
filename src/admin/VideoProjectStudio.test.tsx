// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { VideoProjectStudio } from "./VideoProjectStudio";
import type { CreativeClient } from "./creativeClient";
import { projectVtt, projectCharacters, projectProblems, readStoryboard, storyboardPresets } from "./videoProject";
import type { VideoProjectOptions } from "./videoProject";

const info={enabled:true,projectEditor:true,projectMusic:false,narration:true,workerAvailable:false,recipes:[]};
const clip=(name:string)=>new File(["synthetic-demo-source-clip"],name,{type:"video/mp4"});
const project:VideoProjectOptions={product:"caremetric-intel",format:"landscape",title:"Compare healthcare markets",cta:"Learn more",attested:true,narrate:true,
  music:"none",transition:"cut",scenes:[
    {source:0,start:2,end:8,zoom:1,focus:"center",caption:"Compare markets"},
    {source:1,start:0,end:8,zoom:1.3,focus:"top-left",caption:"Review providers."}
  ]};
afterEach(()=>{cleanup();vi.restoreAllMocks();});
describe("advanced project helpers",()=>{
  it("produces scene-timed captions, usage counts and editable starters for all five Intel markets",()=>{
    expect(projectVtt(project)).toBe("WEBVTT\n\n00:00:02.000 --> 00:00:08.000\nCompare markets.\n\n00:00:08.000 --> 00:00:16.000\nReview providers.\n");
    expect(projectCharacters(project)).toBe("Compare markets.".length+"Review providers.".length);
    expect(projectProblems([clip("a.mp4"),clip("b.mp4")],project)).toEqual([]);
    expect(projectProblems([clip("a.mp4")],project)).not.toEqual([]);
    expect(storyboardPresets.filter(p=>p.product==="caremetric-intel")).toHaveLength(7);
  });
});
describe("caption control-character validation",()=>{
  it("rejects ASCII controls in both project and saved-storyboard validation without rejecting Unicode text",async()=>{
    const files=[clip("a.mp4"),clip("b.mp4")];
    for(const caption of ["Market"+String.fromCharCode(0)+"review","Market\nreview","Market"+String.fromCharCode(31)+"review","Market"+String.fromCharCode(127)+"review","Marché — 比較"]){
      const changed={...project,scenes:project.scenes.map((scene,i)=>i===0?{...scene,caption}:scene)};
      const invalid=caption!=="Marché — 比較";
      expect(projectProblems(files,changed).some(problem=>problem.includes("short caption"))).toBe(invalid);
      const json=JSON.stringify({version:1,...changed,scenes:changed.scenes.map(scene=>({...scene,label:"Example scene"}))});
      const file=new File([json],"storyboard.json",{type:"application/json"});
      Object.defineProperty(file,"text",{value:async()=>json,configurable:true});
      if(invalid) await expect(readStoryboard(file)).rejects.toThrow("timing or captions are invalid");
      else await expect(readStoryboard(file)).resolves.toMatchObject({scenes:[expect.objectContaining({caption}),expect.anything()]});
    }
  });
});
describe("saved storyboards",()=>{
  it("restores only editable settings, never footage or paid consent",async()=>{
    const stored={version:1,...project,attested:true,music:"standard",scenes:project.scenes.map(s=>({...s,label:"Example scene"}))};
    const json=JSON.stringify(stored);
    const file=new File([json],"storyboard.json",{type:"application/json"});
    Object.defineProperty(file,"text",{value:async()=>json,configurable:true});
    const restored=await readStoryboard(file);
    expect(restored.settings).toMatchObject({attested:false,narrate:false,music:"none",title:project.title});
    expect(restored.scenes).toHaveLength(2);
    expect(restored.scenes[0]).not.toHaveProperty("source");
    Object.defineProperty(file,"text",{value:async()=>JSON.stringify({...stored,url:"https://example.com"}),configurable:true});
    await expect(readStoryboard(file)).rejects.toThrow();
  });
});
describe("advanced private project review",()=>{
  it("orders multiple sources, invalidates the preview on edits and requires explicit finished review",async()=>{
    Object.defineProperty(URL,"createObjectURL",{configurable:true,value:vi.fn(()=>"blob:project")});
    Object.defineProperty(URL,"revokeObjectURL",{configurable:true,value:vi.fn()});
    const first=clip("first.mp4"),second=clip("second.mp4"),finished=clip("finished.mp4");
    const screenProject=vi.fn(async()=>finished),onUse=vi.fn();
    const client={screenProject} as unknown as CreativeClient;
    render(<VideoProjectStudio client={client} info={info} currentSource={first} initialProduct="caremetric-intel" disabled={false} onUse={onUse}/>);
    fireEvent.change(screen.getByLabelText("Project title"),{target:{value:"Compare healthcare markets"}});
    fireEvent.click(screen.getByRole("button",{name:"Use current recording"}));
    fireEvent.change(screen.getByLabelText(/Scene 1 caption/),{target:{value:"Compare healthcare markets."}});
    fireEvent.click(screen.getByRole("button",{name:"Add scene"}));
    fireEvent.change(screen.getByLabelText("Scene 2 footage"),{target:{files:[second]}});
    fireEvent.change(screen.getByLabelText(/Scene 2 caption/),{target:{value:"Review healthcare providers."}});
    fireEvent.click(screen.getByRole("button",{name:"Move scene 2 earlier"}));
    const go=screen.getByRole("button",{name:"Render private project"}) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/All footage and captions are synthetic/));
    fireEvent.click(go);
    const use=await screen.findByRole("button",{name:"Use reviewed project in library form"}) as HTMLButtonElement;
    expect(use.disabled).toBe(true);
    expect(screenProject).toHaveBeenCalledWith([second,first],expect.objectContaining({attested:true,scenes:[
      expect.objectContaining({source:0,caption:"Review healthcare providers."}),
      expect.objectContaining({source:1,caption:"Compare healthcare markets."})
    ]}),expect.anything());
    fireEvent.click(screen.getByLabelText(/I reviewed the entire finished video/));
    await waitFor(()=>expect(use.disabled).toBe(false));
    fireEvent.click(use);
    expect(onUse).toHaveBeenCalledWith(finished,"caremetric-intel");
    fireEvent.change(screen.getByLabelText("Project title"),{target:{value:"Explore your market"}});
    expect(screen.queryByRole("button",{name:"Use reviewed project in library form"})).toBeNull();
  });
});
