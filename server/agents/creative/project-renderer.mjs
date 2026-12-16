/** Assemble a reviewed project in temporary local files. Source sound is
 * discarded. Only validated caption copy can reach the optional narrator.
 * Each input is normalized before the first provider call. Never expose a
 * project output through a public URL, or automatically approve/publish it.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpError } from '../../sms-auth.mjs';
import { checkCopy, checkVisual } from './compliance.mjs';
import { drawingContext, h, reportOf, text } from './layouts.mjs';
import { withThemeFiles } from './themes.mjs';
import { drawFrame, ffmpegPath, pickMusic } from './video.mjs';
import { renderElement } from './render.mjs';
import { mp4Info } from './mp4.mjs';
import { narrationSampleRate } from './narration.mjs';
import { screenFormats } from './screen-editor.mjs';
import { sceneSeconds, unpackProject, projectMediaLimit } from './video-project.mjs';

const bad = message => new HttpError(400, message);
const fixed = n => n.toFixed(3);
const even = n => Math.floor(n / 2) * 2;
const localProtocol = ['-protocol_whitelist', 'file,pipe'];
const videoArgs = ['-c:v','libx264','-threads','2','-preset','veryfast','-crf','23','-maxrate','3500k','-bufsize','3500k',
  '-pix_fmt','yuv420p','-r','24','-g','48','-video_track_timescale','24000'];
const audioArgs = ['-c:a','aac','-ar','48000','-ac','1','-b:a','96k'];
const cleanOutput = ['-map_metadata','-1','-map_chapters','-1','-movflags','+faststart','-fs',String(projectMediaLimit)];
const silence = ['-f','lavfi','-i','anullsrc=r=48000:cl=mono'];

async function encode(binary, args, folder, signal) {
  signal?.throwIfAborted();
  await new Promise((resolve, reject) => {
    // Do not pass provider or database credentials to media-processing children.
    const child = spawn(binary, ['-nostdin','-hide_banner','-loglevel','error','-y','-max_alloc','134217728',
      '-threads','2','-filter_threads','2','-filter_complex_threads','2', ...args], {
      cwd: folder, env: { PATH: process.env.PATH || '/usr/bin:/bin', HOME: folder, TMPDIR: folder, LANG:'C' },
      stdio:['ignore','ignore','ignore']
    });
    let finished = false;
    const stop = () => child.kill('SIGKILL');
    const timer = setTimeout(stop, 60000);
    const finish = error => {
      if (finished) return;
      finished = true; clearTimeout(timer); signal?.removeEventListener('abort',stop);
      if (error) reject(error); else resolve();
    };
    signal?.addEventListener('abort',stop,{once:true});
    if (signal?.aborted) stop();
    child.once('error',()=>finish(new HttpError(503,'The project encoder is unavailable.')));
    child.once('close',code=>finish(code===0&&!signal?.aborted ? null : new HttpError(422,'A video scene could not be rendered within the limits.')));
  });
}

async function checkedVideo(folder, name, width, height, duration, tolerance = 0.23) {
  const path = join(folder,name);
  if ((await stat(path)).size >= projectMediaLimit) throw bad('A project video exceeds the file-size limit.');
  const bytes = await readFile(path);
  const info = mp4Info(bytes);
  if (!info || info.width!==width || info.height!==height || Math.abs(info.durationSeconds-duration)>tolerance)
    throw bad('The selected footage or assembled video did not match the requested dimensions and duration.');
  return bytes;
}

function projectCopy(project, kit) {
  const captions = project.scenes.map(scene=>scene.caption).filter(Boolean);
  for (const platform of ['linkedin','meta']) {
    const findings = checkCopy({product:project.product, platform, brandKit:kit, copy:{
      layout:'headline',headline:project.title,primaryText:captions.join(' '),cta:project.cta,
      description:'',altText:'',overlay:{beats:captions}
    }});
    if (findings.some(f=>f.level==='block')) throw bad('The project title, captions or call to action did not pass current marketing checks.');
  }
}

/** All calculations use quarter-second inputs at 24 fps. Fade is a short
 * dip to black, not an overlapping crossfade; narration stays scene-aligned. */
export async function renderVideoProject({ packet, kit = {}, narrator = null, signal = null, ffmpeg = null, musicDir = undefined }) {
  const {project:p, sources, narration:plans} = unpackProject(packet);
  projectCopy(p,kit);
  if (p.narrate && narrator?.configured !== true) throw new HttpError(503,'Narration is not configured.');
  const binary = ffmpeg ?? await ffmpegPath();
  if (!binary) throw new HttpError(503,'The video encoder is unavailable.');
  const track = p.music==='none' ? null : await pickMusic(p.product,musicDir);
  if (p.music!=='none'&&!track) throw bad('No licensed music tracks are installed. Choose no music.');
  const deadline=AbortSignal.any([...(signal?[signal]:[]),AbortSignal.timeout(220000)]);
  const [width,height]=screenFormats[p.format];
  const captionSpace=p.scenes.some(s=>s.caption) ? even(height*0.17) : 0;
  const screenHeight=height-captionSpace;
  const folder=await mkdtemp(join(tmpdir(),'hub-video-project-'));
  try {
    for (let i=0;i<sources.length;i++) await writeFile(join(folder,'source-'+i+'.clip'),sources[i].bytes,{mode:0o600});
    // Validate and decode all requested footage before paying for narration.
    for (let i=0;i<p.scenes.length;i++) {
      const s=p.scenes[i], source=sources[s.source], duration=sceneSeconds(s);
      const focus={center:[0.5,0.5],'top-left':[0,0],'top-right':[1,0],'bottom-left':[0,1],'bottom-right':[1,1]}[s.focus];
      const canvas='0x101116';
      let vf='scale='+width+':'+screenHeight+':force_original_aspect_ratio=decrease:force_divisible_by=2,'+
        'pad='+width+':'+screenHeight+':(ow-iw)/2:(oh-ih)/2:'+canvas+
        ',scale='+even(width*s.zoom)+':'+even(screenHeight*s.zoom)+',crop='+width+':'+screenHeight+':(iw-ow)*'+focus[0]+':(ih-oh)*'+focus[1]+
        ',pad='+width+':'+height+':0:0:'+canvas+',setsar=1,fps=24,format=yuv420p';
      if (p.transition==='fade') vf+=',fade=t=in:st=0:d=0.20,fade=t=out:st='+fixed(duration-0.20)+':d=0.20';
      await encode(binary,[...localProtocol,'-f',source.format,...(source.format==='mov'?['-enable_drefs','0']:[]),
        '-probesize','5000000','-analyzeduration','5000000','-ss',fixed(s.start),'-i','source-'+s.source+'.clip',
        '-map','0:v:0','-an','-sn','-dn','-t',fixed(duration),'-vf',vf,...videoArgs,...cleanOutput,'body-'+i+'.mp4'],folder,deadline);
      await checkedVideo(folder,'body-'+i+'.mp4',width,height,duration);
    }
    const files=await withThemeFiles(p.product);
    const context=()=>drawingContext({width,height,product:p.product,kit,files});
    const card=async(name,kind,value,duration)=>{
      const ctx=context();
      const picture=drawFrame({ctx,timeline:{duration,scenes:[{kind,text:value,start:0,end:duration}]},t:duration-0.05,
        content:{headline:p.title,cta:p.cta},captions:false});
      if(checkVisual(reportOf(ctx,'video',picture)).some(f=>f.level==='block')) throw bad('A branded project card failed the visual checks.');
      await writeFile(join(folder,name),await renderElement(picture,{width,height}));
    };
    await card('intro.png','hook',p.title,2);
    await card('outro.png','end',p.cta,3);
    for (let i=0;i<p.scenes.length;i++) {
      const s=p.scenes[i];
      if (!s.caption) continue;
      const ctx=context(), cw=even(width*0.90);
      const value=plans[i]?.scenes[0].spokenText??s.caption;
      const picture=h('div',{width:cw,height:captionSpace,padding:18,alignItems:'center',justifyContent:'center',backgroundColor:ctx.brand.ink,fontFamily:ctx.body},
        text(ctx,{role:'caption',value,size:Math.round(width*0.032),color:ctx.brand.paper,background:ctx.brand.ink,bold:true,width:cw-36,maxLines:3,style:{textAlign:'center'}}));
      await writeFile(join(folder,'caption-'+i+'.png'),await renderElement(picture,{width:cw,height:captionSpace}));
    }
    const segments=[];
    const makeCard=async(name,duration)=>{
      const output=name+'.mp4';
      await encode(binary,['-loop','1','-framerate','24','-i',name+'.png',...silence,
        '-map','0:v:0','-map','1:a:0','-t',fixed(duration),'-vf','setsar=1,format=yuv420p',...videoArgs,...audioArgs,...cleanOutput,output],folder,deadline);
      await checkedVideo(folder,output,width,height,duration);
      segments.push(output);
    };
    await makeCard('intro',2);
    for (let i=0;i<p.scenes.length;i++) {
      deadline.throwIfAborted();
      const s=p.scenes[i],duration=sceneSeconds(s), caption=Boolean(s.caption);
      let voice=null;
      if (p.narrate) {
        voice=await narrator.synthesize(plans[i],{signal:deadline});
        if (!voice || !Buffer.isBuffer(voice.pcm)||!voice.pcm.length||!Number.isFinite(voice.speed)||voice.speed<1||voice.speed>1.2)
          throw bad('The narration provider returned invalid audio.');
        await writeFile(join(folder,'speech-'+i+'.pcm'),voice.pcm,{mode:0o600});
      }
      const args=['-i','body-'+i+'.mp4',...(caption?['-i','caption-'+i+'.png']:[]),
        ...(voice?['-f','s16le','-ar',String(narrationSampleRate),'-ac','1','-i','speech-'+i+'.pcm']:silence)];
      if (caption) args.push('-filter_complex','[0:v][1:v]overlay=x=(W-w)/2:y=H-h[v]','-map','[v]');
      else args.push('-map','0:v:0');
      args.push('-map',(caption?2:1)+':a:0');
      if(voice) args.push('-af','atempo='+voice.speed.toFixed(5)+',apad');
      const output='scene-'+i+'.mp4';
      await encode(binary,[...args,'-t',fixed(duration),...videoArgs,...audioArgs,...cleanOutput,output],folder,deadline);
      await checkedVideo(folder,output,width,height,duration);
      segments.push(output);
    }
    await makeCard('outro',3);
    await writeFile(join(folder,'timeline.txt'),segments.map(name=>"file '"+name+"'").join('\n')+'\n');
    const assembly=['-f','concat','-safe','1','-i','timeline.txt'];
    if (track) {
      // Only the reviewed bundled music directory is considered. The client
      // cannot select an arbitrary filename or provide an audio URL.
      const gain=p.music==='quiet'?0.08:0.15;
      assembly.push('-stream_loop','-1','-i',track,'-map','0:v:0','-filter_complex',
        '[1:a]volume='+gain+',afade=t=in:st=0:d=0.5,afade=t=out:st='+fixed(p.total-1)+':d=1[m];[0:a][m]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.9[a]',
        '-map','[a]','-c:v','copy',...audioArgs);
    } else assembly.push('-map','0:v:0','-map','0:a:0','-c','copy');
    await encode(binary,[...assembly,...cleanOutput,'project.mp4'],folder,deadline);
    const bytes=await checkedVideo(folder,'project.mp4',width,height,p.total,0.55);
    return {bytes,contentType:'video/mp4',fileName:'video-project-review.mp4'};
  } finally { await rm(folder,{recursive:true,force:true}); }
}
