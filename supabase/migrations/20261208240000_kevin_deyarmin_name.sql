-- Kevin Deyarmin is not addressed as Dr. The Advisors FAQ seeded on 2026-10-20
-- (20261020150000_advisors_application.sql) said "Dr. Deyarmin". Correct the
-- published answer in place. Fresh databases already insert the corrected words;
-- this update is for databases that applied the earlier migration.

update hub.content_revisions
set summary = replace(summary, 'Dr. Deyarmin', 'Kevin Deyarmin'),
    body_markdown = replace(body_markdown, 'Dr. Deyarmin', 'Kevin Deyarmin'),
    body_text = replace(body_text, 'Dr. Deyarmin', 'Kevin Deyarmin'),
    source_hash = encode(sha256(convert_to(title || E'\n' || replace(body_text, 'Dr. Deyarmin', 'Kevin Deyarmin'), 'UTF8')), 'hex')
where item_id = md5('advisors-faq-item:how-does-the-software-portfolio-relate-to-the')::uuid
  and body_text like '%Dr. Deyarmin%';
