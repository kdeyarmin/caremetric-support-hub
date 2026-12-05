import {it,expect,vi} from 'vitest';
import {createHmac,createHash,generateKeyPairSync,sign} from 'node:crypto';
import {growthService} from './service.mjs';
import {customerActivityClient} from './event-client.mjs';
const key='synthetic-key-for-tests-only-32-characters';
const now=Date.parse('2026-11-03T12:00:00Z');
const event={tenantId:'11111111-1111-4111-8111-111111111111',eventKey:'event-1',kind:'first_value',occurredAt:new Date(now).toISOString(),facts:{}};
const fixture=()=>{const store={event:vi.fn(async()=>({replay:false})),unsubscribe:vi.fn(async()=>true),manage:vi.fn()};return {store,service:growthService({store,features:new Set(['platform.agents.customer-growth.v1']),eventKeys:{carebase:key},signingKey:key})};};
const signed=(raw,product='carebase',stamp=String(now/1000))=>({'x-caremetric-timestamp':stamp,'x-caremetric-signature':createHmac('sha256',key).update(`${stamp}.${product}.`).update(raw).digest('hex')});
it('accepts scoped signed activity and rejects tampering, expired signatures and product swaps',async()=>{
 const {store,service}=fixture();const raw=Buffer.from(JSON.stringify(event));await service.activity('carebase',raw,signed(raw),now);expect(store.event).toHaveBeenCalledWith('carebase',event);
 for(const [product,body,headers,at] of [['carebase',Buffer.from('{}'),signed(raw),now],['caremetric-intel',raw,signed(raw),now],['carebase',raw,signed(raw),now+301000]])await expect(service.activity(product,body,headers,at)).rejects.toMatchObject({status:401});
 expect(store.event).toHaveBeenCalledTimes(1);
});
it('rejects free text and patient fields even on an authenticated product feed',async()=>{
 const {store,service}=fixture();const raw=Buffer.from(JSON.stringify({...event,facts:{patientName:'synthetic'}}));await expect(service.activity('carebase',raw,signed(raw),now)).rejects.toMatchObject({status:400});expect(store.event).not.toHaveBeenCalled();
});
it('link scanners cannot unsubscribe contacts',async()=>{
 const {store,service}=fixture();const token=service.unsubscribeToken('work-1');await service.unsubscribe(token,false);expect(store.unsubscribe).not.toHaveBeenCalled();await service.unsubscribe(token,true);expect(store.unsubscribe).toHaveBeenCalledWith(service.hash(token));
});
it('preserves the native event ID across retries and interoperates with ingress verification',async()=>{
 const {service,store}=fixture();const fetchImpl=vi.fn(async(url,request)=>({ok:true,json:()=>service.activity('carebase',Buffer.from(request.body),Object.fromEntries(Object.entries(request.headers).map(([k,v])=>[k.toLowerCase(),v])),now)}));
 const client=customerActivityClient({origin:'https://hub.example.org',product:'carebase',key,fetchImpl,now:()=>now});await client.report(event);await client.report(event);expect(store.event).toHaveBeenCalledTimes(2);expect(store.event.mock.calls[0][1].eventKey).toBe(store.event.mock.calls[1][1].eventKey);
});
it('refuses Breathe and unknown administration fields',async()=>{
 const {service,store}=fixture();await expect(service.admin('token',{operation:'create',data:{name:'Example',domain:'example.org',product:'breathe',email:'',contactName:'',role:'',goal:''}})).rejects.toMatchObject({status:400});expect(store.manage).not.toHaveBeenCalled();
});

it('native activity uses a hashed application key, rejects purchase assertions and keeps missing mappings retryable',async()=>{
 const appEvent=vi.fn(async()=>({replay:false}));const appKey='cmb_'+'x'.repeat(43);
 const service=growthService({store:{appEvent},features:new Set(['platform.agents.customer-growth.v1','platform.agents.app-growth.v1'])});
 const input={account:'000000000000000000000002',eventKey:'22222222-2222-4222-8222-222222222222',kind:'first_value',occurredAt:new Date(now).toISOString(),facts:{metric:'provider_lists',count:1}};
 await service.appActivity('Bearer '+appKey,input);
 expect(appEvent).toHaveBeenCalledWith(createHash('sha256').update(appKey).digest('hex'),input);
 for(const invalid of [{...input,kind:'paid'},{...input,tenantId:event.tenantId},{...input,facts:{count:0,metric:'provider_lists'}},{...input,facts:{patientName:'forbidden'}}]) {
  await expect(service.appActivity('Bearer '+appKey,invalid)).rejects.toMatchObject({status:400});
 }
 await expect(service.appActivity('bad',input)).rejects.toMatchObject({status:401});
 appEvent.mockRejectedValue(Object.assign(new Error('missing'),{code:'P0002'}));
 await expect(service.appActivity('Bearer '+appKey,input)).rejects.toMatchObject({status:503});
 expect(service.readiness()).toMatchObject({appEvents:true,events:{'caremetric-intel':false}});
});

it('records a SendGrid block as a bounce without opting the contact out, once the database knows soft bounces', async () => {
 const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});
 const pem=publicKey.export({type:'spki',format:'pem'});
 const message='33333333-3333-4333-8333-333333333333';
 const stamp=String(now/1000);
 const post=async(service,rows)=>{const raw=Buffer.from(JSON.stringify(rows));
  const signature=sign('sha256',Buffer.concat([Buffer.from(stamp),raw]),privateKey).toString('base64');
  return service.delivery(raw,{'x-twilio-email-event-webhook-timestamp':stamp,'x-twilio-email-event-webhook-signature':signature},now);};
 const rows=[{event:'bounce',type:'blocked',sg_event_id:'blocked-1',growth_message_id:message,timestamp:now/1000},
  {event:'bounce',type:'bounce',sg_event_id:'hard-1',growth_message_id:message,timestamp:now/1000},
  {event:'bounce',sg_event_id:'untyped-1',growth_message_id:message,timestamp:now/1000},
  {event:'dropped',sg_event_id:'dropped-1',growth_message_id:message,timestamp:now/1000}];
 const at=new Date(now).toISOString();
 const soft=vi.fn(async()=>true);
 await expect(post(growthService({store:{delivery:soft},features:new Set(['platform.agents.customer-growth.v1','platform.agents.growth-soft-bounce.v1']),webhookPublicKey:pem}),rows)).resolves.toEqual({accepted:4});
 // A block is the receiving server refusing for now (reputation, a spam filter), not a bad address: it stays a bounce, without the opt-out.
 expect(soft.mock.calls).toEqual([['blocked-1',message,'bounced',at,false],['hard-1',message,'bounced',at],['untyped-1',message,'bounced',at],['dropped-1',message,'bounced',at]]);
 // Before the database can record a bounce without the opt-out, a block keeps its old treatment.
 const legacy=vi.fn(async()=>true);
 await post(growthService({store:{delivery:legacy},features:new Set(['platform.agents.customer-growth.v1']),webhookPublicKey:pem}),rows);
 expect(legacy.mock.calls[0]).toEqual(['blocked-1',message,'bounced',at]);
});

it('keeps valid delivery and opt-out events when unusable events appear in the same signed batch', async () => {
 const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});
 const delivery=vi.fn(async()=>true);
 const service=growthService({store:{delivery},features:new Set(['platform.agents.customer-growth.v1']),webhookPublicKey:publicKey.export({type:'spki',format:'pem'})});
 const message='33333333-3333-4333-8333-333333333333';
 const event={event:'delivered',sg_event_id:'delivered-1',growth_message_id:message,timestamp:now/1000};
 const rows=[event,null,[],false,'invalid',{},
  {...event,event:{toString:null}},{...event,event:['delivered']},
  {...event,event:'toString',sg_event_id:'not-an-event'},
  {...event,sg_event_id:''},{...event,sg_event_id:'  '},
  {...event,sg_event_id:'invalid-time',timestamp:1e100},
  {...event,sg_event_id:'negative-invalid-time',timestamp:-1e100},
  {...event,event:'unsubscribe',sg_event_id:'unsubscribe-1'}];
 const stamp=String(now/1000),raw=Buffer.from(JSON.stringify(rows));
 const signature=sign('sha256',Buffer.concat([Buffer.from(stamp),raw]),privateKey).toString('base64');
 await expect(service.delivery(raw,{'x-twilio-email-event-webhook-timestamp':stamp,'x-twilio-email-event-webhook-signature':signature},now)).resolves.toEqual({accepted:2});
 expect(delivery.mock.calls).toEqual([
  ['delivered-1',message,'delivered',new Date(now).toISOString()],
  ['unsubscribe-1',message,'unsubscribe',new Date(now).toISOString()],
 ]);
});
it('offers the owner\'s "Use this site" only once the database declares it, and sends the database only a roster number and a domain',async()=>{
 const rosterUseSite=vi.fn(async()=>({graduated:true,organizationId:'org'}));
 const without=growthService({store:{rosterUseSite},features:new Set(['platform.agents.customer-growth.v1'])});
 await expect(without.admin('token',{operation:'rosterUseSite',data:{ccn:'397001',domain:'valleyhh.org'}})).rejects.toMatchObject({status:503});
 const service=growthService({store:{rosterUseSite},features:new Set(['platform.agents.customer-growth.v1','platform.agents.first-replies-2.v1'])});
 await expect(service.admin('token',{operation:'rosterUseSite',data:{ccn:'397001',domain:'https://valleyhh.org/'}})).rejects.toMatchObject({status:400});
 await expect(service.admin('token',{operation:'rosterUseSite',data:{ccn:'397001',domain:'valleyhh.org',confirmation:'phone'}})).rejects.toMatchObject({status:400});
 expect(rosterUseSite).not.toHaveBeenCalled();
 await expect(service.admin('token',{operation:'rosterUseSite',data:{ccn:'397001',domain:'valleyhh.org'}})).resolves.toEqual({graduated:true,organizationId:'org'});
 expect(rosterUseSite).toHaveBeenCalledWith('token','397001','valleyhh.org');
});

it('builds the LinkedIn company lists by market from the owner\'s read, once the paid ads and list migrations are applied',async()=>{
 const rows=[{ccn:'397001',name:'Valley Home Health',setting:'home_health',city:'Erie',state:'PA',zip:'16501',rank:50,status:'graduated',
  organizationId:'org-1',organization:'Valley Home Health',domain:'valleyhh.example',internal:false,customer:false,disqualified:false}];
 const linkedinCohortRows=vi.fn(async()=>[...rows,{...rows[0],ccn:'397002',name:'Acme Home Health',organizationId:'org-2',organization:'Acme Home Health',
  domain:'acme-health.example'}]);
 const linkedinCustomerMarkers=vi.fn(async()=>({domains:['acme-health.example'],names:[]}));
 const store={linkedinCohortRows,linkedinCustomerMarkers};
 const without=growthService({store,features:new Set(['platform.agents.customer-growth.v1'])});
 await expect(without.admin('token',{operation:'linkedinCohorts',data:{}})).rejects.toMatchObject({status:503});
 const service=growthService({store,features:new Set(['platform.agents.customer-growth.v1','platform.agents.ads.v1'])});
 await expect(service.admin('token',{operation:'linkedinCohorts',data:{market:'hospice'}})).rejects.toMatchObject({status:400});
 const answer=await service.admin('token',{operation:'linkedinCohorts',data:{}});
 expect(linkedinCohortRows).toHaveBeenCalledWith('token');
 expect(linkedinCustomerMarkers).toHaveBeenCalledWith('token');
 // A customer known only by its website is on no list.
 expect(answer.cohorts.find(c=>c.market==='home_health').companies.map(c=>c.domain)).toEqual(['valleyhh.example']);
 expect(answer.omitted).toEqual([{reason:'customer',count:1}]);
 expect(answer.cohorts.filter(c=>c.market!=='home_health').every(c=>c.count===0)).toBe(true);
 linkedinCohortRows.mockRejectedValueOnce(Object.assign(new Error('missing'),{code:'42883'}));
 await expect(service.admin('token',{operation:'linkedinCohorts',data:{}})).rejects.toMatchObject({status:503,message:expect.stringContaining('LinkedIn company lists')});
 linkedinCustomerMarkers.mockRejectedValueOnce(Object.assign(new Error('missing'),{code:'42883'}));
 await expect(service.admin('token',{operation:'linkedinCohorts',data:{}})).rejects.toMatchObject({status:503,message:expect.stringContaining('LinkedIn company lists')});
 // The mixed list of every market is gone.
 await expect(service.admin('token',{operation:'rosterCompanies',data:{}})).rejects.toMatchObject({status:400});
});

it('adds the websites confirmed for the lists alone once the audience migration is applied, and reads none before it',async()=>{
 const linkedinCohortRows=vi.fn(async()=>[]);
 const linkedinCustomerMarkers=vi.fn(async()=>({domains:[],names:[]}));
 // A nursing home chain's facilities share the chain's website: one company on the skilled nursing list.
 const facility=(n,state)=>({key:`ccn:45500${n}`,ccn:`45500${n}`,market:'skilled_nursing',name:`Maple Manor ${n}`,operator:'Evergreen Healthcare Group',chainId:'412',
  category:'Nursing home',city:'Dallas',state,zip:'75201',use:'permitted',sourceIssues:[],status:'graduated',organizationId:'domain:evergreenhealthcare.example',
  organization:null,domain:'evergreenhealthcare.example',confirmation:'name',internal:false,customer:false,disqualified:false});
 const linkedinAudienceRows=vi.fn(async()=>[facility(1,'TX'),facility(2,'OK'),{...facility(3,'TX'),status:'unresolved',organizationId:null,domain:null,confirmation:null}]);
 const store={linkedinCohortRows,linkedinCustomerMarkers,linkedinAudienceRows};
 const before=growthService({store,features:new Set(['platform.agents.customer-growth.v1','platform.agents.ads.v1'])});
 await before.admin('token',{operation:'linkedinCohorts',data:{}});
 expect(linkedinAudienceRows).not.toHaveBeenCalled();
 const service=growthService({store,features:new Set(['platform.agents.customer-growth.v1','platform.agents.ads.v1','platform.agents.growth-audience.v1'])});
 const answer=await service.admin('token',{operation:'linkedinCohorts',data:{}});
 expect(linkedinAudienceRows).toHaveBeenCalledWith('token');
 const snf=answer.cohorts.find(c=>c.market==='skilled_nursing');
 expect(snf.companies.map(c=>[c.domain,c.keys])).toEqual([['evergreenhealthcare.example',['ccn:455001','ccn:455002']]]);
 expect(snf.source).toBe('medicare_directory');
 expect(answer.omitted).toEqual([{reason:'unverified',count:1}]);
});

const launchId='00000000-0000-4000-8000-000000000009',launchCampaign='01a22025-ddd5-70e2-97ec-decc9bca9484';
it('state launches pause or resume one campaign once the controls are declared, and words Instantly\'s refusal',async()=>{
 const launches={declared:()=>true,controls:()=>true,campaign:vi.fn(async(token,launch,c,action)=>({id:launch,campaign:c,action}))};
 const service=growthService({store:{},launches,features:new Set(['platform.agents.customer-growth.v1'])});
 await expect(service.admin('token',{operation:'launchCampaign',data:{id:launchId,campaign:launchCampaign,action:'pause'}})).resolves.toEqual({id:launchId,campaign:launchCampaign,action:'pause'});
 expect(launches.campaign).toHaveBeenCalledWith('token',launchId,launchCampaign,'pause');
 await expect(service.admin('token',{operation:'launchCampaign',data:{id:launchId,campaign:launchCampaign,action:'start'}})).rejects.toMatchObject({status:400});
 await expect(service.admin('token',{operation:'launchCampaign',data:{id:launchId,campaign:'x',action:'pause'}})).rejects.toMatchObject({status:400});
 launches.campaign.mockRejectedValueOnce(Object.assign(new Error('Instantly answered 404: Campaign not found'),{code:'instantly_rejected'}));
 await expect(service.admin('token',{operation:'launchCampaign',data:{id:launchId,campaign:launchCampaign,action:'resume'}})).rejects.toMatchObject({status:502,message:expect.stringContaining('Instantly answered 404')});
});
it('state launch campaign controls are refused until the database declares them',async()=>{
 const launches={declared:()=>true,controls:()=>false,campaign:vi.fn()};
 const service=growthService({store:{},launches,features:new Set(['platform.agents.customer-growth.v1'])});
 await expect(service.admin('token',{operation:'launchCampaign',data:{id:launchId,campaign:launchCampaign,action:'pause'}})).rejects.toMatchObject({status:503});
 expect(launches.campaign).not.toHaveBeenCalled();
});
