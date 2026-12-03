-- Change only the destination of the six remaining December feature episodes.
-- Release items bind decisions to exact copy. Archive the former decision and present the amended copy for a new decision.
do $$
declare
  catalog private.intel_organic_release_catalog%rowtype;
  action private.agent_actions%rowtype;
  item private.intel_organic_release_items%rowtype;
  v_platform text;
  old_suffix text;
  new_suffix text;
  old_copy text;
  new_copy text;
  revised jsonb;
  revised_hash text;
begin
  perform pg_advisory_xact_lock(hashtextextended('intel-organic-release:2026-12',0));
  for catalog in select * from private.intel_organic_release_catalog
    where sequence between 3 and 8 and scheduled_for between '2026-12-07T15:00:00Z' and '2026-12-21T15:00:00Z'
    order by sequence for update
  loop
    foreach v_platform in array array['facebook','instagram','linkedin'] loop
      old_suffix := case when v_platform='instagram' then 'Start your free 30-day trial at the website shown in the video.' else 'Start your free 30-day trial: https://www.caremetricintel.com/' end;
      new_suffix := case when v_platform='instagram' then 'Get your free county report at caremetricintel.com/county-report.'
        else 'Get your free county report: https://www.caremetricintel.com/county-report?utm_source='||v_platform
          ||'&utm_medium=social&utm_campaign=social-intel&utm_content=feature-'||catalog.episode end;
      old_copy := catalog.messages->>v_platform;
      if right(old_copy,length(old_suffix)) is distinct from old_suffix then continue; end if;
      new_copy := left(old_copy,length(old_copy)-length(old_suffix))||new_suffix;
      for item in select r.* from private.intel_organic_release_items r where r.episode=catalog.episode and r.platform=v_platform
        for update of r
      loop
        select * into strict action from private.agent_actions where id=item.action_id for update;
        if action.status not in ('proposed','approved') or action.executions<>0 or action.executed_at is not null
          or action.not_before<=now() or action.result is not null then continue; end if;
        if action.kind <> 'social.post' or action.input->>'organicRelease' is distinct from 'intel-features-2026-12'
          or action.input->>'product' is distinct from 'caremetric-intel' or action.input->>'platform' is distinct from v_platform
          or action.input->>'destinationId' is distinct from item.destination_id
          or item.sha256 is distinct from catalog.sha256 or action.input->>'creativeSha256' is distinct from item.sha256
          or action.input->>'message' is distinct from old_copy
          or item.input_sha256 is distinct from encode(sha256(convert_to(action.input::text,'UTF8')),'hex') then
          raise exception 'December feature release has conflicting source evidence for % on %.', catalog.episode, v_platform;
        end if;
        revised := jsonb_set(action.input,'{message}',to_jsonb(new_copy));
        revised_hash := encode(sha256(convert_to(revised::text,'UTF8')),'hex');
        insert into private.audit_events(action,entity_type,entity_id,changed_columns,metadata)
        values('social.release.copy_revised','agent_action',action.id,array['input','preview','status'],
          jsonb_build_object('release','intel-features-2026-12','episode',item.episode,'platform',v_platform,
            'previousInputSha256',item.input_sha256,'previousMessage',old_copy,'previousStatus',action.status,
            'previousDecidedBy',action.decided_by,'previousDecidedAt',action.decided_at,'previousDecisionNote',action.decision_note,
            'revisedInputSha256',revised_hash,'reason','county_report_destination'));
        update private.agent_actions set status='proposed', input=revised, preview=replace(preview,old_copy,new_copy),
          decided_by=null, decided_at=null, decision_note=null, updated_at=clock_timestamp() where id=action.id;
        update private.intel_organic_release_items set input_sha256=revised_hash where action_id=action.id;
      end loop;
      update private.intel_organic_release_catalog c set messages=jsonb_set(c.messages,array[v_platform],to_jsonb(new_copy))
        where c.episode=catalog.episode;
    end loop;
  end loop;
end;
$$;

-- The same week already contains routine posts planned before the destination changed.
-- Change only software-approved Intel promotions under the still-active social handover.
do $$
declare
  a private.agent_actions%rowtype;
  platform_name text;
  content_tag text;
  target_url text;
  old_message text;
  new_message text;
  old_link text;
  revised jsonb;
  revised_preview text;
begin
  for a in select q.* from private.agent_actions q join private.agents agent on agent.key=q.agent_key
    where q.kind in ('social.post','social.founder_post') and q.status='auto_approved' and q.decided_by is null
      and q.input->>'product'='caremetric-intel' and not (q.input?'organicRelease') and coalesce(q.input->>'format','')<>'story'
      and q.executions=0 and q.executed_at is null and q.not_before>now()
      and q.not_before between '2026-12-04T00:00:00Z' and '2026-12-07T00:00:00Z'
      and agent.status='active' and agent.autonomy='act' and (agent.config->'auto_approve_kinds') ? q.kind
      and (q.kind<>'social.founder_post' or exists (select 1 from private.agent_autonomy_steps
        where category='founder_posts' and status='automatic'))
      and not exists (select 1 from private.audit_events e where e.action='social.post.county_report_destination' and e.entity_id=q.id)
    for update of q
  loop
    platform_name := case when a.kind='social.founder_post' then 'linkedin' else a.input->>'platform' end;
    if platform_name not in ('facebook','instagram','linkedin') then continue; end if;
    old_link := a.input->>'link';
    if old_link is not null and old_link !~ '^https://www[.]caremetricintel[.]com/([?#]|$)' then continue; end if;
    content_tag := a.input->>'utmContent';
    if content_tag is null or content_tag !~ '^[a-zA-Z0-9_-]{1,60}$' then continue; end if;
    old_message := a.input->>'message';
    if old_message is null or length(old_message)=0 then continue; end if;
    target_url := 'https://www.caremetricintel.com/county-report?utm_source='||platform_name
      ||'&utm_medium=social&utm_campaign=social-intel&utm_content='||content_tag;
    new_message := old_message;
    if old_link is not null and position(old_link in old_message)>0 then
      new_message := replace(replace(new_message,'See how CareMetric Intel works:','Get your free county report:'),old_link,target_url);
    elsif platform_name='instagram' then
      new_message := regexp_replace(new_message,E'\n\nTell us in the comments[.] We read every answer, and your answer might shape what we share next week[.]','');
      new_message := new_message||E'\n\nGet your free county report at caremetricintel.com/county-report.';
    elsif a.kind='social.founder_post' then
      new_message := new_message||E'\n\nGet your free county report:\n'||target_url;
    else
      new_message := new_message||E'\n\nGet your free county report.';
    end if;
    revised := jsonb_set(a.input,'{message}',to_jsonb(new_message));
    if platform_name<>'instagram' and a.kind='social.post' then
      revised := jsonb_set(revised,'{link}',to_jsonb(target_url));
      if platform_name='linkedin' then revised := jsonb_set(revised,'{linkLabel}','"Free county report from CareMetric Intel"'::jsonb); end if;
    end if;
    revised_preview := replace(a.preview,old_message,new_message);
    if old_link is not null then revised_preview:=replace(revised_preview,old_link,target_url); end if;
    insert into private.audit_events(action,entity_type,entity_id,changed_columns,metadata)
      values('social.post.county_report_destination','agent_action',a.id,array['input','preview'],
        jsonb_build_object('previousInputSha256',encode(sha256(convert_to(a.input::text,'UTF8')),'hex'),
          'revisedInputSha256',encode(sha256(convert_to(revised::text,'UTF8')),'hex'),'platform',platform_name,
          'previousMessage',old_message,'previousLink',old_link));
    update private.agent_actions set input=revised,preview=revised_preview,updated_at=clock_timestamp() where id=a.id;
  end loop;
end;
$$;
