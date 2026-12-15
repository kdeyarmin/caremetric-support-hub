import { it } from 'vitest';
import assert from 'node:assert/strict';
import { draftMessage, criticPromptVersion } from './draft.mjs';
import { growthEmail, growthHandlers, assessRetryMs } from './worker.mjs';
import { growthBriefFeature } from './brief.mjs';
import { planOpportunity } from './policy.mjs';

const signup='https://www.caremetricintel.com/start';
const work={kind:'outreach',action:'Offer one useful next step.',success:'A reply or trial.'};
function request(touches=0) {
  const at=new Date().toISOString();
  return {id:'opp',organization_id:'org',product:'caremetric-intel',stage:touches?'contacted':'qualified',
    contact_id:'contact',owner_agent:'marketing_manager',version:1,contact_version:1,
    eligibility:'permitted',touches,next_at:at,events:[],work:[],
    memory:{lead:{kind:'county_report',place:'Erie County, PA',at}},
    policy:{version:1,max_touches:3,approved_claim:'CareMetric Intel helps teams plan visits.'},
    evidence:[{id:'e1',confidence:'high',source_url:'https://www.caremetricintel.com/county-report',
      observed_at:at,claim:'The visitor requested the Erie County, PA county report.'}]};
}
const reply=body=>({outcome:'completed',output:{subject:'Your Erie County report',body,citations:['e1'],needsHuman:false}});
const invite='Pick a provider from your Erie County report. Try CareMetric Intel free for 30 days in one county. No credit card needed to start.\n'+signup;
const offer=(touches,body)=>draftMessage({opportunity:request(touches),work,task:{},model:{configured:true,run:async()=>reply(body)}});

it('uses one labeled signup link after delivery and for the next practical example',async()=>{
  for(const touches of [0,1]){
    const draft=await offer(touches,invite);
    assert.ok(draft);
    assert.ok(draft.body.includes('utm_campaign=growth-intel-touch'+(touches+1)));
    const rendered=growthEmail({...draft,product:'caremetric-intel',purpose:'marketing',postalAddress:'Example organization',unsubscribeUrl:'https://example.org/stop'});
    assert.ok(rendered.html.includes('Start a CareMetric Intel free trial'));
    assert.ok(rendered.text.includes(signup));
    assert.ok(rendered.text.includes('https://example.org/stop'));
    for(const invalid of ['Read your report.', 'How it works\nhttps://www.caremetricintel.com/', invite+'\n'+signup,
      invite+'\nhttps://www.caremetricintel.com/county-report', invite.replace('\n',' '), invite+'?next=elsewhere']){
      assert.equal(await offer(touches,invalid),null);
    }
  }
});

it('repairs the missing trial invitation and keeps the last note reply-only',async()=>{
  const prompts=[];
  const model={configured:true,run:async(_,r)=>{
    prompts.push(JSON.parse(r.user));
    return reply(prompts.length===1?'See how it works.\nhttps://www.caremetricintel.com/':invite);
  }};
  assert.ok(await draftMessage({opportunity:request(1),work,task:{},model}));
  assert.equal(prompts.length,2);
  assert.match(prompts[1].fix,/exact signup address/);
  assert.deepEqual(prompts[0].links.map(l=>l.url),[signup]);
  assert.ok(await offer(2,'Which part of the Erie County report would you like help with?'));
  assert.equal(await offer(2,invite),null);
  for(const n of [0,1,2]){
    const fallback=await draftMessage({opportunity:request(n),work,task:{}});
    assert.equal(fallback.body.includes(signup),n<2);
    assert.ok(!fallback.body.includes('/county-report'));
  }
  assert.equal(planOpportunity(request(3)).length,0);
  for(const kind of ['reply','positive_reply','negative_reply','not_now','signup','trial_started','meeting_booked']){
    assert.equal(planOpportunity({...request(1),events:[{kind,occurred_at:new Date().toISOString()}]}).length,0);
  }
});

function pipeline(o){
  const start=Date.parse(o.next_at);
  let at=start, score=2, saved=0, checks=0;
  const model={configured:true,run:async(_,r)=>{
    if(r.promptVersion!==criticPromptVersion)return reply(invite);
    checks++;
    return {outcome:'completed',output:{wouldReply:score,specific:score,relevant:score,clearAsk:score,
      weakness:score===2?'generic_opening':'none',weakestSentence:''}};
  }};
  const store={snapshot:async()=>({total:1,items:[o]}),plan:async()=>'work',briefWriter:async()=>null,
    draft:async()=>{saved++;return {id:'message',status:'draft'};},propose:async()=>({status:'proposed'})};
  const run=growthHandlers({growth:{store,briefs:{critic:true},signingReady:true,hash:x=>x,unsubscribeToken:()=>'test'},
    features:[growthBriefFeature],model,clock:()=>at})['growth.pipeline'];
  return {sweep:async(minutes,rating=2)=>{
    at=start+minutes*60_000;score=rating;
    const {result}=await run({id:'task',agent:{autonomy:'propose'},kind:'growth.pipeline'},{now:()=>new Date(at)});
    return {saved,checks,result};
  }};
}

it('gives a fresh first draft two earlier chances without accepting low scores or issuing an extra send',async()=>{
  const {sweep}=pipeline(request());
  assert.equal((await sweep(0)).result.rejected.reader_score,1);
  assert.equal((await sweep(5)).checks,2);
  assert.equal((await sweep(15)).checks,4);
  assert.equal((await sweep(30)).checks,6);
  assert.equal((await sweep(45,5)).saved,0);
  assert.equal((await sweep(30+assessRetryMs/60_000,5)).saved,1);
  const early=pipeline(request());
  assert.equal((await early.sweep(0)).saved,0);
  assert.equal((await early.sweep(15,5)).saved,1);
});

it('respects stop signals on retry and keeps the original wait for unrelated or older leads',async()=>{
  const o=request(),p=pipeline(o);
  await p.sweep(0);
  o.events=[{kind:'reply',occurred_at:o.next_at}];
  assert.equal((await p.sweep(15,5)).checks,2);
  for(const change of [x=>{x.memory.lead.at=new Date(Date.parse(x.next_at)-3_600_000).toISOString();},
    x=>{x.memory.lead.kind='demo_request';},x=>{delete x.memory.lead.at;}]){
    const lead=request();change(lead);
    const other=pipeline(lead);
    assert.equal((await other.sweep(0)).checks,2);
    assert.equal((await other.sweep(15,5)).checks,2);
  }
});
