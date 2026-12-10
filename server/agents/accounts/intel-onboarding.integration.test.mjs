import { describe, expect, it, vi } from 'vitest';
import { lifecycleInput, lifecycleWording, lifecyclePreview, renderLifecycleEmail, parseLifecycleInput, planEmails, wordingHash, periodKey, cardTermsWords } from './lifecycle.mjs';
import { lifecycleExecutor } from './executor.mjs';
const now = new Date('2026-12-01T12:00:00Z');
const fact = (over={}) => ({tenant:'synthetic-onboarding',tenantName:'Synthetic organization',product:'caremetric-intel',productName:'CareMetric Intel',industry:'Hospice',status:'trialing',trialStart:'2026-11-30T12:00:00Z',trialEnd:'2026-12-30T12:00:00Z',hasEmail:true,suppressed:false,cancelling:false,emails:{}, ...over});
const opts={postalAddress:'100 Example Street',unsubscribeUrl:'https://example.invalid/unsubscribe/123'};
const fixture = (facts, claim='ready', asOf=now)=>{
  const mail={configured:true,send:vi.fn(async()=>({delivery:'sent',id:'synthetic'}))};
  const store={lifecycleSnapshot:vi.fn(async()=>({accounts:facts,mode:'live',generatedAt:asOf.toISOString()})),lifecycleBeginSend:vi.fn(async ({unsubscribeHash})=>unsubscribeHash?{state:claim,to:'synthetic@example.invalid'}:{state:'unrecorded'}),lifecycleFinishSend:vi.fn(async()=>true)};
  return {store,mail,send:lifecycleExecutor({store,trialPath:true,lifecycle:{mail,postalAddress:opts.postalAddress,publicOrigin:'https://example.invalid'}})};
};
const execute=input=>({id:'synthetic-action',execution:1,input});
describe('industry-aware lifecycle integration',()=>{
  for(const [industry,segment] of [['Home health','home_health'],['Hospice','hospice'],['SNF','skilled_nursing'],['Personal care home','personal_care'],['Assisted living','assisted_living'],['pch','general'],[null,'general']]) it(`persists only the normalized segment: ${segment}`,()=>{
    const input=lifecycleInput(fact({industry}),'welcome');
    expect(input.intelSegment).toBe(segment); expect(input).not.toHaveProperty('industry');
    expect(parseLifecycleInput(input)).toEqual(input); expect(input.textHash).toBe(wordingHash(input));
    expect(input.periodKey).toBe(periodKey({template:'welcome',tenant:input.tenant,product:input.product}));
    const rendered=renderLifecycleEmail(input,opts); expect(rendered.text).toContain(opts.unsubscribeUrl);
    expect(lifecyclePreview(input,{postalAddress:opts.postalAddress})).toContain('Subject: '+rendered.subject);
  });
  it('rejects invalid and non-Intel segments; old actions still parse',()=>{
    const input=lifecycleInput(fact(),'welcome');
    expect(parseLifecycleInput({...input,intelSegment:'anything'})).toBeNull();
    const {intelSegment,...old}=input; expect(parseLifecycleInput(old)).toEqual(old);
    expect(parseLifecycleInput({...lifecycleInput(fact({product:'carebase',productName:'CareBase'}),'welcome'),intelSegment:'hospice'})).toBeNull();
  });
  it('does not use global offers for any current trial',()=>{
    for(const industry of ['Home health','Hospice','SNF','Personal care home','Assisted living',null]){
      const text=lifecycleWording(lifecycleInput(fact({industry}),'trial_checkin'));
      expect(text).toContain('Your plan is on the Billing page.'); expect(text).not.toMatch(/subscription agreement|Founders Sale|introductory|\$199|\$249|12 paid months|renewal rates/i);
    }
    expect(lifecycleWording(lifecycleInput(fact(),'card_reminder'))).toContain(cardTermsWords);
  });
  it('keeps scheduling, suppression, and period-key deduplication',()=>{
    const welcome=fact(); const opts={trialPath:true};
    expect(planEmails([welcome],now,opts).candidates.map(x=>x.template)).toEqual(['welcome']);
    for(const over of [{suppressed:true},{hasEmail:false},{cancelling:true},{emails:{welcome:'sent'}}]) expect(planEmails([fact(over)],now,opts).candidates).toEqual([]);
    expect(planEmails([welcome,welcome],now,opts).candidates).toHaveLength(1);
  });
  it('blocks stale industry and changed wording before reserving or sending',async()=>{
    const input=lifecycleInput(fact(),'welcome');
    const stale=fixture([fact({industry:'Home health'})]);
    await expect(stale.send(execute(input))).rejects.toMatchObject({code:'no_longer_applies'}); expect(stale.mail.send).not.toHaveBeenCalled();
    expect(stale.store.lifecycleBeginSend).toHaveBeenCalledTimes(1);
    const changed=fixture([fact()]);
    await expect(changed.send(execute({...input,intelSegment:'assisted_living'}))).rejects.toMatchObject({code:'wording_changed'}); expect(changed.mail.send).not.toHaveBeenCalled();
  });
  it('refuses expired trial even when billing status still says trialing',async()=>{
    const f=fixture([fact({trialEnd:'2026-12-01T11:59:59Z'})]);
    await expect(f.send(execute(lifecycleInput(fact(),'welcome')))).rejects.toMatchObject({code:'no_longer_applies'});
    expect(f.mail.send).not.toHaveBeenCalled();
  });
  it('revalidates delayed card reminders against the December 23–24 UTC expiry windows before reserving a send',async()=>{
    for(const date of ['2026-12-23T12:00:00Z','2026-12-24T12:00:00Z']){
      const end=Date.parse(date);
      const day=86_400_000;
      const current=fact({trialStart:new Date(end-30*day).toISOString(),trialEnd:date,cardConfirmedAt:null});
      const input=lifecycleInput(current,'card_reminder');
      for(const left of [7,6,1.0001]){
        const asOf=new Date(end-left*day);
        const f=fixture([current],'ready',asOf);
        expect(planEmails([current],asOf,{trialPath:true}).candidates[0]?.template).toBe('card_reminder');
        expect(await f.send(execute(input))).toMatchObject({outcome:'sent',template:'card_reminder'});
        expect(f.mail.send).toHaveBeenCalledTimes(1);
      }
      // Extended trial, delayed approval at the last-day boundary, stale trialing
      // status after expiry, missing/invalid dates, and card/cancellation changes.
      for(const [over,left] of [[{trialEnd:new Date(end+8*day).toISOString()},6],[{},7.0001],[{},1],[{},0],[{},-1],[{trialEnd:null},6],[{trialEnd:'invalid'},6],[{cardConfirmedAt:new Date(end-7*day).toISOString()},6],[{cancelling:true},6],[{status:'active'},6]]){
        const f=fixture([{...current,...over}],'ready',new Date(end-left*day));
        await expect(f.send(execute(input))).rejects.toMatchObject({code:'no_longer_applies'});
        expect(f.mail.send).not.toHaveBeenCalled();
        expect(f.store.lifecycleBeginSend).toHaveBeenCalledTimes(1);
      }
    }
  });
  it('preserves database permission and frequency refusals',async()=>{
    for(const state of ['suppressed','no_address','auto_send_off','daily_limit','frequency_limited']){
      const f=fixture([fact()],state);
      await expect(f.send(execute(lifecycleInput(fact(),'welcome')))).rejects.toMatchObject({code:['daily_limit','frequency_limited'].includes(state)?'action_deferred':state});
      expect(f.mail.send).not.toHaveBeenCalled();
    }
  });
});
