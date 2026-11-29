import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { appServer } from './http.mjs';
import { applicationList, bulkEmail, bulkEmailHtml, composeBulkEmail, sendgridBulkMail } from './bulk-email.mjs';
import { LAYOUT_MARKER, PRODUCT_WORDMARK } from './email-layout.mjs';

const origin = 'https://support-hub-web-production.up.railway.app';
const token = 'a'.repeat(64);
const service = {
  list: vi.fn(async () => ({ campaigns: [] })),
  send: vi.fn(async (session, input) => ({ id: input.id, status: 'sending' })),
  tick: vi.fn(), unsubscribePage: vi.fn(async (value, confirm) => `<p>${confirm ? 'done' : 'confirm'} ${value.length}</p>`),
};
let server, base;
beforeAll(async () => {
  server = appServer({ bulkEmail: service, origins: [origin], gateway: {}, delegations: {}, auth: {} });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise(resolve => server.close(resolve)));
const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...headers }, body: JSON.stringify(body) });

describe('bulk email routes', () => {
  it('serves allowlisted administrator actions to same-origin POSTs only', async () => {
    const sent = await post('/api/admin/bulk-email/send', { id: 'x', version: 2, recipients: 3 });
    expect(sent.status).toBe(200);
    // The session cookie (absent here) is passed through; the database decides who may send.
    expect(service.send).toHaveBeenCalledWith(null, { id: 'x', version: 2, recipients: 3 });
    expect((await post('/api/admin/bulk-email/send', {}, { Origin: 'https://evil.example' })).status).toBe(403);
    for (const action of ['tick', 'unsubscribePage', 'constructor', 'delete']) expect((await post('/api/admin/bulk-email/' + action, {})).status, action).toBe(404);
    expect((await post('/api/admin/bulk-email/list?x=1', {})).status).toBe(400);
    expect((await fetch(base + '/api/admin/bulk-email/list')).status).toBe(404);
  });
  it('lets an unsubscribe link work from any mail client with only its token', async () => {
    const view = await fetch(`${base}/api/email/unsubscribe/${token}`);
    expect(view.status).toBe(200);
    expect(view.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(view.headers.get('cache-control')).toBe('no-store');
    expect(await view.text()).toBe('<p>confirm 64</p>');
    // RFC 8058 one-click: a cross-site form POST with no session.
    const oneClick = await fetch(`${base}/api/email/unsubscribe/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://mail.example' }, body: 'List-Unsubscribe=One-Click' });
    expect(await oneClick.text()).toBe('<p>done 64</p>');
    expect(service.unsubscribePage).toHaveBeenLastCalledWith(token, true);
    expect((await fetch(`${base}/api/email/unsubscribe/${token}`, { method: 'POST', body: 'x'.repeat(5000) })).status).toBe(413);
    expect((await fetch(`${base}/api/email/unsubscribe/${token}`, { method: 'DELETE' })).status).toBe(405);
    for (const bad of ['A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65)]) expect((await fetch(`${base}/api/email/unsubscribe/${bad}`)).status).toBe(404);
  });
});

describe('bulk email messages', () => {
  it('ends every message with why it was sent, the unsubscribe link and the mailing address', () => {
    const text = composeBulkEmail({ body: 'Hello\r\nAll users  \n\n', applications: 'CareMetric CareBase, CareMetric Go', unsubscribeUrl: 'https://hub.example/api/email/unsubscribe/' + token, postalAddress: '1 Main St, Altoona, PA' });
    expect(text).toBe(`Hello\nAll users\n\n--\nYou are receiving this email because you have an account in CareMetric CareBase or CareMetric Go.\nUnsubscribe from CareMetric announcements: https://hub.example/api/email/unsubscribe/${token}\n1 Main St, Altoona, PA\n`);
    expect(composeBulkEmail({ body: 'Hi', applications: 'PennSync', unsubscribeUrl: null, postalAddress: '' })).toContain('Unsubscribe link: included in each real message.');
  });
  it('lists the applications the way a reader would', () => {
    expect(applicationList('CareMetric PennSync')).toBe('CareMetric PennSync');
    expect(applicationList('CareMetric Go, CareMetric PennSync')).toBe('CareMetric Go or CareMetric PennSync');
    expect(applicationList('CareMetric CareBase, CareMetric Go, CareMetric PennSync')).toBe('CareMetric CareBase, CareMetric Go or CareMetric PennSync');
    for (const none of ['', null, undefined]) expect(applicationList(none)).toBe('');
    expect(composeBulkEmail({ body: 'Hi', applications: '', unsubscribeUrl: null, postalAddress: '' }))
      .toContain('You are receiving this email because you have a CareMetric account.');
  });
  it('carries the same message as HTML in the shared layout: the words as written, then the same footer with a real unsubscribe link', () => {
    const unsubscribeUrl = 'https://hub.example/api/email/unsubscribe/' + token;
    const html = bulkEmailHtml({ subject: 'Update', body: 'Hello all,\r\n\r\nWe will be down\n  Saturday 9 PM.\n\n', applications: 'PennSync', unsubscribeUrl, postalAddress: '1 Main St, Altoona, PA' });
    expect(html).toContain(`${LAYOUT_MARKER}="personal"`);
    expect(html).not.toContain(PRODUCT_WORDMARK);
    expect(html).toContain('<title>Update</title>');
    expect(html).toContain('>Hello all,</p>');
    expect(html).toContain('>We will be down<br>&nbsp;&nbsp;Saturday 9 PM.</p>');
    expect(html).toContain('You are receiving this email because you have an account in PennSync.');
    expect(html).toContain(`<a href="${unsubscribeUrl}" target="_blank"`);
    expect(html).toContain('>Unsubscribe from CareMetric announcements</a>');
    expect(html).toContain('1 Main St, Altoona, PA');
    // The administrator's words are text, never markup or links.
    const hostile = bulkEmailHtml({ subject: '<b>S</b>', body: '<script>alert(1)</script> https://evil.example', applications: '<i>A</i>', unsubscribeUrl, postalAddress: '' });
    expect(hostile).not.toMatch(/<script|<b>|<i>/);
    expect(hostile.match(/<a\s/g)).toHaveLength(1);
    // A test copy has no link; an origin the layout can't link still shows the address as text.
    const testCopy = bulkEmailHtml({ subject: 'S', body: 'Hi', applications: 'PennSync', unsubscribeUrl: null, postalAddress: '' });
    expect(testCopy).toContain('Unsubscribe link: included in each real message.');
    expect(testCopy).not.toMatch(/<a\s/);
    expect(bulkEmailHtml({ subject: 'S', body: 'Hi', applications: 'PennSync', unsubscribeUrl: 'http://localhost:3000/api/email/unsubscribe/' + token, postalAddress: '' }))
      .toContain(`Unsubscribe from CareMetric announcements: http://localhost:3000/api/email/unsubscribe/${token}`);
  });
  it('sends one recipient per request with one-click unsubscribe headers and no tracking', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 202, headers: { 'x-message-id': 'abc.123' } }));
    const mail = sendgridBulkMail({ apiKey: 'SG.key', from: 'news@caremetric.ai', replyTo: 'support@caremetric.ai', fetchImpl });
    expect(mail.configured).toBe(true);
    expect(await mail.send({ to: 'a@agency.test', subject: 'Update', text: 'Body', unsubscribeUrl: 'https://hub.example/u' })).toEqual({ delivery: 'sent', id: 'abc.123' });
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body.personalizations).toEqual([{ to: [{ email: 'a@agency.test' }], headers: { 'List-Unsubscribe': '<https://hub.example/u>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }]);
    expect(body.from).toEqual({ email: 'news@caremetric.ai', name: 'CareMetric' });
    expect(body.reply_to).toEqual({ email: 'support@caremetric.ai' });
    expect(body.tracking_settings).toEqual({ click_tracking: { enable: false }, open_tracking: { enable: false }, subscription_tracking: { enable: false } });
    expect(body.content).toEqual([{ type: 'text/plain', value: 'Body' }]);
    await mail.send({ to: 'a@agency.test', subject: 'Update', text: 'Body', html: '<p>Body</p>', unsubscribeUrl: 'https://hub.example/u' });
    expect(JSON.parse(fetchImpl.mock.calls.at(-1)[1].body).content).toEqual([{ type: 'text/plain', value: 'Body' }, { type: 'text/html', value: '<p>Body</p>' }]);
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 400 }));
    expect((await mail.send({ to: 'b@agency.test', subject: 'S', text: 'T', unsubscribeUrl: null })).delivery).toBe('failed');
    expect(JSON.parse(fetchImpl.mock.calls.at(-1)[1].body).personalizations[0].headers).toBeUndefined();
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect((await mail.send({ to: 'c@agency.test', subject: 'S', text: 'T', unsubscribeUrl: null })).delivery).toBe('unknown');
    fetchImpl.mockRejectedValueOnce(new Error('network'));
    expect((await mail.send({ to: 'd@agency.test', subject: 'S', text: 'T', unsubscribeUrl: null })).delivery).toBe('unknown');
    expect(sendgridBulkMail({ apiKey: 'not-a-key' }).configured).toBe(false);
    expect(sendgridBulkMail({ apiKey: 'SG.key', from: 'not an address' }).configured).toBe(false);
  });
  it('uses one message\'s own display name unless a name is saved in Settings or the name is not one a mail service accepts', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 202 }));
    const name = async (options, fromName) => {
      await sendgridBulkMail({ apiKey: 'SG.key', from: 'hello@go.caremetric.ai', replyTo: 'support@caremetric.ai', fetchImpl, ...options })
        .send({ to: 'a@agency.test', subject: 'S', text: 'T', unsubscribeUrl: 'https://hub.example/u', ...(fromName === undefined ? {} : { fromName }) });
      return JSON.parse(fetchImpl.mock.calls.at(-1)[1].body).from;
    };
    // A founder-signed growth email (growth/worker.mjs) names its sender; nothing else does.
    expect(await name({}, 'Dr. Kevin Deyarmin, CareMetric')).toEqual({ email: 'hello@go.caremetric.ai', name: 'Dr. Kevin Deyarmin, CareMetric' });
    expect(await name({}, '  Dr. Kevin Deyarmin, CareMetric  ')).toEqual({ email: 'hello@go.caremetric.ai', name: 'Dr. Kevin Deyarmin, CareMetric' });
    expect((await name({})).name).toBe('CareMetric');
    expect((await name({ fromName: () => 'CareMetric Intel' })).name).toBe('CareMetric Intel');
    // Locked: the owner saved a display name (Settings → Email), read on each send, so it wins.
    let locked = true;
    expect((await name({ fromName: () => 'CareMetric Sales', fromNameLocked: () => locked }, 'Dr. Kevin Deyarmin, CareMetric')).name).toBe('CareMetric Sales');
    expect((await name({ fromName: 'CareMetric Sales', fromNameLocked: true }, 'Dr. Kevin Deyarmin, CareMetric')).name).toBe('CareMetric Sales');
    locked = false;
    expect((await name({ fromName: () => 'CareMetric', fromNameLocked: () => locked }, 'Dr. Kevin Deyarmin, CareMetric')).name).toBe('Dr. Kevin Deyarmin, CareMetric');
    // Not a usable display name: quotes, angle brackets, a line break, too long, blank or not text.
    for (const bad of ['Kevin "K" Deyarmin', 'Kevin <founder@caremetric.ai>', 'Kevin\r\nBcc: x@example.org', 'x'.repeat(65), '   ', '', null, 7])
      expect((await name({}, bad)).name, String(bad)).toBe('CareMetric');
  });
  it('files bulk email under its own SendGrid category, and the Account Manager\'s customer emails under theirs', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 202 }));
    await sendgridBulkMail({ apiKey: 'SG.key', fetchImpl }).send({ to: 'a@agency.test', subject: 'S', text: 'T', unsubscribeUrl: 'https://hub.example/u' });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).categories).toEqual(['hub-bulk-email']);
    const customer = sendgridBulkMail({ apiKey: 'SG.key', from: 'support@caremetric.ai', replyTo: 'support@caremetric.ai', category: 'hub-lifecycle-email', fetchImpl });
    expect(customer.configured).toBe(true);
    await customer.send({ to: 'a@agency.test', subject: 'S', text: 'T', unsubscribeUrl: 'https://hub.example/u' });
    const body = JSON.parse(fetchImpl.mock.calls[1][1].body);
    expect([body.categories, body.from.email, body.reply_to.email]).toEqual([['hub-lifecycle-email'], 'support@caremetric.ai', 'support@caremetric.ai']);
    expect(body.personalizations[0].headers).toEqual({ 'List-Unsubscribe': '<https://hub.example/u>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
    for (const category of ['', 'Hub Email', 'x'.repeat(41), 'a/b']) expect(sendgridBulkMail({ apiKey: 'SG.key', category }).configured, category).toBe(false);
  });
});

describe('the unsubscribe page', () => {
  const pageFor = answer => {
    const calls = [];
    const pool = { connect: async () => ({ query: async (sql, args) => { if (/email_unsubscribe/.test(sql)) { calls.push(args); return { rows: [{ result: answer }] }; } return { rows: [] }; }, release() {} }) };
    return { calls, page: bulkEmail({ pool, publicOrigin: origin, mail: null }).unsubscribePage };
  };
  it('asks before it unsubscribes, names the kind of email the link came from, and says one list stops both', async () => {
    const announcement = pageFor({ valid: true, purpose: 'announcements', unsubscribed: false });
    const shown = await announcement.page(token, false);
    expect(shown).toContain('Unsubscribe from CareMetric announcements');
    expect(shown).toContain('stop receiving announcements and check-in emails from CareMetric');
    expect(shown).toContain('<button type="submit">Unsubscribe</button>');
    // The token never reaches the database, only its hash.
    expect(announcement.calls).toEqual([[createHash('sha256').update(token).digest('hex'), false]]);
    const checkIn = await pageFor({ valid: true, purpose: 'lifecycle', unsubscribed: false }).page(token, false);
    expect(checkIn).toContain('Unsubscribe from CareMetric check-in emails');
    const done = await pageFor({ valid: true, purpose: 'lifecycle', unsubscribed: true }).page(token, true);
    expect(done).toContain('You are unsubscribed');
    expect(done).toContain('You will no longer receive announcements or check-in emails from CareMetric.');
    expect(done).toContain('receipts and billing notices, are not affected');
    expect(done).not.toContain('<button');
    expect(await pageFor({ valid: false }).page(token, true)).toContain('Link not recognized');
  });
});

describe('the mailing address every bulk email carries', () => {
  const harness = postalAddress => {
    const calls = [];
    const batches = [[{ id: '11111111-1111-4111-8111-111111111111', token, to: 'a@agency.test', subject: 'S', body: 'B', applications: 'CareBase' }]];
    const query = async sql => {
      calls.push(sql);
      if (/sms_sessions/.test(sql)) return { rows: [{ id: 's', user_id: 'u', auth_method: 'sms' }] };
      if (/claim_email_batch/.test(sql)) return { rows: [{ result: batches.shift() ?? [] }] };
      return { rows: [{ result: { ok: true } }] };
    };
    const mail = { configured: true, send: vi.fn(async () => ({ delivery: 'sent', id: 'sg-1' })) };
    const service = bulkEmail({ pool: { connect: async () => ({ query, release() {} }) }, publicOrigin: origin, mail, postalAddress });
    return { calls, mail, service, ran: pattern => calls.some(sql => pattern.test(sql)) };
  };
  const campaign = { id: '22222222-2222-4222-8222-222222222222', version: 1, recipients: 3 };

  it('is required before a campaign is queued, naming the setting to fill in', async () => {
    const blank = harness(() => '  ');
    await expect(blank.service.send('session', campaign)).rejects.toMatchObject({ status: 503, message: expect.stringContaining('Settings → Email → Mailing address in email footers') });
    expect(blank.ran(/queue_email_campaign/)).toBe(false);
    const set = harness(() => '1 Main St, Altoona, PA 16601');
    await set.service.send('session', campaign);
    expect(set.ran(/queue_email_campaign/)).toBe(true);
  });

  it('holds delivery while it is blank, and still runs the housekeeping', async () => {
    const blank = harness('');
    await blank.service.tick();
    expect(blank.ran(/email_housekeeping/)).toBe(true);
    expect(blank.ran(/claim_email_batch/)).toBe(false);
    expect(blank.mail.send).not.toHaveBeenCalled();
    const set = harness('1 Main St, Altoona, PA 16601');
    await set.service.tick();
    expect(set.mail.send).toHaveBeenCalledOnce();
    expect(set.mail.send.mock.calls[0][0].text).toContain('1 Main St, Altoona, PA 16601');
  });
});

// A revoked key or an unverified sender made the email service refuse every message, each refusal was recorded as final and the
// loop kept claiming, so a whole campaign was marked failed in minutes with nobody told (Phase 1 review, batch 3, November 29, 2026).
describe('a delivery the email service refuses outright', () => {
  const recipients = count => Array.from({ length: count }, (_, i) => ({ id: `33333333-3333-4333-8333-${String(i).padStart(12, '0')}`, token, to: `p${i}@agency.test`, subject: 'S', body: 'B', applications: 'CareBase' }));
  const harness = ({ features = new Set(['support.bulk-email-release.v1']), refuse = () => true } = {}) => {
    const claims = [];
    const released = [];
    let clock = Date.parse('2026-11-29T12:00:00Z');
    let waiting = recipients(200);
    const query = async (sql, values = []) => {
      if (/claim_email_batch/.test(sql)) {
        claims.push(values[0]);
        const batch = waiting.slice(0, values[0]);
        waiting = waiting.slice(values[0]);
        return { rows: [{ result: batch }] };
      }
      if (/release_email_recipients/.test(sql)) {
        released.push(...values[0]);
        const back = recipients(200).filter(item => values[0].includes(item.id));
        waiting = [...back, ...waiting];
        return { rows: [{ result: values[0].length }] };
      }
      return { rows: [{ result: { ok: true } }] };
    };
    const mail = { configured: true, send: vi.fn(async ({ to }) => (refuse(to) ? { delivery: 'failed', id: null } : { delivery: 'sent', id: 'sg' })) };
    const service = bulkEmail({ pool: { connect: async () => ({ query, release() {} }) }, publicOrigin: origin, mail, postalAddress: '1 Main St, Altoona, PA 16601', features, now: () => clock });
    return { service, mail, claims, released, advance: ms => { clock += ms; } };
  };

  it('stops after ten refusals in a row, puts back what it had not tried, and says so on every tick of the pause', async () => {
    const h = harness();
    const first = await h.service.tick();
    expect(h.claims).toEqual([25]);
    expect(first.stopped).toBe(true);
    expect(first.failed).toBeGreaterThanOrEqual(10);
    expect(first.failed).toBeLessThan(25);
    expect(first.failed + first.released).toBe(25);
    expect(h.released).toHaveLength(first.released);
    // During the pause nothing is claimed, and the guard keeps hearing that delivery is held.
    const held = await h.service.tick();
    expect(h.claims).toEqual([25]);
    expect(held).toMatchObject({ stopped: true, failed: 0, sent: 0 });
  });

  it('tries one message after the pause, and goes back to full batches once one is sent', async () => {
    let refusing = true;
    const h = harness({ refuse: () => refusing });
    await h.service.tick();
    h.advance(5 * 60_000);
    const probe = await h.service.tick();
    // One message, refused: the next pause is longer.
    expect(h.claims).toEqual([25, 1]);
    expect(probe).toMatchObject({ stopped: true, failed: 1, sent: 0 });
    h.advance(5 * 60_000);
    expect((await h.service.tick()).failed).toBe(0);
    expect(h.claims).toEqual([25, 1]);
    h.advance(5 * 60_000);
    refusing = false;
    const resumed = await h.service.tick();
    expect(resumed.stopped).toBe(false);
    expect(h.claims.slice(0, 4)).toEqual([25, 1, 1, 25]);
    expect(resumed.sent).toBeGreaterThan(1);
  });

  it('keeps going through scattered refusals of single addresses', async () => {
    const h = harness({ refuse: to => /^p\d*[05]@/.test(to) });
    const result = await h.service.tick();
    expect(result.stopped).toBe(false);
    expect(h.released).toEqual([]);
    expect(result.sent).toBeGreaterThan(result.failed);
  });

  it('without the release in the database, still tries what it claimed and stops claiming more', async () => {
    const h = harness({ features: new Set() });
    const result = await h.service.tick();
    expect(h.claims).toEqual([25]);
    expect(result).toMatchObject({ stopped: true, failed: 25, released: 0 });
    expect(h.released).toEqual([]);
  });
});
