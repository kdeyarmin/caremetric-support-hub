-- Microsoft Advertising reporting, connected by signing in (owner, 2026-12-18: "Yes" to a Connect Microsoft Advertising button, so
-- the connection needs no refresh token copied into Railway). The application seals the developer token and the refresh token
-- before they reach PostgreSQL, with the same key as the social connections (HUB_SOCIAL_CREDENTIALS_KEY, never in this database).
-- The owner connects or disconnects with a current owner session; the reporting reader may only replace the refresh token
-- Microsoft rotates on each use, and only over the revision it read, so a reconnect in between always wins.
create table private.ad_connections (
  provider text primary key check (provider in ('microsoft')),
  ciphertext text check (ciphertext is null or (length(ciphertext) between 40 and 90000 and ciphertext ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$')),
  revision uuid not null default gen_random_uuid(),
  connected_at timestamptz,
  rotated_at timestamptz
);
alter table private.ad_connections enable row level security;
revoke all on private.ad_connections from public, anon, authenticated, service_role, hub_app_server;
insert into private.ad_connections(provider) values ('microsoft');

create function private.ad_connection_value(p_provider text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  return (select jsonb_build_object('ciphertext', ciphertext, 'revision', revision, 'connectedAt', connected_at, 'rotatedAt', rotated_at)
    from private.ad_connections where provider = p_provider);
end;
$$;

-- Connecting (a sealed value) or disconnecting (null). Needs a current owner session that may run commands.
create function private.save_ad_connection(p_provider text, p_ciphertext text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor jsonb;
begin
  perform private.require_hub_app_server();
  actor := hub.authorize_app_command();
  update private.ad_connections set ciphertext = p_ciphertext, revision = gen_random_uuid(),
    connected_at = case when p_ciphertext is null then null else now() end, rotated_at = null
    where provider = p_provider;
  if not found then raise exception 'Invalid ad connection.' using errcode = '22023'; end if;
  insert into private.audit_events(actor_id, action, entity_type, metadata)
    values ((actor ->> 'user_id')::uuid, 'hub.ad_connection', 'settings',
      jsonb_build_object('provider', p_provider, 'connected', p_ciphertext is not null));
end;
$$;

-- The reader's rotation: only a connected row, only over the revision it read.
create function private.rotate_ad_connection(p_provider text, p_revision uuid, p_ciphertext text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_hub_app_server();
  if p_ciphertext is null then raise exception 'Invalid ad connection.' using errcode = '22023'; end if;
  update private.ad_connections set ciphertext = p_ciphertext, revision = gen_random_uuid(), rotated_at = now()
    where provider = p_provider and revision = p_revision and ciphertext is not null;
  return found;
end;
$$;

revoke all on function private.ad_connection_value(text), private.save_ad_connection(text,text), private.rotate_ad_connection(text,uuid,text)
  from public, anon, authenticated, service_role, hub_app_server;
grant execute on function private.ad_connection_value(text), private.save_ad_connection(text,text), private.rotate_ad_connection(text,uuid,text)
  to hub_app_server;

-- The app registration's client id and the Microsoft Advertising customer id are not secrets: Settings → Paid ads.
insert into private.hub_settings (key, kind) values ('ads.microsoft_client_id', 'text') on conflict (key) do nothing;
insert into private.hub_settings (key, kind) values ('ads.microsoft_customer_id', 'text') on conflict (key) do nothing;
