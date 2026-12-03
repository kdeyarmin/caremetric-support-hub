-- Record actual delivered follow-ups against the precise inbound report which created the opportunity.
-- All matches require the original capture receipt and original contact. An outbound prospect is not a form submission.
create function private.sync_intel_report_contact(p_message uuid) returns void
language sql security definer set search_path = '' set timezone = 'UTC' as $$
  with matched as (
    update private.leads l set status = 'contacted', updated_at = clock_timestamp()
    from private.growth_messages m
    join private.growth_opportunities o on o.id = m.opportunity_id
    join private.growth_contacts c on c.id = m.contact_id and c.organization_id = o.organization_id
    join private.growth_organizations g on g.id = c.organization_id and not g.internal
    join hub.products p on p.slug = o.product
    where m.id = p_message and m.status = 'delivered' and m.delivered_at is not null
      and l.product_id = p.id and p.slug = 'caremetric-intel' and l.source = 'intel'
      and l.kind = 'county_report' and l.status = 'new' and not l.test
      and lower(trim(l.contact_email)) = lower(trim(c.email))
      and not private.growth_internal_address(l.contact_email)
      and not exists (select 1 from private.growth_contacts ic
        join private.growth_organizations ig on ig.id = ic.organization_id and ig.internal
        where lower(ic.email) = lower(trim(l.contact_email)))
      and o.memory->'lead'->>'kind' = l.kind
      and o.memory->'lead'->'at' = to_jsonb(l.occurred_at)
      and l.occurred_at <= m.delivered_at
      and exists (select 1 from private.audit_events a where a.action = 'growth.lead_captured'
        and a.entity_id = o.organization_id and a.metadata->>'lead' = l.id::text)
    returning l.id, l.product_id, m.id as message_id, m.delivered_at
  )
  insert into private.audit_events(action, entity_type, entity_id, product_id, changed_columns, metadata)
  select 'lead.status', 'lead', id, product_id, array['status'],
    jsonb_build_object('from','new','to','contacted','source','delivered_followup','message',message_id,'deliveredAt',delivered_at)
  from matched;
$$;
revoke all on function private.sync_intel_report_contact(uuid) from public, anon, authenticated, service_role, hub_app_server;

create function private.intel_report_contact_on_delivery() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.sync_intel_report_contact(new.id);
  return new;
end;
$$;
revoke all on function private.intel_report_contact_on_delivery() from public, anon, authenticated, service_role, hub_app_server;

create trigger intel_report_contact_on_delivery after insert or update of status, delivered_at on private.growth_messages
for each row when (new.status = 'delivered' and new.delivered_at is not null)
execute function private.intel_report_contact_on_delivery();

-- Reconcile old delivery receipts, in time order, for real inbound opportunities.
do $$
declare receipt record;
begin
  for receipt in
    select m.id from private.growth_messages m join private.growth_opportunities o on o.id = m.opportunity_id
    where o.product='caremetric-intel' and o.memory->'lead'->>'kind'='county_report'
      and m.status='delivered' and m.delivered_at is not null
    order by m.delivered_at, m.id
  loop
    perform private.sync_intel_report_contact(receipt.id);
  end loop;
end;
$$;
