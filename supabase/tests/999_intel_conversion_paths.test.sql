begin;
select no_plan();
create temporary table growth_receipt_fixture as
  select gen_random_uuid() as org, gen_random_uuid() as contact, gen_random_uuid() as opportunity, gen_random_uuid() as message,
    (now() - interval '10 minutes') as requested;
insert into private.growth_organizations(id,name,domain,internal)
select org,'Receipt fixture','county-receipt-fixture.invalid',false from growth_receipt_fixture;
insert into private.growth_contacts(id,organization_id,email,source_kind)
select contact,org,'operator@county-receipt-fixture.invalid','inbound' from growth_receipt_fixture;
insert into private.leads(source,kind,external_id,occurred_at,contact_email,product_id)
select 'intel','county_report','receipt-fixture-'||n,requested+(n-1)*interval '1 minute','operator@county-receipt-fixture.invalid',p.id
from growth_receipt_fixture cross join generate_series(1,2) n join hub.products p on p.slug='caremetric-intel';
insert into private.growth_opportunities(id,organization_id,product,contact_id,memory)
select opportunity,org,'caremetric-intel',contact,jsonb_build_object('lead',jsonb_build_object('kind','county_report','at',requested))
from growth_receipt_fixture;
insert into private.audit_events(action,entity_type,entity_id,metadata)
select 'growth.lead_captured','growth',org,jsonb_build_object('lead',l.id)
from growth_receipt_fixture cross join private.leads l where l.external_id like 'receipt-fixture-%';
insert into private.growth_messages(id,opportunity_id,contact_id,purpose,subject,body,opportunity_version,contact_version,policy_version,unsubscribe_hash)
select message,opportunity,contact,'marketing','Your county report','Here is your county report.',1,1,1,repeat('b',64) from growth_receipt_fixture;
select is((select status from private.leads where external_id='receipt-fixture-1'),'new','A draft does not count as a delivery');
update private.growth_messages set status='delivered',delivered_at=now() where id=(select message from growth_receipt_fixture);
select is((select status from private.leads where external_id='receipt-fixture-1'),'contacted','Confirmed delivery advances the captured request');
select is((select status from private.leads where external_id='receipt-fixture-2'),'new','Another request by the same contact is independent');
update private.growth_messages set delivered_at=delivered_at where id=(select message from growth_receipt_fixture);
select is((select count(*)::integer from private.audit_events a join private.leads l on l.id=a.entity_id
  where l.external_id='receipt-fixture-1' and a.action='lead.status'),1,'Replayed delivery is idempotent');
select ok(not has_function_privilege('authenticated','private.sync_intel_report_contact(uuid)','EXECUTE'),
  'A browser cannot mark a report delivered');
select is((select count(*)::integer from private.intel_organic_release_catalog c cross join jsonb_each_text(c.messages) msg
  where c.sequence between 3 and 8 and msg.value like '%caremetricintel.com/county-report%'),18,'Future catalog entries offer the free county report');
select is((select count(*)::integer from private.intel_organic_release_catalog c cross join jsonb_each_text(c.messages) msg
  where c.sequence between 3 and 8 and msg.key in ('facebook','linkedin') and msg.value like '%utm_source='||msg.key||'&utm_medium=social&%'),12,
  'Clickable organic destinations identify their platform and medium');
select ok(not has_function_privilege('authenticated','private.intel_inbound_acquisition(timestamptz,timestamptz)','EXECUTE'),
  'Acquisition classification is available only through the existing authorized aggregate reader');
select is((private.intel_inbound_acquisition(now()-interval '1 hour',now())->>'outside_report_requests')::integer,0,
  'Synthetic county reports from a reserved domain are excluded from outside requests');
select is(private.agent_scorecard_facts_json(now()-interval '1 hour',now())->'intelInbound',
  private.intel_inbound_acquisition(now()-interval '1 hour',now()),'The dashboard and the standalone audit use the same classification');
select * from finish();
rollback;
