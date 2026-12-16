import { describe, it, expect, vi } from 'vitest';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { unpackProject, validateProject, projectMediaLimit } from './video-project.mjs';
import { renderVideoProject } from './project-renderer.mjs';
import { screenStudioAdmin } from './screen-studio.mjs';
import { syntheticMp4 } from './fixtures.mjs';
import { ffmpegPath } from './video.mjs';
import { mp4Info } from './mp4.mjs';
import { alignNarration, narrationSampleRate } from './narration.mjs';

const scene = (source=0) => ({source,start:0,end:6,zoom:1,focus:'center',caption:'Compare healthcare markets.'});
const base = files => ({product:'caremetric-intel',format:'square',title:'Compare healthcare markets',cta:'Learn more',
  attested:true,narrate:false,music:'none',transition:'cut',scenes:[scene()],files});
function packet(sources, overrides={}) {
  const manifest=Buffer.from(JSON.stringify({...base(sources.map(b=>b.length)),...overrides}));
  const head=Buffer.alloc(4);head.writeUInt32BE(manifest.length);
  return Buffer.concat([head,manifest,...sources]);
}
describe('private video project packet',()=>{
  it('accepts exact bounded clips and scene order, including reuse of a source',()=>{
    const clip=syntheticMp4({seconds:12});
    const result=unpackProject(packet([clip],{scenes:[{...scene(),start:6,end:12},scene()]}));
    expect(result.project.total).toBe(17);
    expect(result.sources).toHaveLength(1);
    expect(result.project.scenes.map(s=>s.start)).toEqual([6,0]);
  });
  it('rejects malformed, unbounded, unused, unauthorized or URL-based inputs',()=>{
    const clip=syntheticMp4();
    for(const overrides of [{attested:false},{title:'x'.repeat(65)},{sourceUrl:'https://example.com'},{music:'https://example.com'},{format:'constructor'},
      {scenes:[{...scene(),start:0.1}]},{scenes:[{...scene(),source:9}]},{scenes:[{...scene(),zoom:10}]},{scenes:[{...scene(),caption:'x'.repeat(86)}]},
      {scenes:Array.from({length:6},()=>({...scene(),end:30}))},{narrate:true,scenes:[{...scene(),caption:''}]},
      {files:[clip.length+1]}]) expect(()=>unpackProject(packet([clip],overrides))).toThrow();
    expect(()=>unpackProject(packet([clip,clip]))).toThrow();
    expect(()=>unpackProject(Buffer.from([0,0,0,255,1]))).toThrow();
    expect(()=>validateProject(base([projectMediaLimit+1]))).toThrow();
    expect(()=>unpackProject(packet([Buffer.alloc(32)]))).toThrow();
  });
  it('preflights all narration plans before requesting speech',()=>{
    const result=unpackProject(packet([syntheticMp4()],{narrate:true,scenes:[scene(),{...scene(),caption:'Review healthcare providers.'}]}));
    expect(result.narration).toHaveLength(2);
    expect(result.characters).toBeGreaterThan(20);
    expect(result.project.total).toBe(17);
  });
});
describe('private project authority',()=>{
  const session=async(_,work)=>work({query:async sql=>({rows:sql.includes('get_creative_studio')?[{result:{brandKits:[{product:'caremetric-intel'}]}}]:[]})});
  it('defaults off and cannot render when only the quick editor is enabled',async()=>{
    const renderProject=vi.fn();
    const studio=screenStudioAdmin({enabled:true,renderProject,session});
    expect(await studio.info('token')).toMatchObject({projectEditor:false});
    await expect(studio.project('token',packet([syntheticMp4()]))).rejects.toMatchObject({status:503});
    expect(renderProject).not.toHaveBeenCalled();
  });
  it('checks the command again after the private render; never returns a stale-session file',async()=>{
    let allowed=true;const queries=[];
    const auth=async(_,work)=>work({query:async sql=>{queries.push(sql);if(!allowed)throw new Error('denied');return {rows:sql.includes('get_creative_studio')?[{result:{brandKits:[{product:'caremetric-intel'}]}}]:[]};}});
    const renderProject=vi.fn(async()=>{allowed=false;return {bytes:Buffer.from('preview')};});
    const studio=screenStudioAdmin({enabled:true,projectEnabled:true,session:auth,renderProject});
    await expect(studio.project('token',packet([syntheticMp4()]))).rejects.toMatchObject({status:409});
    expect(renderProject).toHaveBeenCalledTimes(1);
    expect(queries).toHaveLength(3);
  });
});
describe('real project assembly',()=>{
  it('encodes ordered independent sources, captions, branded cards and synchronized mocked speech',async()=>{
    const ffmpeg=await ffmpegPath();expect(ffmpeg).toBeTruthy();
    const folder=await mkdtemp(join(tmpdir(),'video-project-test-'));
    try {
      const clips=[];
      for(const color of ['red','blue']){
        const name=join(folder,color+'.mp4');
        const made=spawnSync(ffmpeg,['-y','-v','error','-f','lavfi','-i','color=c='+color+':s=320x180:r=24','-t','7','-c:v','libx264','-threads','2','-pix_fmt','yuv420p',name],{timeout:15000});
        expect(made.status,made.stderr?.toString()).toBe(0);clips.push(await readFile(name));
      }
      const synthesize=vi.fn(async plan=>{
        const characters=Array.from(plan.script);
        const pcm=Buffer.alloc(narrationSampleRate*2*2);
        for(let i=0;i<pcm.length/2;i++)pcm.writeInt16LE(Math.round(3000*Math.sin(i*2*Math.PI*440/narrationSampleRate)),i*2);
        return alignNarration(plan,{pcm,alignment:{characters,character_start_times_seconds:characters.map((_,i)=>i*1.8/characters.length),character_end_times_seconds:characters.map((_,i)=>(i+1)*1.8/characters.length)}});
      });
      const narrator={configured:true,synthesize};
      // A too-long second source selection must fail before any paid speech.
      await expect(renderVideoProject({packet:packet(clips,{narrate:true,scenes:[scene(),{...scene(1),end:12}]}),narrator,ffmpeg})).rejects.toMatchObject({status:400});
      expect(synthesize).not.toHaveBeenCalled();
      const result=await renderVideoProject({packet:packet(clips,{narrate:true,transition:'fade',scenes:[scene(1),scene()]}),narrator,ffmpeg});
      expect(synthesize).toHaveBeenCalledTimes(2);
      expect(mp4Info(result.bytes)).toMatchObject({width:1080,height:1080});
      expect(mp4Info(result.bytes).durationSeconds).toBeCloseTo(17,0);
      const output=join(folder,'review.mp4');await writeFile(output,result.bytes);
      // First scene is blue, second red. Sample their centers, away from fades, branding and caption bands.
      const pixel=at=>spawnSync(ffmpeg,['-v','error','-ss',String(at),'-i',output,'-frames:v','1','-vf','crop=2:2:540:440,format=rgb24','-f','rawvideo','pipe:1'],{timeout:15000});
      const first=pixel(4),second=pixel(10);
      expect(first.status,first.stderr?.toString()).toBe(0);expect(second.status,second.stderr?.toString()).toBe(0);
      expect(first.stdout[2]).toBeGreaterThan(first.stdout[0]+100);
      expect(second.stdout[0]).toBeGreaterThan(second.stdout[2]+100);
      const audio=spawnSync(ffmpeg,['-v','error','-i',output,'-map','0:a:0','-f','null','-'],{timeout:15000});
      expect(audio.status,audio.stderr?.toString()).toBe(0);
    }finally{await rm(folder,{recursive:true,force:true});}
  },120000);
});
