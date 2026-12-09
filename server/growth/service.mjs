import { createHmac, createPublicKey, createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { HttpError } from '../sms-auth.mjs';
import { live } from '../live.mjs';
import { sendgridSignatureValid } from '../communications.mjs';
import { leadSignature } from '../leads.mjs';
import { sesGrowthEvents } from '../ses.mjs';
import { activitySchema, appActivitySchema } from './protocol.mjs';
import { receiveIntelIndustry } from './intel-industry.mjs';
import { receiveIntelFeatureEvidence } from './intel-feature-evidence.mjs';
import { products, stages } from './policy.mjs';
import { hasFirstRepliesTwo } from './first-replies.mjs';
import { buildLinkedinCohorts } from './linkedin-cohorts.mjs';
import { hasGrowthAudience } from './audience.mjs';
const uuid=z.uuid(), text=(n)=>z.string().max(n), instant=z.iso.datetime({offset:true});
const https=z.union([z.literal(''),z.url().refine(v=>new URL(v).protocol==='https:' && !new URL(v).username && !new URL(v).password)]);
export const growthSchemas={
 create:z.object({name:text(200).min(1),domain:text(253).regex(/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/),product:z.enum(products),email:z.union([z.literal(''),z.email()]),contactName:text(200),role:text(200),goal:text(2000),tenantId:uuid.optional(),internal:z.boolean().optional()}).strict(),
 opportunity:z.object({id:uuid,internal:z.boolean().optional(),tenantId:z.union([z.literal(''),uuid]).optional(),version:z.number().int().positive(),stage:z.enum(stages),goal:text(2000),nextAction:text(500).min(1),nextAt:instant,trialEnd:z.union([z.literal(''),instant]),renewalAt:z.union([z.literal(''),instant]),memory:z.object({promises:text(2000).optional(),blockers:text(2000).optional(),objections:text(2000).optional(),lossReason:text(2000).optional()}).strict()}).strict(),
 contact:z.object({id:uuid,version:z.number().int().positive(),eligibility:z.enum(['review','permitted','opted_out','undeliverable']),verified:z.boolean(),sourceUrl:https}).strict(),
 evidence:z.object({opportunityId:uuid,sourceUrl:z.url().refine(v=>new URL(v).protocol==='https:'),claim:text(4000).min(1),confidence:z.enum(['low','medium','high']),observedAt:instant}).strict(),
 policy:z.object({product:z.enum(products),version:z.number().int().positive(),enabled:z.boolean(),autoSend:z.boolean(),experimentEnabled:z.boolean().default(false),dailyLimit:z.number().int().min(1).max(100),minGapHours:z.number().int().min(24).max(720),maxTouches:z.number().int().min(1).max(3),bookingUrl:https,approvedClaim:text(1000)}).strict(),
 reconcile:z.object({id:uuid,status:z.enum(['delivered','failed']),reference:text(500).min(3)}).strict(),
 resolve:z.object({id:uuid,outcome:text(2000).min(1)}).strict(),
};
export { activitySchema } from './protocol.mjs';
/** One imported prospect: the business (name and its own domain), the product, and optionally a work address on that domain. */
export const importSchema=z.object({rows:z.array(z.object({name:text(200).min(1),domain:text(253).min(4),product:z.enum(products).optional(),email:z.union([z.literal(''),z.email().max(320)]).optional(),
  contactName:text(200).optional(),role:text(200).optional()}).strict()).min(1).max(500)}).strict();
const hash=value=>createHash('sha256').update(value).digest('hex');
const equal=(a,b)=>{const x=Buffer.from(String(a)),y=Buffer.from(String(b));return x.length===y.length&&timingSafeEqual(x,y);};
// A failure that must not opt the contact out (a transient or undetermined bounce, a reject) needs the five-argument delivery event
// (20261113280000_growth_soft_bounce_reporting.sql). Until its contract declares this feature such an event is not recorded, as before.
export const growthSoftBounceFeature='platform.agents.growth-soft-bounce.v1';
export function growthService({store,research,sites=null,contacts=null,roster=null,audience=null,people=null,deepResearch=null,learning=null,briefs=null,views=null,county=null,reports=null,priority=null,liveEvaluation=null,sequences:sequenceFactory=null,launches=null,importKey='',features,enabled=false,coldEmail=true,signingKey='',eventKeys={},webhookPublicKey='',sesEvents=null,sesEventsReady=()=>false,publicOrigin,postalAddress=''}) {
  // The sending switch and the footer's postal address are Hub settings; either may be a function, read on each use.
  const sending=()=>live(enabled)===true; const postal=()=>String(live(postalAddress)??'');
  // Settings → Customer growth → Hub cold email to prospects: off while Instantly sends all cold email (owner decision 2026-12-06). The
  // server passes the setting; a service built without it (tests, tools) keeps the earlier behaviour.
  const cold=()=>live(coldEmail)===true;
  // How far the people step goes for an address (Settings → Customer growth → Finding people's addresses), and whether the businesses'
  // mail servers can be reached from here. Before the finder's migration only CMS owners are recorded.
  const peopleServices=()=>{const finder=features?.has('platform.agents.growth-people-finder.v1')===true,mode=live(people?.mode);
    return {finder,mode:finder&&['none','published','verify'].includes(mode)?mode:'none',mailServer:people?.mailbox?.state?.()??'unknown'};};
  const ready=()=>{if(!features?.has('platform.agents.customer-growth.v1'))throw new HttpError(503,'Apply the growth database migration first.');};
  const safe=async work=>{try{return await work();}catch(e){if(e instanceof HttpError)throw e; if(['22023','22007','23514','23503','23505'].includes(e?.code))throw new HttpError(400,'Check the growth record and its references.'); if(e?.code==='40001')throw new HttpError(409,'This record changed. Refresh and review it again.'); if(e?.code==='28000')throw new HttpError(401,'Sign in again.'); if(e?.code==='42501')throw new HttpError(403,'Not permitted.'); throw e;}};
  const parse=(schema,input)=>{const parsed=schema.safeParse(input); if(!parsed.success)throw new HttpError(400,'Invalid growth request.');return parsed.data;};
  const unsubscribeToken=workId=>createHmac('sha256',signingKey).update(`growth:${workId}`).digest('hex');
  // The owner's own email sequences (owner-sequence.mjs), given growth's signing for their unsubscribe links. Without the signing key their
  // links cannot be made, so preparing and sending refuse until it is set.
  const sequences=typeof sequenceFactory==='function'?sequenceFactory(signingKey.length>=32?{unsubscribeToken,hash}:{unsubscribeToken:null,hash:null}):sequenceFactory;
  // An owner sequence's own words for a refusal it raised (a person who may not be emailed, a date, a stale version), else growth's.
  const sequenceSafe=async work=>{try{return await work();}catch(e){
    if(e instanceof HttpError)throw e;
    if(['template','campaign','dates','weekday','order','steps','signing','too_many','too_large','unclosed_quote'].includes(e?.code))throw new HttpError(400,e.message);
    if(['22023','P0002'].includes(e?.code)&&typeof e.message==='string'&&e.message.length<=300)throw new HttpError(e.code==='P0002'?404:400,e.message);
    if(e?.code==='40001')throw new HttpError(409,typeof e.message==='string'&&e.message.length<=300?e.message:'This sequence changed. Refresh it.');
    return safe(()=>{throw e;});}};
  // A state launch's own words for a refusal (a state already open, a launch that changed), else growth's.
  const launchSafe=async work=>{try{return await work();}catch(e){
    if(e instanceof HttpError)throw e;
    if(e?.code==='state')throw new HttpError(400,e.message);
    // Instantly's refusal of a pause or resume, in the Hub's own words (instantly.mjs never puts the key or the request in a message).
    if(['not_declared','instantly_not_configured'].includes(e?.code))throw new HttpError(503,e.message);
    if(typeof e?.code==='string'&&e.code.startsWith('instantly_')&&typeof e.message==='string'&&e.message.length<=300)throw new HttpError(502,`${e.message}. Nothing changed in Instantly; try again, or use Instantly itself.`);
    if(['22023','P0002'].includes(e?.code)&&typeof e.message==='string'&&e.message.length<=300)throw new HttpError(e.code==='P0002'?404:400,e.message);
    if(e?.code==='40001')throw new HttpError(409,typeof e.message==='string'&&e.message.length<=300?e.message:'This launch changed. Refresh it.');
    return safe(()=>{throw e;});}};
  return {
    ready, store, research, sites, contacts, roster, audience, people, deepResearch, learning, briefs, views, county, reports, priority, liveEvaluation, sequences, launches, get enabled(){return sending();}, get coldEmail(){return cold();}, unsubscribeToken, hash, signingReady:signingKey.length>=32,
    // Configuration only: no provider request and no credential value leaves this service.
    readiness() {
      let deliveryFeedback = false;
      try { createPublicKey(webhookPublicKey.includes('BEGIN') ? webhookPublicKey : { key: Buffer.from(webhookPublicKey, 'base64'), format: 'der', type: 'spki' }); deliveryFeedback = true; } catch { /* Missing or invalid key. */ }
      // Amazon SES events (docs/AMAZON_SES.md) count too: either service's delivery feedback reaches the growth record.
      if (sesEventsReady() === true) deliveryFeedback = true;
      return { sending: sending(), signing: signingKey.length >= 32, postalAddress: Boolean(postal().trim()), publicOrigin: /^https:\/\//.test(publicOrigin ?? ''),
        research: research?.configured === true, deliveryFeedback, appEvents: features?.has('platform.agents.app-growth.v1') === true,
        events: Object.fromEntries(products.map(product => [product, typeof eventKeys[product] === 'string' && eventKeys[product].length >= 32])) };
    },
    configured:()=>sending()&&signingKey.length>=32&&postal().trim().length>0&&/^https:\/\//.test(publicOrigin??''),
    async admin(token,input) {
      ready(); const {operation,data}=parse(z.object({operation:z.string(),data:z.record(z.string(),z.unknown()).default({})}).strict(),input);
      if(operation==='workspace') {const {offset}=parse(z.object({offset:z.number().int().min(0).default(0)}).strict(),data);return safe(async()=>({...await store.workspace(token,offset),services:{sending:sending(),signing:signingKey.length>=32,postalAddress:Boolean(postal().trim()),research:Boolean(research?.configured),roster:features?.has('platform.agents.growth-roster.v1')===true,people:features?.has('platform.agents.growth-people.v1')===true,learning:features?.has('platform.agents.growth-learning.v1')===true,addressCheck:features?.has('platform.agents.growth-address-check.v1')===true,briefs:features?.has('platform.agents.growth-brief.v1')===true,sequences:sequences?.declared?.()===true,launches:launches?.declared?.()===true}}));}
      if(operation==='campaignAttribution') {
        parse(z.object({}).strict(),data);
        return safe(async()=>{try{return await store.campaignAttribution(token);}catch(e){if(e?.code==='42883')throw new HttpError(503,'Apply the campaign attribution database migration first.');throw e;}});
      }
      if(operation==='roster') {
        // The Medicare roster's progress (Settings → Customer growth → Find prospects from the Medicare roster).
        if(!features?.has('platform.agents.growth-roster.v1'))throw new HttpError(503,'Apply the roster database migration first.');
        const {offset}=parse(z.object({offset:z.number().int().min(0).max(100000).default(0)}).strict(),data);
        return safe(async()=>({...await store.roster(token,offset),services:{feed:roster?.feed?.readiness?.()??{declared:false,enabled:false,signing:false},
          states:(()=>{const value=live(roster?.states);return Array.isArray(value)?value:[];})(),daily:live(roster?.daily)??25,research:Boolean(research?.configured),sites:Boolean(sites?.configured),
          companyList:features?.has('platform.agents.ads.v1')===true,useSite:hasFirstRepliesTwo(features)}}));
      }
      if(operation==='rosterUseSite') {
        // The owner's "Use this site" (owner decision 2026-11-24): one of the sites the web search suggested for an agency it did not
        // find. The database checks that the site is one of that agency's suggestions and records the owner as having chosen it.
        if(!hasFirstRepliesTwo(features))throw new HttpError(503,'Apply the website search database migration first.');
        const parsed=parse(z.object({ccn:z.string().regex(/^[A-Z0-9]{6,10}$/),domain:z.string().min(4).max(253).regex(/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/)}).strict(),data);
        return safe(()=>store.rosterUseSite(token,parsed.ccn,parsed.domain));
      }
      if(operation==='linkedinCohorts') {
        // LinkedIn company lists by market (issue #368; Growth → Medicare roster → LinkedIn company lists): one list a market, the
        // multi-market companies on their own list, and why every other agency is on none. A customer is known by a linked organization,
        // its website or its name. The owner uploads them; nothing is sent. Once the audience migration is applied, the websites confirmed
        // for the lists alone (Intel's company directory, growth/audience.mjs) are read too, so all five markets can fill.
        if(!features?.has('platform.agents.ads.v1'))throw new HttpError(503,'Apply the paid ads database migration first.');
        parse(z.object({}).strict(),data);
        return safe(async()=>{
          try{
            const rows=await store.linkedinCohortRows(token);
            const directory=hasGrowthAudience(features)?await store.linkedinAudienceRows(token):[];
            return buildLinkedinCohorts(rows,{directory,customers:await store.linkedinCustomerMarkers(token)});
          }
          catch(e){if(e?.code==='42883')throw new HttpError(503,'Apply the LinkedIn company lists database migration first.');throw e;}
        });
      }
      if(['people','peopleDecide','import'].includes(operation)) {
        if(!features?.has('platform.agents.growth-people.v1'))throw new HttpError(503,'Apply the people database migration first.');
        if(operation==='people')return safe(async()=>({...await store.people(token,parse(z.object({offset:z.number().int().min(0).max(100000).default(0)}).strict(),data).offset),
          services:peopleServices()}));
        if(operation==='peopleDecide'){const parsed=parse(z.object({ids:z.array(uuid).min(1).max(200),decision:z.enum(['permit','refuse'])}).strict(),data);return safe(async()=>({decided:await store.peopleDecide(token,parsed.ids,parsed.decision)}));}
        return safe(()=>store.importList(token,parse(importSchema,data).rows));
      }
      if(operation==='brief') {
        // An opportunity's account brief, both parts (Settings → Customer growth → Write an account brief before the first email).
        if(!features?.has('platform.agents.growth-brief.v1'))throw new HttpError(503,'Apply the account brief database migration first.');
        return safe(async()=>({brief:await store.brief(token,parse(z.object({id:uuid}).strict(),data).id)}));
      }
      if(['sendGuard','sendGuardResume'].includes(operation)) {
        // Addresses checked before the first email, and the bounce guard (Settings → Customer growth).
        if(!features?.has('platform.agents.growth-address-check.v1'))throw new HttpError(503,'Apply the address check database migration first.');
        parse(z.object({}).strict(),data);
        return safe(()=>operation==='sendGuard'?store.sendGuard(token):store.sendGuardResume(token));
      }
      if(['learning','learningDecide'].includes(operation)) {
        // What is working: the weekly memos (Settings → Customer growth → Write from what is working).
        if(!features?.has('platform.agents.growth-learning.v1'))throw new HttpError(503,'Apply the learning database migration first.');
        if(operation==='learning'){parse(z.object({}).strict(),data);return safe(async()=>({memos:await store.learning(token),services:{enabled:live(learning?.enabled)===true}}));}
        const parsed=parse(z.object({id:uuid,decision:z.enum(['activate','reject'])}).strict(),data);
        return safe(()=>store.learningDecide(token,parsed.id,parsed.decision));
      }
      if(operation==='detail')return safe(()=>store.detail(token,parse(z.object({id:uuid}).strict(),data).id));
      if(operation==='research') {
        const parsed=parse(z.object({id:uuid}).strict(),data);
        // Authorize and resolve the organization server-side; never fetch a browser-supplied URL.
        const target=await safe(()=>store.researchTarget(token,parsed.id));
        if(!research?.configured)throw new HttpError(503,'Configure the business research provider first.');
        const rows=await research.search(target.product,{domain:target.domain});
        for(const row of rows) await safe(()=>store.manage(token,'evidence',{opportunityId:parsed.id,sourceUrl:row.url,claim:row.claim,confidence:'low',observedAt:new Date().toISOString()}));
        return {count:rows.length};
      }
      if(['sequences','sequence','sequencePrepare','sequenceApprove','sequenceStop','sequenceDiscard'].includes(operation)) {
        // The owner's own email sequences (docs/OWNER_SEQUENCES.md).
        if(!sequences?.declared?.())throw new HttpError(503,'Apply the owner sequences database migration first.');
        if(operation==='sequences'){parse(z.object({}).strict(),data);return sequenceSafe(async()=>({sequences:await sequences.list(token),templates:sequences.templates,services:sequences.readiness()}));}
        if(operation==='sequence')return sequenceSafe(()=>sequences.detail(token,parse(z.object({id:uuid}).strict(),data).id));
        if(operation==='sequencePrepare') {
          const parsed=parse(z.object({name:text(120).min(1),csv:text(30000).min(1),template:text(60).optional(),campaign:z.string().regex(/^[a-z0-9-]{1,60}$/),
            sendDates:z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).min(1).max(5),dailyLimit:z.number().int().min(1).max(30).default(8)}).strict(),data);
          return sequenceSafe(()=>sequences.prepare(token,parsed));
        }
        if(operation==='sequenceApprove'){const parsed=parse(z.object({id:uuid,version:z.number().int().positive()}).strict(),data);return sequenceSafe(()=>sequences.approve(token,parsed.id,parsed.version));}
        if(operation==='sequenceStop'){const parsed=parse(z.object({id:uuid,recipient:uuid.optional()}).strict(),data);return sequenceSafe(()=>sequences.stop(token,parsed.id,parsed.recipient??null));}
        return sequenceSafe(()=>sequences.discard(token,parse(z.object({id:uuid}).strict(),data).id));
      }
      if(['launches','launch','launchRequest','launchApprove','launchMore','launchLookUp','launchWebsites','launchCancel','launchCampaign'].includes(operation)) {
        // State launches (docs/STATE_LAUNCHES.md): the owner picks a state; the Marketing Manager builds it in Instantly.
        if(!launches?.declared?.())throw new HttpError(503,'Apply the state launches database migration first.');
        if(operation==='launches'){parse(z.object({}).strict(),data);return launchSafe(()=>launches.list(token));}
        if(operation==='launchRequest')return launchSafe(()=>launches.request(token,parse(z.object({state:z.string().regex(/^[A-Z]{2}$/)}).strict(),data).state));
        // Pause or resume one campaign of a launched state (20261128220000_state_launch_controls.sql).
        if(operation==='launchCampaign'){
          if(!launches.controls?.())throw new HttpError(503,'Apply the state launch controls database migration first.');
          const input=parse(z.object({id:uuid,campaign:z.string().regex(/^[0-9a-f-]{36}$/),action:z.enum(['pause','resume'])}).strict(),data);
          return launchSafe(()=>launches.campaign(token,input.id,input.campaign,input.action));
        }
        const {id}=parse(z.object({id:uuid}).strict(),data);
        if(operation==='launch')return launchSafe(()=>launches.detail(token,id));
        if(operation==='launchApprove')return launchSafe(()=>launches.approve(token,id));
        if(operation==='launchMore')return launchSafe(()=>launches.more(token,id));
        // Instantly's people search for the facilities Hunter could not place (20261208020000_state_launch_instantly.sql).
        if(operation==='launchLookUp'){if(typeof launches.lookUp!=='function')throw new HttpError(503,'Apply the state launch Instantly database migration first.');return launchSafe(()=>launches.lookUp(token,id));}
        if(operation==='launchWebsites'){if(typeof launches.websites!=='function')throw new HttpError(503,'Apply the website-pass database migration first.');return launchSafe(()=>launches.websites(token,id));}
        return launchSafe(()=>launches.cancel(token,id));
      }
      if(!growthSchemas[operation])throw new HttpError(400,'Unsupported growth action.');
      return safe(()=>store.manage(token,operation,parse(growthSchemas[operation],data)));
    },
    async activity(product,raw,headers,now=Date.now()) {
      ready(); const key=eventKeys[product]; const stamp=headers['x-caremetric-timestamp'];
      if(!products.includes(product)||!key||key.length<32||!/^\d{10}$/.test(stamp??'')||Math.abs(now-Number(stamp)*1000)>300000)throw new HttpError(401,'Invalid event signature.');
      const expected=createHmac('sha256',key).update(`${stamp}.${product}.`).update(raw).digest('hex');
      if(!equal(headers['x-caremetric-signature'],expected))throw new HttpError(401,'Invalid event signature.');
      let input;try{input=JSON.parse(raw);}catch{throw new HttpError(400,'Invalid event.');}
      return safe(()=>store.event(product,parse(activitySchema,input)));
    },
    /** A list built elsewhere (a Claude session with a prospecting connector, a spreadsheet), signed like the lead forms. */
    async importSigned(raw,headers,now=Date.now()) {
      ready();
      if(!features?.has('platform.agents.growth-people.v1'))throw new HttpError(503,'List import is not available yet.');
      const stamp=headers['x-caremetric-timestamp'];
      if(typeof importKey!=='string'||importKey.length<32||!/^\d{10}$/.test(stamp??'')||Math.abs(now-Number(stamp)*1000)>300000)throw new HttpError(401,'Invalid import signature.');
      if(!equal(headers['x-caremetric-signature'],leadSignature(importKey,stamp,raw)))throw new HttpError(401,'Invalid import signature.');
      let input;try{input=JSON.parse(raw);}catch{throw new HttpError(400,'Invalid list.');}
      return safe(()=>store.importServer(parse(importSchema,input).rows));
    },
    async appFeatureEvidence(authorization,input) {
      ready();
      return receiveIntelFeatureEvidence({store,features,authorization,input,HttpError});
    },
    async appIndustry(authorization,input) {
      ready();
      return receiveIntelIndustry({store,features,authorization,input,HttpError});
    },
    async appActivity(authorization,input) {
      ready();
      if(!features?.has('platform.agents.app-growth.v1'))throw new HttpError(503,'Application activity is not available yet.');
      const match=typeof authorization==='string'&&/^Bearer (cmb_[A-Za-z0-9_-]{43})$/.exec(authorization);
      if(!match)throw new HttpError(401,'Application key required.');
      const data=parse(appActivitySchema,input);
      try { return await store.appEvent(hash(match[1]),data); }
      catch(error) {
        if(error?.code==='28000')throw new HttpError(401,'Application key required.');
        if(error?.code==='P0002')throw new HttpError(503,'The application account is not linked yet. Retry after billing connects it.');
        return safe(()=>{throw error;});
      }
    },
    async delivery(raw,headers,now=Date.now()) {
      ready(); const stamp=headers['x-twilio-email-event-webhook-timestamp'],signature=headers['x-twilio-email-event-webhook-signature'];
      let key;try{key=createPublicKey(webhookPublicKey.includes('BEGIN')?webhookPublicKey:{key:Buffer.from(webhookPublicKey,'base64'),format:'der',type:'spki'});}catch{throw new HttpError(503,'Email event verification is not configured.');}
      if(!/^\d{10}$/.test(stamp??'')||Math.abs(now-Number(stamp)*1000)>300000||!sendgridSignatureValid(key,signature,stamp,raw))throw new HttpError(401,'Invalid delivery signature.');
      let rows;try{rows=JSON.parse(raw);}catch{throw new HttpError(400,'Invalid events.');}
      if(!Array.isArray(rows)||rows.length>500)throw new HttpError(400,'Invalid events.');
      let accepted=0; const kinds={delivered:'delivered',bounce:'bounced',dropped:'bounced',spamreport:'complaint',unsubscribe:'unsubscribe',group_unsubscribe:'unsubscribe'};
      for(const row of rows) {
        // One unusable provider event must not prevent the rest of the signed batch (especially opt-outs and complaints) from being
        // recorded. A finite number can still be outside Date's range, and an empty event id cannot be used for deduplication.
        // An owner sequence's email carries its own reference (owner-sequence.mjs), never a growth message's.
        if(row&&typeof row==='object'&&!Array.isArray(row)&&z.uuid().safeParse(row.owner_sequence_message_id).success&&sequences?.declared?.()
          &&typeof row.event==='string'&&Object.hasOwn(kinds,row.event)&&typeof row.sg_event_id==='string'&&row.sg_event_id.trim()&&row.sg_event_id.length<=200
          &&Number.isFinite(row.timestamp)&&Number.isFinite(new Date(row.timestamp*1000).getTime())) {
          await sequences.delivery(row.sg_event_id,row.owner_sequence_message_id,kinds[row.event],new Date(row.timestamp*1000).toISOString(),!(row.event==='bounce'&&row.type==='blocked'));
          accepted++; continue;
        }
        if(!row||typeof row!=='object'||Array.isArray(row)||typeof row.event!=='string'||!Object.hasOwn(kinds,row.event)
          ||!z.uuid().safeParse(row.growth_message_id).success||typeof row.sg_event_id!=='string'||!row.sg_event_id.trim()||row.sg_event_id.length>200
          ||!Number.isFinite(row.timestamp))continue;
        const occurredAt=new Date(row.timestamp*1000);
        if(!Number.isFinite(occurredAt.getTime()))continue;
        // A block (bounce of type "blocked") is the receiving server refusing for now, for the sender's reputation or a spam filter, not a
        // bad address: like a soft SES bounce it is a bounce without the opt-out, once the database can record one (soft-bounce feature).
        const soft=row.event==='bounce'&&row.type==='blocked'&&features?.has(growthSoftBounceFeature);
        await store.delivery(...[row.sg_event_id,row.growth_message_id,kinds[row.event],occurredAt.toISOString(),...(soft?[false]:[])]); accepted++;
      }
      return {accepted};
    },
    /**
     * Amazon SES delivery, bounce and complaint events, as SNS notifications from the configuration set's event destination
     * (docs/AMAZON_SES.md). `sesEvents` checks the SNS signature and the topic, and confirms the subscription when SNS asks.
     */
    async sesDelivery(raw) {
      ready(); if(typeof sesEvents!=='function')throw new HttpError(503,'Amazon SES events are not configured.');
      let result;try{result=await sesEvents(raw);}catch(error){throw new HttpError(error?.status??400,error?.message??'Invalid notification.');}
      if(!result?.notification)return {accepted:0,...(result?.confirmed?{confirmed:true}:{})};
      let accepted=0;
      for(const event of sesGrowthEvents(result.notification)){if(!z.uuid().safeParse(event.messageId).success)continue; if(event.suppress===false&&!features?.has(growthSoftBounceFeature))continue; await store.delivery(event.id,event.messageId,event.kind,event.at,event.suppress??true); accepted++;}
      return {accepted};
    },
    /** Instantly's webhook for every campaign of the workspace (server/outreach/webhook.mjs): replies, opt-outs and bounces. */
    async instantlyEvent(raw,headers) {
      if(!launches?.declared?.())throw new HttpError(503,'State launches are not available yet.');
      try{return await launches.event(raw,headers);}
      catch(e){
        if(e?.code==='unauthorized')throw new HttpError(401,'Invalid webhook key.');
        if(e?.code==='not_configured'||e?.code==='not_declared')throw new HttpError(503,e.message);
        if(e?.code==='invalid')throw new HttpError(400,'Invalid event.');
        if(e?.code==='22023')return {accepted:0};
        throw e;
      }
    },
    async unsubscribe(token,confirm) {
      ready(); if(!/^[a-f0-9]{64}$/.test(token))throw new HttpError(400,'Invalid unsubscribe link.');
      if(confirm){const done=await store.unsubscribe(hash(token)); if(done!==true&&sequences?.declared?.())await sequences.unsubscribe(hash(token));}
      return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>CareMetric preferences</title><h1>${confirm?'Your preference is recorded':'CareMetric email preferences'}</h1>${confirm?'<p>You will receive no more messages from these growth campaigns.</p>':'<form method="post"><button>Unsubscribe from growth messages</button></form>'}</html>`;
    },
  };
}
