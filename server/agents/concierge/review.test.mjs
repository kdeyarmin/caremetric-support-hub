import { describe, expect, it, vi } from 'vitest';
import { billingNavigation, communicationReviewHandlers } from './review.mjs';
import { specialistFor } from './resolution.mjs';

const id='11111111-1111-4111-8111-111111111111', messageId='22222222-2222-4222-8222-222222222222';
const base={ id, reference:42, status:'new', channel:'email', senderVerified:true, canEmail:true, productSlug:'caremetric-intel', subject:'Billing question', answered:false,
  latestInboundId:messageId,headMessageId:messageId,account:{paying:true},sender:{} };
const snapshot=(body,over={})=>({...base,...over,messages:[{id:messageId,direction:'inbound',body}]});
const task=(agentKey,category,over={})=>({ id:'task',agentKey,agent:{autonomy:'act'},payload:{communicationId:id,messageId,category}, ...over });
const guide={title:'Plans, add-ons, invoices, and payments',body:'Open Plans & add-ons in Customer center and select the connected application. Use Invoices & payments to update shared payment details or pay an open invoice in Stripe.'};
const fixture=(snap,{guideAvailable=true,targets=[],fetchImpl=vi.fn()}={})=>{
  const store={notificationCount:vi.fn(async()=>0),communicationSnapshot:vi.fn(async()=>snap),enqueue:vi.fn(async()=>'next'),proposeAction:vi.fn(async()=>({created:true,status:'auto_approved'})),
    startRun:vi.fn(async()=>'run'),finishRun:vi.fn(async()=>{})};
  const notifier={send:vi.fn(async()=>[{channel:'email',delivery:'sent'}])};
  const guides={top:vi.fn(async()=>guideAvailable?[guide]:[])};
  const handlers=communicationReviewHandlers({store,notifier,guides,targets,fetchImpl,features:new Set(['platform.agents.communications-resolution.v1'])});
  return {store,notifier,guides,handlers,fetchImpl};
};

describe('specialist communication review',()=>{
  it('routes financial, technical, business and unsupported channel inquiries without changing legal/security paths',()=>{
    expect(specialistFor({category:'billing'})).toEqual({agentKey:'account_manager',category:'billing'});
    expect(specialistFor({category:'outage'})).toEqual({agentKey:'platform_engineer',category:'outage'});
    expect(specialistFor({category:'general',sender:'machine_sender'})).toEqual({agentKey:'chief_of_staff',category:'business_notice'});
    expect(specialistFor({category:'general',channel:'sms',channelEnabled:false})).toEqual({agentKey:'support_concierge',category:'channel_review'});
    expect(specialistFor({category:'security',sender:'machine_sender'})).toBeNull();
  });
  it('lets the Account Manager delegate only exact verified public billing navigation to the authorized Concierge',async()=>{
    const h=fixture(snapshot('Where can I view my invoice?'));
    expect(await h.handlers['communication.review'](task('account_manager','billing'))).toMatchObject({result:{resolution:'queued',next:'billing_guide'}});
    expect(h.store.enqueue).toHaveBeenCalledWith('support_concierge','communication.billing_guide','communication-billing-guide:'+messageId,expect.objectContaining({payload:{communicationId:id,messageId}}));
    expect(h.store.proposeAction).not.toHaveBeenCalled();
    expect(h.notifier.send).not.toHaveBeenCalled();
    expect(await h.handlers['communication.billing_guide'](task('support_concierge',undefined))).toMatchObject({status:'awaiting_approval',result:{reply:'answer_approved'}});
    expect(h.store.proposeAction).toHaveBeenCalledWith(expect.objectContaining({kind:'communication.answer',input:expect.objectContaining({sources:[guide.title],basedOnMessageId:messageId})}));
    expect(h.notifier.send).not.toHaveBeenCalled();
  });
  it('does not answer disputes, compound requests, unknown senders, other products or an already-answered thread',()=>{
    for(const [body,over] of [['Please refund my invoice.',{}],['Where can I view my invoice? Also refund it.',{}],['Where can I view my invoice?',{senderVerified:null}],['Where can I view my invoice?',{productSlug:'pennsync'}],['Where can I view my invoice?',{answered:true}]]){
      const s=snapshot(body,over); expect(billingNavigation(s,s.messages[0])).toBe(false);
    }
  });
  it('does not invent guidance if the published product guide is unavailable',async()=>{
    const h=fixture(snapshot('Where can I view my invoice?'),{guideAvailable:false});
    expect(await h.handlers['communication.review'](task('account_manager','billing'))).toMatchObject({result:{resolution:'exception',reason:'billing_authority'}});
    expect(h.store.enqueue).not.toHaveBeenCalled();
    expect(h.store.proposeAction).not.toHaveBeenCalled();
  });
  it('uses a pinned health endpoint but never claims a reported case is resolved',async()=>{
    const h=fixture(snapshot('The system is down for everyone.',{subject:'Outage'}),{targets:[{key:'intel',url:'https://intel.example.test/health'}],fetchImpl:vi.fn(async()=>({status:200}))});
    expect(await h.handlers['communication.review'](task('platform_engineer','outage'))).toMatchObject({result:{resolution:'exception',reason:'incident_diagnostics',probe:'healthy'}});
    expect(h.fetchImpl).toHaveBeenCalledWith('https://intel.example.test/health',expect.anything());
    expect(h.store.proposeAction).not.toHaveBeenCalled();
  });
  it('does not follow vendor links or disclose unverified account data',async()=>{
    const h=fixture(snapshot('Click this link to pay.',{senderVerified:false,sender:{machine:true}}));
    expect(await h.handlers['communication.review'](task('chief_of_staff','business_notice'))).toMatchObject({result:{resolution:'exception',reason:'vendor_action'}});
    expect(h.fetchImpl).not.toHaveBeenCalled();
    expect(h.store.proposeAction).not.toHaveBeenCalled();
  });
});

describe('historical communication reconciliation',()=>{
  it('records a confirmed exception without sending, proposing, or notifying individually',async()=>{
    const h=fixture(null);
    h.store.communicationReconcileSnapshot=vi.fn(async()=>({reference:42,channel:'email',reason:'ack_sender_unverified'}));
    const r=await h.handlers['communication.reconcile'](task('support_concierge',undefined));
    expect(r.result).toMatchObject({resolution:'exception',reason:'ack_sender_unverified',reference:42});
    expect(r.result.nextStep).toContain('Do not send');
    expect(h.store.communicationSnapshot).not.toHaveBeenCalled();
    expect(h.store.proposeAction).not.toHaveBeenCalled();
    expect(h.store.enqueue).not.toHaveBeenCalled();
    expect(h.notifier.send).not.toHaveBeenCalled();
    expect(h.fetchImpl).not.toHaveBeenCalled();
  });
  it('rechecks eligibility and skips a resolved or superseded conversation',async()=>{
    const h=fixture(null);
    h.store.communicationReconcileSnapshot=vi.fn(async()=>null);
    expect(await h.handlers['communication.reconcile'](task('support_concierge',undefined))).toEqual({result:{skipped:'superseded_or_resolved'}});
    expect(h.store.proposeAction).not.toHaveBeenCalled();
  });
});


it('shares the Concierge warning cap for specialist decisions', async () => {
  const h = fixture(snapshot('Please refund my invoice.'));
  h.store.notificationCount.mockImplementation(async ({ prefix }) => prefix === 'concierge:warn:' ? 20 : 0);
  await h.handlers['communication.review'](task('account_manager','billing'));
  expect(h.notifier.send).toHaveBeenCalledWith(expect.objectContaining({ dedupeKey: expect.stringMatching(/^concierge:rollup:warning:/) }));
});

it('retries the billing-guide approval alert when a proposal already exists', async () => {
  const h = fixture(snapshot('Where can I view my invoice?'));
  h.store.proposeAction.mockResolvedValueOnce({ created: true, status: 'proposed' }).mockResolvedValueOnce({ created: false, status: 'proposed' });
  h.notifier.send.mockResolvedValueOnce([{ channel: 'email', delivery: 'failed' }]);
  const handler = h.handlers['communication.billing_guide'];
  await expect(handler(task('support_concierge',undefined))).rejects.toMatchObject({ code: 'alert_not_delivered', transient: true });
  await handler(task('support_concierge',undefined));
  expect(h.notifier.send.mock.calls[0][0].dedupeKey).toBe(h.notifier.send.mock.calls[1][0].dedupeKey);
});

it('keeps vendor receipts separate from customer billing without recording a payment', async()=>{
  const h=fixture(snapshot('Your invoice is ready.',{subject:'You have a new invoice from SendGrid (INV123)',sender:{machine:true}}));
  h.store.communicationNoticeDisposition=vi.fn(async()=> 'vendor_finance');
  const handlers=communicationReviewHandlers({store:h.store,notifier:h.notifier,guides:h.guides,features:new Set(['platform.agents.communications-resolution.v1','platform.agents.communications-notices.v1'])});
  const result=await handlers['communication.review'](task('account_manager','billing'));
  expect(result.result).toMatchObject({resolution:'exception',reason:'vendor_finance_source'});
  expect(h.store.proposeAction).not.toHaveBeenCalled();
  expect(h.store.enqueue).not.toHaveBeenCalled();
});
