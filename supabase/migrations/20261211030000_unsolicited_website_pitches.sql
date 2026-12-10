-- Recognize a seller offering work on the recipient's website before the Concierge routes pricing or proposals to Sales.
set local lock_timeout = '10s';

create or replace function private.is_web_service_pitch(p_subject text, p_body text)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  body_text text := regexp_replace(lower(coalesce(p_body, '')), '[[:space:]]+', ' ', 'g');
  words text := lower(coalesce(p_subject, '')) || ' ' || body_text;
  offers_website_work boolean;
begin
  -- Cold mail can have a "Fw:" subject. An actual quotation or a buyer asking us for terms needs review.
  if char_length(p_body) >= 2500
    or p_body ~* '(^|\n)[[:blank:]]*(>|(-{2,}[[:blank:]]*)?(original|forwarded) message|begin forwarded message:|from:[[:blank:]]|on [^\n]{1,200} wrote:)'
    or body_text ~ '\m((could|can|would|will) you (please )?(send|give|share|provide)|please (send|give|share|provide)) (me |us )?[^.?!]{0,30}(pricing|prices?|quote|proposal)\M'
    or words ~ '\m(trial|demo|pricing|support|help|question) (of|for|with|about) (caremetric|carebase|intel)\M'
  then return false; end if;

  -- The sender offers to build or redesign the recipient's site, even if the subject is just "Hello".
  offers_website_work := body_text ~ any(array[
    '\m(do you (want|need)|would you like|are you (looking|planning))\M[^.?!]{0,45}\m(build|create|design|re-?design|develop)\M[^.?!]{0,35}\m(web ?site|site)\M',
    '\m(we|i) (can|will) (build|create|design|re-?design|develop) (you an? |your )(new |existing |current )?(web ?site|site)\M'
  ]);

  if not offers_website_work and not (words ~ any(array[
    '\m(front|first|top|1st) page (of|on|in) google\M',
    '\mgoogle[^.?!]{0,20}(rank|(front|first|top|1st) page)',
    '\mrank(s|ed|ing|ings)? (in|on) google\M',
    '\m(seo|search engine optimi[sz]ation|website (re-?design|traffic|ranking)|web ?(design|development) (services|company|agency|proposal))\M'
  ])) then return false; end if;

  -- A service topic alone is ambiguous. Look for the sender offering their work or terms in the body.
  return body_text ~ any(array[
    '\m(we|i) (can|will) (get|put|bring|rank|place) your (website|site|business)\M',
    '\mwe (provide|offer) (seo|search engine|web)[^.?!]{0,60}\m(for you|to you|your (business|site|website))\M',
    '\m(send you|send the|share (our|the)|explore our)[^.?!]{0,30}(proposal|pricing|price|quote|packages?|portfolio)\M',
    '\mprice offer\M'
  ]) or ((offers_website_work or body_text ~ '\mwe (provide|offer) (seo|search engine|web)') and body_text ~ any(array[
    '\mlet (me|us) know (what you (need|require)|if you([''’]re| are) interested)\M',
    '\m(we|i)([''’](ll|d)| (would|will)) be (happy|glad) to (offer|provide|quote|build|design)\M'
  ]));
end $$;
revoke all on function private.is_web_service_pitch(text,text) from public, anon, authenticated, service_role, hub_app_server;

-- Keep the existing transaction, sender/relationship checks, task lease, audit note and quiet close.
do $$
declare
  definition text := pg_get_functiondef('private.agent_communication_notice_disposition(uuid,uuid,uuid,integer)'::regprocedure);
  old_rule constant text := $before$elsif char_length(v_body)<2500
      and v_text ~* '((front|first|top|1st) page (of|on|in) google|google.{0,20}(rank|first page)|rank(s|ed|ing|ings)? (in|on) google|\m(seo|search engine optimi[sz]ation)\M|website (re-?design|traffic|ranking)|web ?(design|development) (services|company|agency))'
      and v_text ~* '((we|i) (can|will) (get|put|bring|rank|place) your (website|site|business)|we (provide|offer) (seo|search engine|web)|(send you|send the|share (our|the)|explore our)[^.?!]{0,30}(proposal|pricing|price|quote|packages?|portfolio)|price offer)'$before$;
  new_rule constant text := 'elsif private.is_web_service_pitch(v_subject,v_body)';
begin
  if position(new_rule in definition) > 0 then return; end if;
  if position(old_rule in definition) = 0 then
    raise exception 'Unexpected service pitch rule in agent_communication_notice_disposition' using errcode = '55000';
  end if;
  execute replace(definition, old_rule, new_rule);
end $$;
