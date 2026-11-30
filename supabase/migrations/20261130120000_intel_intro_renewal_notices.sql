-- The email that tells an Intel customer, ahead of time, that its introductory rate ends (Intel issue #337, owner request of
-- 2026-11-30).
--
-- Why. Since 2026-11-30 a new Intel subscription pays a fixed introductory rate for its first 12 paid months, then the regular
-- rate (server/intel-fixed-intro.mjs). Intel's Terms say: "We will tell you about a price increase at least 30 days before it
-- applies", by email to the addresses on the account. Nothing told a paying customer when its introductory year ends.
--
-- What. The Hub server (server/intel-renewal-notice.mjs) looks once an hour, from 9:00 to 17:00 Eastern, at the live Intel
-- subscriptions that still carry an introductory coupon (cm_intel_intro_*) and began at least a year less 42 days ago. It reads each
-- one's recorded agreement from Stripe and, from 40 days before the regular rate applies, emails the subscription's billing contact
-- (the Stripe customer's email, as the Account Manager's emails do) once. It names the plan, today's rate, the regular rate and the
-- day it starts, and says add-ons keep their prices. It is a notice about the customer's own contract, so an address that
-- unsubscribed from the Hub's marketing and lifecycle emails still receives it (private.email_suppressions holds only those
-- unsubscribes), as an invitation does.
--
-- private.intel_intro_renewal_notices is the send ledger: one row per subscription (one introductory period per organization),
-- written before the email is handed to the provider, so a server that stops mid-send never sends twice. An outcome the provider
-- could not confirm ('unknown') is never sent again; a refused one ('failed') is tried again on a later round, at most 5 times to one
-- address, and then reported for review every round until the billing contact's address changes or the regular rate starts. The
-- address is kept only as its SHA-256 hash (private.email_hash); the body is never kept. Every outcome is audited
-- (billing.intel.intro_renewal_notice: the state, the regular rate's day and how many days before it the email went).
--
-- Nothing here is a setting: the Terms promise the notice whenever a customer is on the introductory rate.
-- 20261130120100_intel_intro_renewal_notices_contract.sql declares billing.intel-intro-renewal-notices.v1.
set local lock_timeout = '10s';

create table if not exists private.intel_intro_renewal_notices (
  stripe_subscription_id text primary key check (stripe_subscription_id ~ '^sub_[A-Za-z0-9]{1,250}$'),
  tenant_id uuid not null references hub.tenants(id) on delete restrict,
  intro_end timestamptz not null,
  email_hash text not null check (email_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed', 'unknown')),
  attempts integer not null default 1 check (attempts between 1 and 5),
  provider_message_id text check (char_length(provider_message_id) <= 200),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  check ((status = 'sending') = (finished_at is null))
);
alter table private.intel_intro_renewal_notices enable row level security;
revoke all on private.intel_intro_renewal_notices from public, anon, authenticated, service_role, hub_app_server;
comment on table private.intel_intro_renewal_notices is
  'The email telling an Intel customer its introductory rate ends, one per subscription, recorded before each send. The address is kept only as its SHA-256 hash; the body is never kept.';

-- The subscriptions a round looks at: live-mode Intel subscriptions, active or past due and not set to end, that still carry an
-- introductory coupon, began (trial end, else creation) no later than a year less p_window_days (and two days' slack) ago, and have no
-- notice sent, being sent or of unknown outcome. Stripe's own record then decides: this list is only the shortlist. The Stripe mode
-- rule is the Account Manager's: live-mode records only, and none while the verified mode is test. A page is read after the
-- (began, subscription) it is given, so a round reads every page and subscriptions held for review never hide the ones after them
-- (Codex review of #358).
create or replace function private.intel_intro_renewal_due(p_window_days integer, p_limit integer, p_after_began timestamptz, p_after_subscription text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_live boolean;
begin
  perform private.require_hub_app_server();
  if p_window_days is null or p_window_days < 30 or p_window_days > 60 then
    raise exception 'Choose a window of 30 to 60 days.' using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 200 then
    raise exception 'List between 1 and 200 subscriptions.' using errcode = '22023';
  end if;
  if (p_after_began is null) <> (p_after_subscription is null) then
    raise exception 'A page starts after a subscription and the day it began.' using errcode = '22023';
  end if;
  select livemode into v_live from private.billing_settings;
  return coalesce((
    select jsonb_agg(jsonb_build_object('subscription', d.stripe_subscription_id, 'tenant', d.tenant_id, 'began', d.began) order by d.began, d.stripe_subscription_id)
    from (
      select s.stripe_subscription_id, s.tenant_id, coalesce(s.trial_end, s.stripe_created) as began
      from private.billing_subscriptions s
      join hub.products p on p.id = s.product_id and p.slug = 'caremetric-intel'
      where s.livemode and coalesce(v_live, true)
        and s.status in ('active', 'past_due')
        and not s.cancel_at_period_end and s.canceled_at is null and s.ended_at is null
        and exists (select 1 from jsonb_array_elements(s.discounts) d where d ->> 'coupon' like 'cm\_intel\_intro\_%')
        and coalesce(s.trial_end, s.stripe_created) <= now() - interval '1 year' + make_interval(days => p_window_days + 2)
        and not exists (
          select 1 from private.intel_intro_renewal_notices n
          where n.stripe_subscription_id = s.stripe_subscription_id and n.status <> 'failed')
        and (p_after_began is null or (coalesce(s.trial_end, s.stripe_created), s.stripe_subscription_id) > (p_after_began, p_after_subscription))
      order by 3, 1
      limit p_limit
    ) d), '[]'::jsonb);
end; $$;

-- Record one send before it goes out, and say where it goes. 'ready' carries the address; 'recorded' means a send for this
-- subscription is already sent, under way or of unknown outcome (nothing is sent); 'gave_up' means 5 refused attempts to the same
-- address; 'no_address' means the billing contact has no usable email; 'not_found' means the mirror holds no live Intel subscription
-- by that id. A subscription that gave up stays on the shortlist and is reported for review every round (so its failure is never
-- cleared by an empty round; Codex review of #358) until its billing contact's address changes in Stripe, which starts its attempts
-- again, or its regular rate starts and the coupon comes off.
create or replace function private.intel_intro_renewal_begin(p_subscription text, p_intro_end timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_live boolean;
  v_sub private.billing_subscriptions%rowtype;
  v_email text;
  v_row private.intel_intro_renewal_notices%rowtype;
begin
  perform private.require_hub_app_server();
  if p_subscription is null or p_subscription !~ '^sub_[A-Za-z0-9]{1,250}$' then
    raise exception 'Choose a subscription.' using errcode = '22023';
  end if;
  if p_intro_end is null or p_intro_end <= now() or p_intro_end > now() + interval '61 days' then
    raise exception 'The regular rate must start within the next 61 days.' using errcode = '22023';
  end if;
  select livemode into v_live from private.billing_settings;
  select s.* into v_sub
  from private.billing_subscriptions s join hub.products p on p.id = s.product_id and p.slug = 'caremetric-intel'
  where s.stripe_subscription_id = p_subscription and s.livemode and coalesce(v_live, true)
    and s.status in ('active', 'past_due');
  if not found then
    return jsonb_build_object('state', 'not_found');
  end if;
  select btrim(c.email) into v_email from private.billing_customers c
  where c.stripe_customer_id = v_sub.stripe_customer_id and not c.deleted and c.livemode;
  if v_email is null or v_email !~ '^[^[:space:]@<>"]+@[^[:space:]@<>"]+\.[^[:space:]@<>"]+$' or char_length(v_email) > 320 then
    return jsonb_build_object('state', 'no_address');
  end if;
  -- One round at a time per subscription: two servers cannot both record the first send.
  perform pg_advisory_xact_lock(hashtextextended('private.intel_intro_renewal_notices:' || p_subscription, 0));
  select * into v_row from private.intel_intro_renewal_notices where stripe_subscription_id = p_subscription for update;
  if found then
    if v_row.status <> 'failed' then
      return jsonb_build_object('state', 'recorded', 'status', v_row.status);
    end if;
    if v_row.attempts >= 5 and v_row.email_hash = private.email_hash(v_email) then
      return jsonb_build_object('state', 'gave_up');
    end if;
    update private.intel_intro_renewal_notices
    set status = 'sending', attempts = case when email_hash = private.email_hash(v_email) then attempts + 1 else 1 end,
        intro_end = p_intro_end, email_hash = private.email_hash(v_email), provider_message_id = null, finished_at = null
    where stripe_subscription_id = p_subscription;
  else
    insert into private.intel_intro_renewal_notices (stripe_subscription_id, tenant_id, intro_end, email_hash)
    values (p_subscription, v_sub.tenant_id, p_intro_end, private.email_hash(v_email));
  end if;
  return jsonb_build_object('state', 'ready', 'to', v_email, 'tenant', v_sub.tenant_id);
end; $$;

-- What the provider answered for the send being made, audited with the regular rate's day and the days of notice given.
create or replace function private.intel_intro_renewal_finish(p_subscription text, p_delivery text, p_provider_message_id text, p_days_before integer)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_row private.intel_intro_renewal_notices%rowtype; v_product uuid;
begin
  perform private.require_hub_app_server();
  if p_delivery is null or p_delivery not in ('sent', 'failed', 'unknown') or char_length(p_provider_message_id) > 200
     or p_days_before is null or p_days_before < 0 or p_days_before > 61 then
    raise exception 'Invalid delivery outcome.' using errcode = '22023';
  end if;
  update private.intel_intro_renewal_notices
  set status = p_delivery, provider_message_id = p_provider_message_id, finished_at = now()
  where stripe_subscription_id = p_subscription and status = 'sending'
  returning * into v_row;
  if not found then
    return false;
  end if;
  select id into v_product from hub.products where slug = 'caremetric-intel';
  perform private.billing_audit(null, 'billing.intel.intro_renewal_notice', v_row.tenant_id, v_product,
    jsonb_build_object('subscription', v_row.stripe_subscription_id, 'state', p_delivery, 'attempt', v_row.attempts,
      'regular_rate_from', to_char(v_row.intro_end at time zone 'UTC', 'YYYY-MM-DD'), 'days_before', p_days_before));
  return true;
end; $$;

revoke all on function private.intel_intro_renewal_due(integer, integer, timestamptz, text), private.intel_intro_renewal_begin(text, timestamptz),
  private.intel_intro_renewal_finish(text, text, text, integer) from public, anon, authenticated, service_role;
grant execute on function private.intel_intro_renewal_due(integer, integer, timestamptz, text), private.intel_intro_renewal_begin(text, timestamptz),
  private.intel_intro_renewal_finish(text, text, text, integer) to hub_app_server;
