import { describe, expect, it } from 'vitest';
import { intelFor, mailboxesState, mailboxState, stateBoard } from './readiness.mjs';

const now = Date.parse('2026-11-28T18:00:00Z');
const box = (fields = {}) => ({ email: 'kevin@getcaremetricintel.com', found: true, status: 1, warmup: true, warmupStartedAt: '2026-11-28T03:13:00Z', dailyLimit: 30, health: 100, ...fields });

describe('a sending mailbox', () => {
  it('is ready after its warm-up days with a health of 90 or more', () => {
    expect(mailboxState(box(), { now })).toMatchObject({ ready: false, reason: 'warming', days: 0, readyOn: '2026-12-12' });
    expect(mailboxState(box({ warmupStartedAt: '2026-11-01T00:00:00Z' }), { now })).toMatchObject({ ready: true, reason: null, days: 27 });
    expect(mailboxState(box({ warmupStartedAt: '2026-11-01T00:00:00Z', health: 82 }), { now })).toMatchObject({ ready: false, reason: 'low_health' });
    expect(mailboxState(box({ warmupStartedAt: '2026-11-20T00:00:00Z' }), { now, warmupDays: 7 })).toMatchObject({ ready: true });
  });

  it('says what is wrong with one Instantly does not have, has stopped, or does not warm', () => {
    expect(mailboxState({ email: 'x@y.com', found: false }, { now }).reason).toBe('not_in_instantly');
    expect(mailboxState(box({ status: -1 }), { now }).reason).toBe('not_active');
    expect(mailboxState(box({ warmup: false }), { now }).reason).toBe('warmup_off');
  });

  it('gives the day the last one is warm, only when warming is all that is left', () => {
    expect(mailboxesState([box(), box({ email: 'b@go.com', warmupStartedAt: '2026-11-25T00:00:00Z' })], { now })).toMatchObject({ ready: false, readyOn: '2026-12-12' });
    expect(mailboxesState([box(), box({ email: 'b@go.com', warmup: false })], { now }).readyOn).toBeNull();
    expect(mailboxesState([], { now }).ready).toBe(false);
  });
});

describe('the state checker', () => {
  const states = [{ code: 'PA', name: 'Pennsylvania' }, { code: 'OH', name: 'Ohio' }, { code: 'TX', name: 'Texas' }, { code: 'NY', name: 'New York' }];
  const services = { enabled: true, instantly: true, hunter: true, feed: true, senders: 8, webhook: true };
  const intel = { checkedAt: '2026-11-28T18:00:00Z', unreadable: false, states: {
    PA: { status: 'verified', gaps: [] }, OH: { status: 'verified', gaps: [] },
    TX: { status: 'blocked', gaps: ['Publish an actual statewide licensing roster.'] }, NY: { status: 'needs_review', gaps: ['Record passing application workflow checks on this data release.'] } } };
  const pa = { id: 'l-pa', state: 'PA', status: 'ready', stage: 'done', summary: { leads: 579 }, campaigns: { agency: { id: 'c1' } }, createdAt: '2026-11-28T06:00:00Z' };
  const at = (rows, code) => rows.find(row => row.code === code);

  it('marks a built state ready to launch only once the mailboxes are warm', () => {
    const warming = stateBoard({ states, launches: [pa], intel, services, mailboxes: { ready: false } });
    expect(at(warming, 'PA')).toMatchObject({ release: 'built', next: { step: 'launch', blocked: ['mailboxes'] }, launch: { leads: 579, campaigns: 1 } });
    expect(at(stateBoard({ states, launches: [pa], intel, services, mailboxes: { ready: true } }), 'PA')).toMatchObject({ release: 'ready', next: { blocked: [] } });
  });

  it('lets another verified state wait for the open one, and blocks the ones Intel has not verified', () => {
    const rows = stateBoard({ states, launches: [pa], intel, services, mailboxes: { ready: true } });
    expect(at(rows, 'OH')).toMatchObject({ release: 'waiting', next: { step: 'build', blocked: ['one_at_a_time'], waitingFor: 'PA' } });
    expect(at(rows, 'TX')).toMatchObject({ release: 'not_ready', intel: { status: 'blocked', gaps: ['Publish an actual statewide licensing roster.'] }, next: { blocked: ['intel'] } });
    expect(at(rows, 'NY')).toMatchObject({ release: 'not_ready', intel: { status: 'needs_review' } });
  });

  it('offers to build a verified state once nothing is open, and says what setup is missing', () => {
    const launched = { ...pa, status: 'launched' };
    expect(at(stateBoard({ states, launches: [launched], intel, services, mailboxes: { ready: true } }), 'OH')).toMatchObject({ release: 'can_build', next: { step: 'build', blocked: [] } });
    expect(at(stateBoard({ states, launches: [launched], intel, services, mailboxes: { ready: true } }), 'PA')).toMatchObject({ release: 'released', next: { step: 'watch' } });
    expect(at(stateBoard({ states, launches: [], intel, services: { ...services, enabled: false, hunter: false }, mailboxes: { ready: true } }), 'OH'))
      .toMatchObject({ release: 'not_ready', next: { blocked: ['switch_off', 'hunter'] } });
  });

  it('never stops the owner because Intel could not be asked, and says so', () => {
    const rows = stateBoard({ states, launches: [], intel: null, services, mailboxes: { ready: true } });
    expect(at(rows, 'TX')).toMatchObject({ release: 'can_build', intel: { status: 'unreachable' }, next: { warnings: ['intel_unchecked'] } });
    expect(intelFor('TX', { unreadable: true, states: {} }).status).toBe('unknown');
    expect(intelFor('TX', { unreadable: false, states: {} }).status).toBe('not_listed');
  });

  it('reads the newest launch of a state, not a cancelled older one', () => {
    const old = { ...pa, id: 'l-old', status: 'cancelled', createdAt: '2026-11-01T00:00:00Z' };
    expect(at(stateBoard({ states, launches: [old, pa], intel, services, mailboxes: { ready: true } }), 'PA').launch.id).toBe('l-pa');
  });
});
