-- Aggregate marketing receipts. Browser roles have no access to the cache or the acquisition query.
create table private.marketing_reporting_runs (
  slot bigint primary key,
  completed_at timestamptz not null default now(),
  report jsonb not null check (jsonb_typeof(report) = 'object')
);
revoke all on private.marketing_reporting_runs from public, anon, authenticated, service_role;
grant select, insert, delete on private.marketing_reporting_runs to hub_app_server;

create function private.marketing_acquisition_counts(p_from date, p_until date)
returns table(day date, record_kind text, category text, quantity bigint)
language sql stable security definer set search_path = pg_catalog
as $$
  with bounds as (
    select p_from::timestamp at time zone 'America/New_York' as lo,
           p_until::timestamp at time zone 'America/New_York' as hi
    where p_until > p_from and p_until <= p_from + 31
  ), events as (
    select (l.occurred_at at time zone 'America/New_York')::date as day, l.kind::text as kind,
      case when l.test then 'Test'
           when private.growth_internal_address(l.contact_email)
             or concat_ws(' ',l.contact_name,l.organization,l.external_id) ~* '(synthetic|smoke|verification|deyarmin|caremetric|penn.?hospice|penn.?home.?health|\m(qa|test|e2e)\M)' then 'Internal or QA'
           when nullif(trim(l.contact_email),'') is null then 'Unclassified' else 'External candidate' end as category
    from private.leads l join hub.products p on p.id=l.product_id cross join bounds
    where p.slug='caremetric-intel' and l.occurred_at >= lo and l.occurred_at < hi
    union all
    select (b.trial_start at time zone 'America/New_York')::date,'Live billing trial',
      case when private.growth_internal_tenant(b.tenant_id) or c.internal then 'Internal or QA'
           when c.known then 'External candidate' else 'Unclassified' end
    from private.billing_subscriptions b join hub.products p on p.id=b.product_id cross join bounds
    left join lateral (select bool_or(private.growth_internal_address(bc.email) or
      concat_ws(' ',bc.name,bc.email) ~* '(deyarmin|caremetric|synthetic|smoke|\m(qa|test|e2e)\M)') as internal,
      bool_or(nullif(trim(bc.email),'') is not null) as known from private.billing_customers bc
      where bc.stripe_customer_id=b.stripe_customer_id and bc.tenant_id is not distinct from b.tenant_id and bc.livemode) c on true
    where p.slug='caremetric-intel' and b.livemode and b.trial_start is not null and b.trial_start >= lo and b.trial_start < hi
  )
  select day,kind,category,count(*) from events group by day,kind,category order by day,kind,category;
$$;
revoke all on function private.marketing_acquisition_counts(date,date) from public, anon, authenticated, service_role;
grant execute on function private.marketing_acquisition_counts(date,date) to hub_app_server;
