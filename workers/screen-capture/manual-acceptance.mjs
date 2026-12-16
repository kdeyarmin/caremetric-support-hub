/** Acceptance only: actual Chromium browser-tab capture and editor. No customer data,
 * provider keys, public listener, production DB, or library writes. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium } from 'playwright-core';
import { renderScreenClip, screenFormats, screenClipLimit } from '../../server/agents/creative/screen-editor.mjs';
import { captureRecipe, validateCaptureConfig } from '../../server/agents/creative/capture-worker.mjs';
import { mp4Info } from '../../server/agents/creative/mp4.mjs';
import { ffmpegPath } from '../../server/agents/creative/video.mjs';

const title='CareMetric disposable synthetic capture';
const marker='Synthetic demo — fictional records';
const dir=await mkdtemp(join(tmpdir(),'studio-manual-acceptance-'));
let browser, server;
const captured=[];
const ffmpeg=await ffmpegPath();
const html=(title,body)=>'<!doctype html><html><head><title>'+title+'</title><meta charset="utf-8"></head><body>'+body+'</body></html>';
const checkOutput=async(bytes,format,name)=>{
  const [width,height]=screenFormats[format];
  const info=mp4Info(bytes);
  assert.equal(info.width,width);
  assert.equal(info.height,height);
  assert.ok(Math.abs(info.durationSeconds-11)<=0.25);
  const out=join(dir,name+'.mp4');
  await writeFile(out,bytes);
  const decoded=spawnSync(ffmpeg,['-v','error','-i',out,'-map','0:v:0','-f','null','-'],{timeout:30000});
  assert.equal(decoded.status,0,'All frames must decode');
  return out;
};
try {
  server=await createServer({configFile:false,plugins:[react(),{name:'disposable-video-fixture',configureServer(vite){
    vite.middlewares.use(async(req,res,next)=>{
      if(req.url==='/__video_demo'){
        res.setHeader('Content-Type','text/html; charset=utf-8');
        return res.end(html(title,'<main style="font:28px Arial;background:#223045;color:white;height:80vh;padding:24px"><p>'+marker+'</p><h1>Fictional market dashboard</h1><p>Illustrative records only</p><div id="counter">0</div></main><script>let n=0;setInterval(()=>document.querySelector("#counter").textContent="Demo activity "+(++n),300)</script>'));
      }
      if(req.url==='/__video_studio'){
        res.setHeader('Content-Type','text/html; charset=utf-8');
        return res.end(html('Disposable studio','<div id="root"></div><script type="module" src="/workers/screen-capture/manual-fixture.tsx"></script>'));
      }
      if(req.url==='/__video_render'&&req.method==='POST'){
        try{
          let length=0;const chunks=[];
          for await(const chunk of req){length+=chunk.length;if(length>screenClipLimit)throw Error('Too large');chunks.push(chunk);}
          const options=JSON.parse(req.headers['x-video-options']);
          assert.equal(options.narrate,false);
          const result=await renderScreenClip({bytes:Buffer.concat(chunks),options,ffmpeg});
          captured.push({bytes:result.bytes,format:options.format});
          res.writeHead(200,{'Content-Type':'video/mp4','Cache-Control':'no-store'});return res.end(result.bytes);
        }catch(e){res.writeHead(400);return res.end(e.message);}
      }
      next();
    });
  }}],server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
  await server.listen();
  const origin='http://127.0.0.1:'+server.httpServer.address().port;
  browser=await chromium.launch({headless:false,chromiumSandbox:true,args:['--auto-select-tab-capture-source-by-title='+title]});
  const context=await browser.newContext({viewport:{width:1280,height:720},acceptDownloads:true});
  const demo=await context.newPage();await demo.goto(origin+'/__video_demo');await demo.getByText(marker,{exact:true}).waitFor();
  const page=await context.newPage();
  await page.addInitScript(()=>{
    const original=navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getDisplayMedia=async options=>{
      const stream=await original(options);
      window.acceptanceTrack=stream.getVideoTracks()[0];
      window.acceptanceSurface=window.acceptanceTrack.getSettings().displaySurface;
      return stream;
    };
  });
  await page.goto(origin+'/__video_studio');
  const attest=page.getByLabel(/I am using only a synthetic demo account/);
  await attest.check();
  await page.getByRole('button',{name:'Record a browser tab'}).click();
  await page.getByRole('status').filter({hasText:'Recording the chosen tab'}).waitFor({timeout:20000});
  assert.equal(await page.evaluate(()=>window.acceptanceSurface),'browser');
  await page.waitForTimeout(7200);
  await page.getByRole('button',{name:'Stop recording'}).click();
  const downloadLink=page.getByRole('link',{name:'Download raw recording'});
  await downloadLink.waitFor({timeout:10000});
  assert.equal(await page.evaluate(()=>window.acceptanceTrack.readyState),'ended');
  const rawPath=join(dir,'manual.webm');
  const [download]=await Promise.all([page.waitForEvent('download'),downloadLink.click()]);
  await download.saveAs(rawPath);
  const raw=await readFile(rawPath);assert.ok(raw.length>16 && raw.length<=screenClipLimit);
  assert.equal(raw.subarray(0,4).toString('hex'),'1a45dfa3');
  // Refuse a non-tab track. The real capture above is separate; this bounded
  // synthetic stream only exercises the rejection/track cleanup boundary.
  await page.evaluate(()=>{
    navigator.mediaDevices.getDisplayMedia=async()=>{
      const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
      const stream=canvas.captureStream(24);
      const track=stream.getVideoTracks()[0];window.rejectedTrack=track;
      track.getSettings=()=>({displaySurface:'window'});
      return stream;
    };
  });
  await page.getByRole('button',{name:'Record a browser tab'}).click();
  await page.getByRole('alert').filter({hasText:'Select a browser tab, not your full screen or a window'}).waitFor();
  assert.equal(await page.evaluate(()=>window.rejectedTrack.readyState),'ended');
  await page.getByRole('button',{name:'Discard footage'}).click();
  await page.getByLabel('Import existing recording').setInputFiles({name:'synthetic-tab.webm',mimeType:'video/webm',buffer:raw});
  assert.equal(await attest.isChecked(),false,'New import requires a fresh source attestation');
  await page.getByRole('button',{name:'Load recording options'}).click();
  await page.getByRole('button',{name:'Refresh recording options'}).waitFor();
  await page.getByLabel('Opening title').fill('Explore a fictional market');
  await page.getByLabel(/Caption and narration script/).fill('Compare fictional healthcare markets.');
  await page.getByLabel('Start (seconds)').fill('0');
  await page.getByLabel('End (seconds)').fill('6');
  const create=page.getByRole('button',{name:'Create private preview'});
  assert.equal(await create.isEnabled(),false);
  await attest.check();
  await create.click();
  const use=page.getByRole('button',{name:'Use reviewed MP4 in library form'});
  await use.waitFor({timeout:90000});
  assert.equal(captured.length,1);
  assert.equal(await use.isEnabled(),false);
  assert.equal(await page.getByTestId('library-handoff').innerText(),'Handoffs: 0');
  await page.getByLabel(/I reviewed the entire finished video/).check();
  await use.click();
  assert.equal(await page.getByTestId('library-handoff').innerText(),'Handoffs: 1');
  const first=await checkOutput(captured[0].bytes,'landscape','landscape');
  // Real MP4 and WebM import, trim and zoom across all supported dimensions.
  for (const format of ['square','portrait','vertical']){
    const result=await renderScreenClip({bytes:format==='square'?await readFile(first):raw,options:{product:format==='vertical'?'carebase':'caremetric-intel',format,start:0,end:6,zoom:1.15,focus:'center',title:'Explore a fictional market',cta:'Learn more',captionLines:['Compare fictional records.'],narrate:false,attested:true},ffmpeg});
    await checkOutput(result.bytes,format,format);
  }
  await browser.close();browser=null;
  // Verify cancellation cleans up a real worker browser and its temporary video.
  const old=await readdir(tmpdir());
  const config=validateCaptureConfig({origin,syntheticOnly:true,marker,recipes:[{id:'cancel',label:'Cancel fixture',product:'caremetric-intel',steps:[{path:'/__video_demo',heading:'Fictional market dashboard',holdMs:7000}]}]});
  const abort=new AbortController();
  let launched=false;
  const promise=captureRecipe({config,recipeId:'cancel',signal:abort.signal,chromium:{launch:async options=>{const instance=await chromium.launch(options);launched=true;setTimeout(()=>abort.abort(),1000);return instance;}}});
  await assert.rejects(promise);
  assert.equal(launched,true);
  const added=(await readdir(tmpdir())).filter(name=>name.startsWith('hub-demo-capture-')&&!old.includes(name));
  assert.deepEqual(added,[]);
  console.log('PASS: real sandboxed desktop Chromium tab recording; non-tab rejection boundary; track cleanup; WebM/MP4 import; four output dimensions; full decode; private preview and explicit handoff; worker cancellation and cleanup.');
}finally{
  await browser?.close();
  await server?.close();
  await rm(dir,{recursive:true,force:true});
}
