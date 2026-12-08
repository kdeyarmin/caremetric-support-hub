-- Personal care homes in state launches, and no searches for small homes (owner, December 8, 2026: "Don't search any assisted
-- living/personal care under 40 beds", then "Also do personal care homes").
--
-- 1. Settings → Customer growth → "Fewest beds for a home to be looked up" (outreach.residential_min_beds; the server's default is 40). An
--    assisted living or personal care home with fewer licensed beds, or whose state publishes no bed count, is gathered but left out
--    (note too_few_beds or beds_unknown), so a state's Hunter searches go to homes large enough to have someone to find. Intel sends each
--    home's licensed beds in its company directory (`beds`); the launch keeps them in the target's size.
-- 2. Personal care homes get a campaign of their own ("Personal care homes" in Instantly, segment personal_care), so a state whose assisted
--    living campaign was built before (Pennsylvania, Florida, California) can be chosen again for its personal care homes alone. The
--    setting personal_care was already accepted (20261207020000_state_launch_assisted_living.sql); only the segment is new.
set local lock_timeout = '10s';

insert into private.hub_settings (key, kind) values ('outreach.residential_min_beds', 'number') on conflict (key) do nothing;

alter table private.state_launch_targets drop constraint if exists state_launch_targets_segment_check;
alter table private.state_launch_targets add constraint state_launch_targets_segment_check
  check (segment in ('agency', 'snf', 'local', 'chain', 'regional', 'residential', 'personal_care'));
