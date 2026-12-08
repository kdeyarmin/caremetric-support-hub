-- Website pass also takes a facility whose site named nobody who decides (owner, 2026-12-08: rerun every launched state).
-- Those rows keep no saved domain, so they go back as a website pass: the web search first, Hunter only after a page confirms
-- the domain. People already in a campaign, and the holds (a low Hunter yield, a government or hospital home, a national chain,
-- the same operator, a home under the bed minimum), stay as they are.
set local lock_timeout = '10s';

create or replace function private.state_launch_website_queue(p_id uuid, p_again boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l private.state_launches%rowtype; v_open text; v_n integer; v_pending integer;
begin
  if p_id is null then
    if exists (select 1 from private.state_launches where status in ('queued', 'building', 'ready', 'launching')) then return null; end if;
    select * into l from private.state_launches s
     where s.status = 'launched' and coalesce(s.progress ->> 'websitePass', '') <> 'done'
       and exists (select 1 from private.state_launch_targets t where t.launch_id = s.id and (
         t.status = 'pending'
         or (t.status = 'not_found' and t.note in ('no_domain', 'no_person', 'domain_mismatch', 'domain_elsewhere', 'site_unconfirmed', 'site_unreadable'))
         or (t.status = 'held' and t.note in ('same_chain', 'same_group'))))
     order by s.created_at limit 1 for update;
    if not found then return null; end if;
  else
    select * into l from private.state_launches where id = p_id for update;
    if not found or l.status not in ('ready', 'launched') then return null; end if;
    select x.state into v_open from private.state_launches x where x.id <> l.id and x.status in ('queued', 'building', 'ready', 'launching') limit 1;
    if v_open is not null then return null; end if;
  end if;
  update private.state_launch_targets t set status = 'pending',
    segment = case when t.status = 'held' and t.note in ('same_chain', 'same_group') then 'snf' else t.segment end,
    note = case when t.note = 'site_found' then 'site_found' else 'website_pass' end, updated_at = now()
  where t.launch_id = l.id and (
    (t.status = 'not_found' and t.note in ('no_domain', 'no_person', 'domain_mismatch', 'domain_elsewhere', 'site_unconfirmed', 'site_unreadable'))
    or (t.status = 'held' and t.note in ('same_chain', 'same_group'))
    or (t.status = 'pending' and t.note is distinct from 'website_pass' and t.note is distinct from 'site_found')
    or (p_again and t.status = 'not_found' and t.note = 'site_found'));
  get diagnostics v_n = row_count;
  select count(*)::integer into v_pending from private.state_launch_targets t where t.launch_id = l.id and t.status = 'pending';
  if v_pending = 0 then return null; end if;
  update private.state_launches set status = 'building', stage = 'contacts',
    progress = progress || jsonb_build_object('websitePass', 'done', 'passSearches', 0), updated_at = now()
  where id = l.id;
  return jsonb_build_object('id', l.id, 'state', l.state, 'facilities', v_pending, 'reopened', v_n);
end; $$;
