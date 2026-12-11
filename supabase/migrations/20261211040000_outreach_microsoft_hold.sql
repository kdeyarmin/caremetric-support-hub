-- Hold Instantly recipients on Microsoft (owner, 2026-12-11: "yes"). Each run of the state launch task moves the leads Instantly
-- marks as on Microsoft out of the Hub's campaigns into one Instantly lead list (server/outreach/microsoft-hold.mjs). Two settings:
-- the switch (on unless the owner turns it off) and the list's id. Nothing else changes here.
set local lock_timeout = '10s';

insert into private.hub_settings (key, kind) values ('outreach.hold_microsoft', 'flag') on conflict (key) do nothing;
insert into private.hub_settings (key, kind) values ('outreach.microsoft_hold_list', 'text') on conflict (key) do nothing;
