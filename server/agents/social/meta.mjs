/**
 * The Social Media Manager's only path to Meta: the Graph API for CareMetric's Facebook Page, its Instagram professional account and
 * its ad account. Server-only. The token (a system user token from the owner's Meta Business account, HUB_META_ACCESS_TOKEN) is sent
 * only to graph.facebook.com or graph-video.facebook.com and never logged, stored or put in an error. Every read is bounded (15 seconds, 1 MB) and every call is
 * one HTTPS request to a fixed host; nothing a comment, a message or a model says can choose a host or a path.
 *
 * Comments and messages are read when they are handled and returned to the caller only: this module keeps nothing.
 *
 * Errors carry a code the Team screen can show: meta_token_invalid (expired or revoked token), meta_permission (a permission the
 * token lacks), meta_rate_limited and meta_unavailable (transient: the scheduler retries), meta_invalid_request and meta_error.
 */
import { setTimeout as delay } from 'node:timers/promises';

const host = 'https://graph.facebook.com';
const readLimit = 1_000_000;
const idPattern = /^[0-9]{1,40}(?:_[0-9]{1,40})?$/;

const failure = (code, transient = false) => Object.assign(new Error('Meta refused the request.'), { code, transient });
// Only bounded numeric provider diagnostics and known stages, never Meta's raw message, request URL or credential.
const metaStages = new Set(['image_create', 'image_status', 'image_publish']);
export function metaFailureDetails(error) {
  const details = {};
  for (const key of ['metaCode', 'metaSubcode', 'metaHttpStatus']) {
    if (Number.isSafeInteger(error?.[key]) && Math.abs(error[key]) <= 100_000_000) details[key] = error[key];
  }
  if (metaStages.has(error?.metaStage)) details.metaStage = error.metaStage;
  if (typeof error?.metaContainerId === 'string' && /^[0-9]{1,40}$/.test(error.metaContainerId)) details.metaContainerId = error.metaContainerId;
  return details;
}
function providerFailure(status, error) {
  const result = codeFor(status, error);
  return Object.assign(result, metaFailureDetails({ metaCode: error?.code, metaSubcode: error?.error_subcode, metaHttpStatus: status }));
}
async function imageStage(stage, containerId, work) {
  try { return await work(); }
  catch (error) {
    // Approval/asset checks are performed outside this wrapper; keep non-Meta failures unchanged.
    if (error && typeof error === 'object' && typeof error.code === 'string' && error.code.startsWith('meta_')) {
      Object.assign(error, metaFailureDetails({ metaStage: stage, metaContainerId: containerId }));
    }
    throw error;
  }
}
/** Whether a platform's video is published by its upload (a Facebook Page video), so a later processing timeout is not a failure. */
export const videoPublishedOnUpload = platform => platform === 'facebook';
function codeFor(status, error) {
  const code = Number(error?.code);
  if (code === 190 || code === 102) return failure('meta_token_invalid');
  if ([4, 17, 32, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80008, 80009, 80014].includes(code)) return failure('meta_rate_limited', true);
  if (code === 10 || (code >= 200 && code <= 299)) return failure('meta_permission');
  if (code === 1 || code === 2 || status >= 500) return failure('meta_unavailable', true);
  if (code === 100 || status === 400) return failure('meta_invalid_request');
  return failure('meta_error');
}
export const metaId = value => (typeof value === 'string' && idPattern.test(value) ? value : null);
// A 2xx response alone does not confirm a publish or update. Keep uncertain writes out of the
// completed-action ledger, and never continue a multi-step publish without the first object's id.
const confirmedId = value => {
  if (!metaId(value)) throw failure('meta_unconfirmed');
  return value;
};
const confirmedUpdate = data => {
  if (data?.success !== true) throw failure('meta_unconfirmed');
  return data;
};
/**
 * The image address Instagram is given (review 2026-11-19). Instagram publishes JPEG only, and a Creative Director image is a PNG: its
 * address on the Hub (/api/creative/a/<token>.png) becomes the same image's JPEG copy (.jpg). Any other address is sent as it is.
 */
export const instagramImageUrl = url => (typeof url === 'string' && /^https:\/\/[^/?#@]+\/api\/creative\/a\/[0-9a-f]{64}\.png$/.test(url) ? `${url.slice(0, -4)}.jpg` : url);
/**
 * What kind of ad a creative makes, for the daily review's receipt (review 2026-11-19: the review could not read the link of the ads in 18
 * active ad sets, and nothing said what they were). Read from the creative's own fields: a lead form, a video or carousel ad, a link ad,
 * a photo or text post written into the ad, or an existing Page post the ad promotes (a boosted post). Anything else (a dynamic or
 * catalog creative, an Instagram post) is `other`. Only a `link` ad has a link the review reads.
 */
export function creativeShape(creative) {
  const spec = creative?.object_story_spec;
  if (spec && typeof spec === 'object') {
    const link = spec.link_data && typeof spec.link_data === 'object' ? spec.link_data : null;
    const video = spec.video_data && typeof spec.video_data === 'object' ? spec.video_data : null;
    if (link?.call_to_action?.value?.lead_gen_form_id || video?.call_to_action?.value?.lead_gen_form_id) return 'lead_form';
    if (video) return 'video';
    if (Array.isArray(link?.child_attachments) && link.child_attachments.length) return 'carousel';
    if (typeof link?.link === 'string') return 'link';
    if (spec.photo_data) return 'photo';
    if (spec.text_data) return 'text';
  }
  if (typeof creative?.object_story_id === 'string' && creative.object_story_id) return 'existing_post';
  return 'other';
}

export function metaCampaignCategory(name) {
  if (/marketplace/i.test(name)) return 'Marketplace';
  return /caremetric|carebase/i.test(name) ? 'CareMetric' : 'Unclassified';
}

export function metaClient({ token = '', pageId = '', instagramId = '', adAccountId = '', reportingPageToken = '', version = 'v23.0', fetchImpl = fetch, timeoutMs = 15_000, waitForImage = (ms, signal) => delay(ms, undefined, { signal }) } = {}) {
  const page = metaId(pageId);
  const instagram = metaId(instagramId);
  const account = metaId(String(adAccountId ?? '').replace(/^act_/, ''));
  const graph = /^v\d{1,2}\.\d$/.test(version) ? version : 'v23.0';
  const hasToken = typeof token === 'string' && token.length >= 20;
  const configured = { pages: hasToken && Boolean(page), instagram: hasToken && Boolean(page) && Boolean(instagram), ads: hasToken && Boolean(account) };
  let pageToken = null;

  async function request(method, path, params = {}, { as = 'system', signal, videoUpload = false } = {}) {
    const reportingOnly = method === 'GET' && as === 'reporting' && typeof reportingPageToken === 'string' && reportingPageToken.length >= 20;
    if (!hasToken && !reportingOnly) throw failure('meta_not_configured');
    if (!/^[A-Za-z0-9_/]+$/.test(path)) throw failure('meta_invalid_request');
    const credential = reportingOnly ? reportingPageToken : as === 'page' ? await tokenForPage(signal) : token;
    const values = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null) values.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
    values.set('access_token', credential);
    const destination = videoUpload ? 'https://graph-video.facebook.com' : host;
    const url = method === 'GET' ? `${destination}/${graph}/${path}?${values}` : `${destination}/${graph}/${path}`;
    let response;
    try {
      response = await fetchImpl(url, {
        method, redirect: 'error', headers: { Accept: 'application/json', ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
        ...(method === 'POST' ? { body: values.toString() } : {}),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (signal?.aborted && method === 'GET') throw error;
      // A POST that may have reached Meta is not known to have failed: the caller says so instead of trying again.
      throw failure(method === 'POST' ? 'meta_unconfirmed' : 'meta_unavailable', method !== 'POST');
    }
    let text;
    try { text = await readBounded(response); }
    catch (error) { if (method === 'POST') throw failure('meta_unconfirmed'); throw error; }
    let data = null;
    try { data = text ? JSON.parse(text) : {}; } catch { data = null; }
    // A write can have reached Meta before its response fails. Never replay it as a transient read failure.
    if (method === 'POST' && (response.status >= 500 || !data)) throw failure('meta_unconfirmed');
    if (!response.ok || !data || data.error) throw providerFailure(response.status, data?.error);
    return data;
  }

  async function readBounded(response) {
    if (!response.body?.getReader) return response.text();
    const reader = response.body.getReader();
    const chunks = [];
    let bytes = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > readLimit) throw failure('meta_response_too_large');
        chunks.push(Buffer.from(value));
      }
    } finally { await reader.cancel().catch(() => {}); }
    return Buffer.concat(chunks).toString('utf8');
  }

  // A system user token reads the Page's own token; a Page token given directly has none to read and is used as it is.
  async function tokenForPage(signal) {
    if (pageToken) return pageToken;
    const data = await request('GET', page, { fields: 'access_token' }, { signal });
    pageToken = typeof data.access_token === 'string' && data.access_token.length >= 20 ? data.access_token : token;
    return pageToken;
  }

  const get = (path, params, options) => request('GET', path, params, options);
  const post = (path, params, options) => request('POST', path, params, options);
  const list = data => (Array.isArray(data?.data) ? data.data : []);
  // Page-scoped reporting credentials are never used by a publishing or advertising operation.
  async function reportGet(path, params, signal) {
    if (reportingPageToken) {
      if (typeof reportingPageToken !== 'string' || reportingPageToken.length < 20) throw failure('meta_token_invalid');
      return get(path, params, { as:'reporting', signal });
    }
    try { return await get(path, params, { as:'page', signal }); }
    catch (error) {
      // A business token may have Insights access without permission to mint a Page token.
      if (pageToken === token || signal?.aborted || !['meta_permission','meta_invalid_request','meta_token_invalid'].includes(error?.code)) throw error;
      return get(path, params, { signal });
    }
  }

  async function publicationViews(instagramReport, since, until, signal, engagement = false) {
    const account = instagramReport ? instagram : page;
    const path = account + (instagramReport ? '/media' : '/published_posts');
    const timestamp = instagramReport ? 'timestamp' : 'created_time';
    const metric = instagramReport ? 'views' : 'post_media_view';
    const fields = ['id', timestamp];
    if (engagement) fields.push(...(instagramReport ? ['media_type','like_count','comments_count']
      : ['reactions.limit(0).summary(total_count)','comments.limit(0).summary(total_count)','shares']));
    const metrics = engagement && instagramReport ? ['views','reach','saved','shares'] : [metric];
    const count = value => {
      if (value == null || value === '') return null;
      if (!Number.isSafeInteger(value) || value < 0) throw failure('meta_response_invalid');
      return value;
    };
    const rows = [], seen = new Set(), cursors = new Set();
    let after, readError;
    try {
      for (let batch = 0; batch < 10; batch++) {
        const data = await reportGet(path, { fields:fields.join(','), since, until, limit:50, after }, signal);
        if (!Array.isArray(data.data)) throw failure('meta_response_invalid');
        for (const item of data.data) {
          const ms = Date.parse(item[timestamp]);
          if (!metaId(item.id) || !Number.isFinite(ms) || (!instagramReport && item.id.includes('_') && !item.id.startsWith(page + '_'))) throw failure('meta_response_invalid');
          if (ms < since * 1000 || ms >= until * 1000 || seen.has(item.id)) continue;
          seen.add(item.id);
          const row = [item.id,new Date(ms).toISOString(),null];
          if (engagement && instagramReport) row.push(null,null,null,item.media_type ?? null,count(item.like_count),count(item.comments_count));
          if (engagement && !instagramReport) row.push(count(item.reactions?.summary?.total_count),count(item.comments?.summary?.total_count),count(item.shares?.count));
          rows.push(row);
          try {
            const insight = await reportGet(item.id + '/insights', {metric:metrics.join(',')}, signal);
            if (!Array.isArray(insight.data)) throw failure('meta_response_invalid');
            for (const [index,name] of metrics.entries()) {
              const value = insight.data.find(entry => entry.name === name)?.values?.[0]?.value;
              row[2 + index] = count(value);
            }
          } catch (error) {
            readError ??= error;
            if (signal?.aborted || error?.code === 'meta_rate_limited') throw error;
          }
        }
        if (!data.paging?.next) return { rows, readError };
        after = data.paging.cursors?.after;
        if (!after || cursors.has(after)) break;
        cursors.add(after);
      }
      throw failure('meta_response_invalid');
    } catch (error) {
      if (rows.length) return { rows, readError: error };
      throw error;
    }
  }
  // An image upload is asynchronous too. A successful creation receipt is not proof it is ready to publish.
  // Check at one-minute intervals, at most three times; retry only read-only status calls. Never recreate a
  // container or replay an uncertain publish. This stays well inside the ten-minute action execution lease.
  async function publishInstagramImage(params, { signal, beforePublish } = {}) {
    const creationId = await imageStage('image_create', null, async () => confirmedId((await post(`${instagram}/media`, params, { signal })).id));
    let ready = false;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) await waitForImage(60_000, signal);
      const status = await imageStage('image_status', creationId, async () => {
        try { return (await get(creationId, { fields: 'status_code' }, { signal })).status_code; }
        catch (error) {
          if (error?.transient && attempt < 2 && !signal?.aborted) return 'IN_PROGRESS';
          throw error;
        }
      });
      if (status === 'FINISHED') { ready = true; break; }
      if (status === 'PUBLISHED') throw Object.assign(failure('meta_unconfirmed'), { metaStage: 'image_status', metaContainerId: creationId });
      if (status === 'ERROR' || status === 'EXPIRED') throw Object.assign(failure('meta_image_processing_failed'), { metaStage: 'image_status', metaContainerId: creationId });
      if (status !== 'IN_PROGRESS') throw Object.assign(failure('meta_image_status_unknown'), { metaStage: 'image_status', metaContainerId: creationId });
    }
    if (!ready) throw Object.assign(failure('meta_image_processing_timeout'), { metaStage: 'image_status', metaContainerId: creationId });
    // Approval, asset terms and article may have changed while Meta was processing the image.
    await beforePublish?.();
    return imageStage('image_publish', creationId, async () => {
      try {
        return { id: confirmedId((await post(`${instagram}/media_publish`, { creation_id: creationId }, { signal })).id) };
      } catch (error) {
        // A write that may have succeeded is never replayed; retain only safe diagnostics for reconciliation.
        if (error?.transient || ['meta_error', 'meta_response_too_large'].includes(error?.code) || !error?.code) {
          throw Object.assign(failure('meta_unconfirmed'), metaFailureDetails(error));
        }
        throw error;
      }
    });
  }
  const regionCache = new Map();
  /**
   * Meta's region keys for US states, found by its location search (`search?type=adgeolocation`), never written by hand. `states` is
   * [{ code, name }]. Each key is kept for the life of the process. A state with no exact US region match fails as meta_geo_unresolved.
   */
  async function regionKeys(states, { signal } = {}) {
    const keys = [];
    for (const state of states) {
      const code = String(state?.code ?? '');
      const wanted = String(state?.name ?? '');
      if (!/^[A-Z]{2}$/.test(code) || !wanted) throw failure('meta_geo_unresolved');
      if (!regionCache.has(code)) {
        const data = await get('search', { type: 'adgeolocation', location_types: '["region"]', q: wanted, country_code: 'US', limit: 10 }, { signal });
        const match = list(data).find(item => item.type === 'region' && item.country_code === 'US' && String(item.name ?? '').toLowerCase() === wanted.toLowerCase() && /^[0-9]{1,10}$/.test(String(item.key ?? '')));
        if (!match) throw failure('meta_geo_unresolved');
        regionCache.set(code, String(match.key));
      }
      keys.push(regionCache.get(code));
    }
    return keys;
  }
  const at = value => { const time = Date.parse(value ?? ''); return Number.isFinite(time) ? new Date(time).toISOString() : null; };
  // A video mutation can have reached Meta even if its response is unreadable or a server error. Never retry such a mutation.
  const mutateVideo = async work => {
    try { return await work(); } catch (error) {
      if (error?.transient || ['meta_error', 'meta_response_too_large'].includes(error?.code) || !error?.code) throw failure('meta_unconfirmed');
      throw error;
    }
  };

  return {
    configured,
    ids: { page, instagram, account },

    /** Read-only setup check. Never publish, send a message or change an ad. */
    async checkConnection({ signal, includeAds = true, platform = null } = {}) {
      if (platform !== null && !['facebook', 'instagram'].includes(platform)) throw failure('meta_invalid_request');
      if (!configured.pages || (platform === 'instagram' && !configured.instagram)) throw failure('meta_not_configured');
      // Explicit release checks are independent. The unscoped setup check retains its existing all-connection behavior.
      if (platform !== 'instagram') await get(`${page}/posts`, { fields: 'id', limit: 1 }, { as: 'page', signal });
      if (platform !== 'facebook' && configured.instagram) await get(`${instagram}/media`, { fields: 'id', limit: 1 }, { signal });
      if (includeAds && configured.ads) await get(`act_${account}`, { fields: 'id' }, { signal });
    },

    /** Recent posts with their public engagement counts (reactions or likes, comments, shares). Our own words only. */
    async recentPosts({ signal } = {}) {
      const posts = [];
      if (configured.pages) {
        const data = await get(`${page}/posts`, { fields: 'id,message,created_time,permalink_url,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares', limit: 25 }, { as: 'page', signal });
        for (const item of list(data)) posts.push({ platform: 'facebook', id: String(item.id), text: String(item.message ?? ''), at: at(item.created_time), url: item.permalink_url ?? null,
          reactions: Number(item.reactions?.summary?.total_count ?? 0), comments: Number(item.comments?.summary?.total_count ?? 0), shares: Number(item.shares?.count ?? 0) });
      }
      if (configured.instagram) {
        const data = await get(`${instagram}/media`, { fields: 'id,caption,timestamp,permalink,like_count,comments_count', limit: 25 }, { signal });
        for (const item of list(data)) posts.push({ platform: 'instagram', id: String(item.id), text: String(item.caption ?? ''), at: at(item.timestamp), url: item.permalink ?? null,
          reactions: Number(item.like_count ?? 0), comments: Number(item.comments_count ?? 0), shares: 0 });
      }
      return posts;
    },

    /** New comments and messages from other people: ids, where and when only. Their words are read by `readItem`. */
    async recentInbox({ signal, now = new Date(), hours = 48, adComments = false } = {}) {
      const since = now.getTime() - hours * 3_600_000;
      const items = [];
      const recent = value => (Date.parse(value ?? '') || 0) >= since;
      // Comments on running ads (Settings → Social media → "Read and answer comments on ads", team review 2026-11-17, stage 6): an ad's post
      // is not in the Page's feed, so the active ads' posts (their creative's effective_object_story_id) are read too, at most five.
      // Reading them is extra: when Meta refuses or fails it (the ad account's access, a rate limit), only the ad comments not yet read
      // wait for the next run (the inbox looks back 48 hours); the Page's comments, Messenger and Instagram are still read.
      if (adComments && configured.ads && configured.pages) {
        try {
          const ads = await get(`act_${account}/ads`, { fields: 'id,effective_status,creative{effective_object_story_id}', effective_status: '["ACTIVE"]', limit: 25 }, { signal });
          const stories = [...new Set(list(ads).map(item => String(item.creative?.effective_object_story_id ?? '')).filter(id => /^[0-9]{1,40}_[0-9]{1,40}$/.test(id)))].slice(0, 5);
          for (const story of stories) {
            const data = await get(`${story}/comments`, { fields: 'id,created_time,from{id},permalink_url', order: 'reverse_chronological', limit: 25 }, { as: 'page', signal });
            for (const comment of list(data)) {
              if (String(comment.from?.id ?? '') === page || !recent(comment.created_time) || !metaId(String(comment.id))) continue;
              items.push({ platform: 'facebook', kind: 'comment', id: String(comment.id), parentId: story, url: comment.permalink_url ?? null, at: at(comment.created_time), ad: true });
            }
          }
        } catch (error) {
          if (signal?.aborted) throw error;
        }
      }
      if (configured.pages) {
        const feed = await get(`${page}/feed`, { fields: 'id,permalink_url,comments.order(reverse_chronological).limit(25){id,created_time,from{id},permalink_url}', limit: 10 }, { as: 'page', signal });
        for (const postItem of list(feed)) for (const comment of list(postItem.comments)) {
          if (String(comment.from?.id ?? '') === page || !recent(comment.created_time) || !metaId(String(comment.id))) continue;
          // An ad made from a published Page post: its comments were read above, marked as on an ad.
          if (items.some(item => item.platform === 'facebook' && item.id === String(comment.id))) continue;
          items.push({ platform: 'facebook', kind: 'comment', id: String(comment.id), parentId: String(postItem.id), url: comment.permalink_url ?? postItem.permalink_url ?? null, at: at(comment.created_time) });
        }
        const inbox = await get(`${page}/conversations`, { platform: 'messenger', fields: 'id,updated_time,messages.limit(1){id,from{id},created_time}', limit: 20 }, { as: 'page', signal });
        for (const conversation of list(inbox)) {
          const latest = list(conversation.messages)[0];
          if (!latest || String(latest.from?.id ?? '') === page || !recent(latest.created_time)) continue;
          items.push({ platform: 'messenger', kind: 'message', id: String(latest.id).slice(0, 150), parentId: String(conversation.id).slice(0, 150), url: null, at: at(latest.created_time) });
        }
      }
      if (configured.instagram) {
        const media = await get(`${instagram}/media`, { fields: 'id,permalink,comments.limit(25){id,timestamp,from{id}}', limit: 10 }, { signal });
        for (const postItem of list(media)) for (const comment of list(postItem.comments)) {
          if (String(comment.from?.id ?? '') === instagram || !recent(comment.timestamp) || !metaId(String(comment.id))) continue;
          items.push({ platform: 'instagram', kind: 'comment', id: String(comment.id), parentId: String(postItem.id), url: postItem.permalink ?? null, at: at(comment.timestamp) });
        }
      }
      return items;
    },

    /**
     * One comment or message, read now: its text, whether it is still the newest and unanswered, and who to reply to. For a message,
     * up to two earlier messages too. `{ gone: true }` when it was deleted or cannot be read any more.
     */
    async readItem(item, { signal, now = new Date() } = {}) {
      if (item.kind === 'comment' && item.platform === 'facebook') {
        const data = await get(item.id, { fields: 'message,created_time,from{id},comments.limit(25){from{id}}' }, { as: 'page', signal });
        return { text: String(data.message ?? ''), fromPage: String(data.from?.id ?? '') === page, answered: list(data.comments).some(reply => String(reply.from?.id ?? '') === page), history: [] };
      }
      if (item.kind === 'comment' && item.platform === 'instagram') {
        const data = await get(item.id, { fields: 'text,timestamp,from{id},replies{from{id}}' }, { signal });
        return { text: String(data.text ?? ''), fromPage: String(data.from?.id ?? '') === instagram, answered: list(data.replies).some(reply => String(reply.from?.id ?? '') === instagram), history: [] };
      }
      if (item.kind === 'message') {
        const data = await get(item.parentId, { fields: 'messages.limit(5){id,message,from{id},created_time}' }, { as: 'page', signal });
        const messages = list(data.messages);
        const latest = messages[0];
        if (!latest) return { gone: true };
        const own = id => String(id ?? '') === page || String(id ?? '') === instagram;
        // Meta allows a reply to a message within 24 hours of the person's last message.
        const open = now.getTime() - (Date.parse(latest.created_time ?? '') || 0) < 23.5 * 3_600_000;
        return {
          text: String(latest.message ?? ''), fromPage: own(latest.from?.id), answered: String(latest.id) !== item.id || own(latest.from?.id), recipient: metaId(String(latest.from?.id ?? '')), open,
          history: messages.slice(1, 3).reverse().map(message => ({ direction: own(message.from?.id) ? 'outbound' : 'inbound', text: String(message.message ?? '') })),
        };
      }
      return { gone: true };
    },

    async publishPost({ platform, message, link = null, imageUrl = null }, { signal, beforePublish } = {}) {
      // A Facebook post with an approved image is a photo post (Page photos, the caption its message, which carries the link); without
      // one, a link post as before (team review 2026-11-17, stage 6).
      if (platform === 'facebook' && imageUrl) {
        if (!/^https:\/\//.test(imageUrl)) throw failure('meta_invalid_request');
        const photo = await post(`${page}/photos`, { url: imageUrl, message, published: true }, { as: 'page', signal });
        return { id: confirmedId(photo.post_id ?? photo.id) };
      }
      if (platform === 'facebook') return { id: confirmedId((await post(`${page}/feed`, { message, ...(link ? { link } : {}) }, { as: 'page', signal })).id) };
      if (platform === 'instagram') {
        return publishInstagramImage({ image_url: instagramImageUrl(imageUrl), caption: message }, { signal, beforePublish });
      }
      throw failure('meta_invalid_request');
    },

    /**
     * A story from an approved 1080×1920 image (shown for 24 hours): on Instagram a STORIES container published like a post; on the
     * Facebook Page the photo uploaded unpublished, then posted as a photo story.
     */
    async publishStory({ platform, imageUrl }, { signal, beforePublish } = {}) {
      if (platform === 'instagram') {
        return publishInstagramImage({ image_url: instagramImageUrl(imageUrl), media_type: 'STORIES' }, { signal, beforePublish });
      }
      if (platform === 'facebook') {
        const photo = await post(`${page}/photos`, { url: imageUrl, published: false }, { as: 'page', signal });
        const photoId = confirmedId(photo.id);
        const story = await post(`${page}/photo_stories`, { photo_id: photoId }, { as: 'page', signal });
        // The unpublished photo is not evidence that the story was published.
        return { id: confirmedId(story.post_id) };
      }
      throw failure('meta_invalid_request');
    },

    /**
     * Upload a Page video, or stage an Instagram Reel container. Its id is persisted before any later processing check.
     *
     * A Page video is uploaded and published in one request (review 2026-11-19). Meta documents creating and publishing a Page video
     * together, with the pages_manage_posts access the Page's photo posts already use. An unpublished Page video is documented only as
     * an ads post, with no way to publish it later: the November 17 video uploaded and processed, then switching it to published was
     * refused as meta_permission. So `publishVideo` sends nothing for Facebook; Meta shows the post once processing ends.
     */
    async prepareVideo({ platform, videoUrl, message }, { signal } = {}) {
      let url;
      try { url = new URL(videoUrl); } catch { throw failure('meta_invalid_request'); }
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !/^\/api\/creative\/a\/[0-9a-f]{64}\.mp4$/.test(url.pathname)) throw failure('meta_invalid_request');
      let created;
      if (platform === 'facebook' && configured.pages) created = await mutateVideo(() => post(`${page}/videos`, { file_url: videoUrl, published: true, description: message }, { as: 'page', signal, videoUpload: true }));
      else if (platform === 'instagram' && configured.instagram) created = await mutateVideo(() => post(`${instagram}/media`, { media_type: 'REELS', video_url: videoUrl, caption: message, share_to_feed: true }, { signal }));
      else throw failure('meta_not_configured');
      if (!metaId(created.id)) throw failure('meta_unconfirmed');
      return { id: created.id };
    },

    async readVideo(id, { platform, signal } = {}) {
      if (!metaId(id)) throw failure('meta_invalid_request');
      if (platform === 'instagram') {
        const state = (await get(id, { fields: 'status_code' }, { signal })).status_code;
        return { ready: state === 'FINISHED', failed: ['ERROR', 'EXPIRED'].includes(state) };
      }
      if (platform !== 'facebook') throw failure('meta_invalid_request');
      const state = (await get(id, { fields: 'status' }, { as: 'page', signal })).status?.video_status;
      return { ready: state === 'ready', failed: ['error', 'expired', 'upload_failed'].includes(state) };
    },

    /**
     * Called once only after a ready state and a durable publishing intent. A Reel is published here; a Page video was published by its
     * upload (prepareVideo), so for Facebook this only returns its id, with no request to Meta.
     */
    async publishVideo({ platform, videoId }, { signal } = {}) {
      if (!metaId(videoId)) throw failure('meta_invalid_request');
      if (platform === 'instagram') {
        const published = await mutateVideo(() => post(`${instagram}/media_publish`, { creation_id: videoId }, { signal }));
        if (!metaId(published.id)) throw failure('meta_unconfirmed');
        return { id: published.id };
      }
      if (platform !== 'facebook') throw failure('meta_invalid_request');
      return { id: videoId };
    },

    async reply({ platform, kind, id, recipient = null, message }, { signal } = {}) {
      if (kind === 'comment' && platform === 'facebook') return { id: confirmedId((await post(`${id}/comments`, { message }, { as: 'page', signal })).id) };
      if (kind === 'comment' && platform === 'instagram') return { id: confirmedId((await post(`${id}/replies`, { message }, { signal })).id) };
      if (kind === 'message' && metaId(recipient)) {
        const sent = await post(`${page}/messages`, { recipient: { id: recipient }, messaging_type: 'RESPONSE', message: { text: message } }, { as: 'page', signal });
        // Messenger ids are opaque (unlike numeric Graph object ids).
        if (typeof sent.message_id !== 'string' || !sent.message_id.trim() || sent.message_id.length > 1000) throw failure('meta_unconfirmed');
        return { id: sent.message_id };
      }
      throw failure('meta_invalid_request');
    },

    async hide({ platform, id }, { signal } = {}) {
      if (platform === 'facebook') return confirmedUpdate(await post(id, { is_hidden: true }, { as: 'page', signal }));
      if (platform === 'instagram') return confirmedUpdate(await post(id, { hide: true }, { signal }));
      throw failure('meta_invalid_request');
    },

    /** Exact account-level dates, including spend by campaigns that are no longer active. */
    async pageVisits(since, until, signal) {
      const data = await reportGet(`${page}/insights`, { metric: 'page_views_total', period: 'day', since, until }, signal);
      if (!Array.isArray(data.data)) throw failure('meta_response_invalid');
      return (data.data.find(item => item.name === 'page_views_total')?.values ?? []).map(row => [row.end_time, row.value]);
    },
    async pageActivity(since, until, signal) {
      const requests = [
        {metric:'page_views_total', column:0}, {metric:'page_media_view', column:1},
        {metric:'page_media_view', breakdown:'is_from_ads'}, {metric:'page_post_engagements', column:4},
        {metric:'page_total_media_view_unique', column:5},
      ];
      const dates = new Map();
      let readError, completed = 0;
      for (const {metric,column,breakdown} of requests) {
        try {
          const params = {metric,period:'day',since,until,...(breakdown ? {breakdown} : {})};
          const data = await reportGet(page + '/insights',params,signal);
          if (!Array.isArray(data.data)) throw failure('meta_response_invalid');
          for (const series of data.data) {
            if (series.name !== metric || !Array.isArray(series.values)) throw failure('meta_response_invalid');
            for (const row of series.values) {
              const time = Date.parse(row.end_time);
              if (!Number.isFinite(time)) throw failure('meta_response_invalid');
              if (time <= since*1000 || time > until*1000) continue;
              const values = dates.get(time) ?? Array(6).fill(null);
              if (breakdown) {
                const distribution = row.value;
                if (distribution == null || typeof distribution !== 'object' || Array.isArray(distribution)) throw failure('meta_response_invalid');
                for (const [key,value] of Object.entries(distribution)) {
                  const bucket = key.toLowerCase().replaceAll('-','_');
                  if (['paid','from_ads','is_from_ads','ads','true','1'].includes(bucket)) values[3] = observedMetric(value);
                  else if (['organic','unpaid','non_paid','not_from_ads','is_not_from_ads','non_ads','false','0'].includes(bucket)) values[2] = observedMetric(value);
                  else throw failure('meta_response_invalid');
                }
              } else {
                values[column] = observedMetric(row.value);
              }
              dates.set(time,values);
            }
          }
          completed++;
        } catch (error) { readError ??= error; if (signal?.aborted || error?.code === 'meta_token_invalid') break; }
      }
      if (!completed && readError) throw readError;
      return {rows:[...dates].sort((a,b)=>a[0]-b[0]).map(([time,values])=>[new Date(time).toISOString(),...values]),readError};
    },
    async facebookPosts(since, until, signal, engagement = false) {
      return publicationViews(false, since, until, signal, engagement);
    },
    async instagramReach(since, until, signal) {
      const data = await reportGet(`${instagram}/insights`, {metric:'reach',period:'day',metric_type:'total_value',since,until}, signal);
      if (!Array.isArray(data.data)) throw failure('meta_response_invalid');
      return data.data.filter(item => item.name === 'reach').map(item => [item.total_value?.value ?? null]);
    },
    async instagramAudience(since,until,signal) {
      const names = ['reach','views'];
      const outcomes = await Promise.allSettled(names.map(async metric => {
        const data = await reportGet(instagram + '/insights',{metric,period:'day',metric_type:'total_value',since,until},signal);
        if (!Array.isArray(data.data)) throw failure('meta_response_invalid');
        const item = data.data.find(entry=>entry.name===metric);
        return {present:Boolean(item),value:observedMetric(item?.total_value?.value)};
      }));
      const readError = outcomes.find(result=>result.status==='rejected')?.reason;
      if (outcomes.every(result=>result.status==='rejected')) throw readError;
      const present = outcomes.some(result=>result.status==='fulfilled' && result.value.present);
      return {rows:present ? [outcomes.map(result=>result.status==='fulfilled' ? result.value.value : null)] : [],readError};
    },
    async instagramMedia(since, until, signal, engagement = false) {
      return publicationViews(true, since, until, signal, engagement);
    },
    async marketingCampaigns(since, until, signal) {
      const data = await get(`act_${account}/insights`, { level: 'campaign', fields: 'date_start,campaign_name,account_currency,spend,impressions,inline_link_clicks,actions', time_range: { since, until }, time_increment: 1, limit: 500 }, { signal });
      if (!Array.isArray(data.data) || data.paging?.next) throw failure('meta_response_invalid');
      if (data.data.some(row => !/^\d{4}-\d{2}-\d{2}$/.test(row.date_start) || row.date_start < since || row.date_start > until)) throw failure('meta_response_invalid');
      return data.data.map(row => {
        if (!/^[A-Z]{3}$/.test(row.account_currency)) throw failure('meta_response_invalid');
        const category = metaCampaignCategory(row.campaign_name);
        return [row.date_start,category === 'CareMetric' ? row.campaign_name : category,category,row.account_currency,
          observedMetric(row.spend),observedMetric(row.impressions),observedMetric(row.inline_link_clicks),
          observedMetric(row.actions?.find(a => a.action_type === 'offsite_conversion.fb_pixel_lead')?.value)];
      });
    },
    async analyticsReport({ since, until }, { signal } = {}) {
      if (!configured.ads || !/^\d{4}-\d{2}-\d{2}$/.test(since) || !/^\d{4}-\d{2}-\d{2}$/.test(until) || since > until) throw failure('meta_invalid_request');
      const [accountInfo, report] = await Promise.all([
        get(`act_${account}`, { fields: 'currency' }, { signal }),
        get(`act_${account}/insights`, { level: 'account', fields: 'spend,impressions,inline_link_clicks', time_range: { since, until }, limit: 10 }, { signal }),
      ]);
      if (!/^[A-Z]{3}$/.test(accountInfo?.currency ?? '') || !Array.isArray(report?.data) || report.data.length > 1 || report.paging?.next) throw failure('meta_response_invalid');
      const row = report.data[0];
      if (!row) return { currency: accountInfo.currency, spendCents: 0, impressions: 0, clicks: 0 };
      const values = [row.spend, row.impressions, row.inline_link_clicks ?? '0'];
      if (values.some(v => !['string', 'number'].includes(typeof v) || String(v).trim() === '' || !Number.isFinite(Number(v)) || Number(v) < 0)) throw failure('meta_response_invalid');
      return { currency: accountInfo.currency, spendCents: Math.round(Number(values[0]) * 100), impressions: Number(values[1]), clicks: Number(values[2]) };
    },

    /** The ad account as the daily review needs it: ad sets, ads with their copy, and two seven-day windows of insights. */
    async adsOverview({ signal, now = new Date(), requireComplete = false } = {}) {
      const day = iso => iso.toISOString().slice(0, 10);
      const until = new Date(now.getTime() - 86_400_000);
      const windows = [[new Date(until.getTime() - 6 * 86_400_000), until], [new Date(until.getTime() - 13 * 86_400_000), new Date(until.getTime() - 7 * 86_400_000)]];
      const [adsets, ads, current, previous] = await Promise.all([
        get(`act_${account}/adsets`, { fields: 'id,name,status,effective_status,daily_budget,lifetime_budget,campaign{name,objective}', limit: 100 }, { signal }),
        get(`act_${account}/ads`, { fields: 'id,name,status,effective_status,adset_id,created_time,creative{id,image_hash,object_story_spec,object_story_id}', limit: 200 }, { signal }),
        ...windows.map(([since, end]) => get(`act_${account}/insights`, { level: 'ad', fields: 'ad_id,impressions,inline_link_clicks,spend,frequency,actions', time_range: { since: day(since), until: day(end) }, limit: 500 }, { signal })),
      ]);
      if (requireComplete && [adsets,ads,current].some(result => !Array.isArray(result?.data) || result.paging?.next)) throw failure('meta_response_invalid');
      return {
        adsets: list(adsets).map(item => ({ id: String(item.id), name: String(item.name ?? ''), active: item.effective_status === 'ACTIVE', dailyBudget: item.daily_budget ? Number(item.daily_budget) : null,
          lifetimeBudget: item.lifetime_budget ? Number(item.lifetime_budget) : null, objective: item.campaign?.objective ?? null, campaign: item.campaign?.name ?? '' })),
        ads: list(ads).map(item => {
          const link = item.creative?.object_story_spec?.link_data ?? {};
          const copy = { message: String(link.message ?? ''), headline: String(link.name ?? ''), description: String(link.description ?? ''), link: typeof link.link === 'string' ? link.link : null };
          // A video ad's destination is its call to action's link. It is kept apart from `copy.link`, which the daily ad review acts on,
          // so the review still leaves video ads alone; only the Creative Director's results read it (#368).
          const videoLink = item.creative?.object_story_spec?.video_data?.call_to_action?.value?.link;
          return { id: String(item.id), name: String(item.name ?? ''), adsetId: String(item.adset_id ?? ''), active: item.effective_status === 'ACTIVE', createdAt: at(item.created_time), shape: creativeShape(item.creative),
            imageHash: typeof link.image_hash === 'string' ? link.image_hash : (typeof item.creative?.image_hash === 'string' ? item.creative.image_hash : null),
            copy, landingPage: copy.link ?? (typeof videoLink === 'string' ? videoLink : null) };
        }),
        current: list(current).map(insight), previous: list(previous).map(insight),
      };
    },

    pauseAd: async (adId, { signal } = {}) => confirmedUpdate(await post(adId, { status: 'PAUSED' }, { signal })),
    setDailyBudget: async (adsetId, cents, { signal } = {}) => confirmedUpdate(await post(adsetId, { daily_budget: cents }, { signal })),
    async readAdset(adsetId, { signal } = {}) {
      const data = await get(adsetId, { fields: 'id,daily_budget,effective_status' }, { signal });
      return { id: String(data.id ?? ''), dailyBudget: data.daily_budget ? Number(data.daily_budget) : null, active: data.effective_status === 'ACTIVE' };
    },
    // An image is the base ad's image hash or, for an approved Creative Director asset, its address (Meta fetches it: link_data.picture).
    /**
     * A new campaign and its ad set, both PAUSED: traffic to the landing page, shown only to the retargeting audience (website visitors),
     * with the approved daily budget on the ad set. The owner starts it in Ads Manager or by approving an ad into it. `endAt` (a launch
     * the owner handed over) ends the ad set then, so it can never spend past its month.
     */
    async createCampaign({ name, dailyBudgetCents, lifetimeBudgetCents = null, audienceId, startAt = null, endAt = null, states = [] }, { signal } = {}) {
      if (!configured.ads) throw failure('meta_not_configured');
      if (!Number.isInteger(dailyBudgetCents) || dailyBudgetCents < 100 || !/^[0-9]{5,30}$/.test(String(audienceId ?? ''))) throw failure('meta_invalid_request');
      const end = endAt === null ? null : Date.parse(endAt);
      if (end !== null && !(Number.isFinite(end) && end > Date.now())) throw failure('meta_invalid_request');
      const start = startAt === null ? null : Date.parse(startAt);
      if (lifetimeBudgetCents !== null && (!Number.isInteger(lifetimeBudgetCents) || lifetimeBudgetCents < dailyBudgetCents
        || !Number.isFinite(start) || !Number.isFinite(end) || end <= start)) throw failure('meta_invalid_request');
      // Limited to the roster's states (team review 2026-11-17, stage 6), each found through Meta's own location search before anything
      // is created: a state it cannot name stops the campaign rather than letting it run nationwide.
      const geo = states.length ? { regions: (await regionKeys(states, { signal })).map(key => ({ key })) } : { countries: ['US'] };
      const campaign = await post(`act_${account}/campaigns`, { name: name.slice(0, 100), objective: 'OUTCOME_TRAFFIC', status: 'PAUSED',
        special_ad_categories: [], is_adset_budget_sharing_enabled: false }, { signal });
      if (!metaId(campaign.id)) throw failure('meta_unconfirmed');
      const adset = await post(`act_${account}/adsets`, { name: name.slice(0, 100), campaign_id: campaign.id, status: 'PAUSED',
        ...(lifetimeBudgetCents === null ? { daily_budget: dailyBudgetCents } : { lifetime_budget: lifetimeBudgetCents, start_time: Math.floor(start / 1000) }),
        billing_event: 'IMPRESSIONS', optimization_goal: 'LINK_CLICKS', bid_strategy: 'LOWEST_COST_WITHOUT_CAP', destination_type: 'WEBSITE',
        targeting: { custom_audiences: [{ id: String(audienceId) }], geo_locations: geo }, ...(end === null ? {} : { end_time: Math.floor(end / 1000) }) }, { signal });
      if (!metaId(adset.id)) throw failure('meta_unconfirmed');
      return { campaignId: String(campaign.id ?? ''), adsetId: String(adset.id ?? '') };
    },

    regionKeys,

    /** Starts a campaign created paused, once its first ad is in it: the ad set, then the campaign. Used only for a launch the owner handed over. */
    async startCampaign({ campaignId, adsetId }, { signal } = {}) {
      if (!configured.ads) throw failure('meta_not_configured');
      if (!metaId(String(campaignId ?? '')) || !metaId(String(adsetId ?? ''))) throw failure('meta_invalid_request');
      if ((await post(adsetId, { status: 'ACTIVE' }, { signal })).success !== true) throw failure('meta_unconfirmed');
      if ((await post(campaignId, { status: 'ACTIVE' }, { signal })).success !== true) throw failure('meta_unconfirmed');
      return { started: true };
    },

    /** One lead from a Meta ad click, reported to the Pixel's dataset by a hashed email and the click (Conversions API). */
    async sendConversion({ pixelId, eventName, eventId, eventTime, emailHash, fbclid, clickedAt }, { signal } = {}) {
      if (!/^[0-9]{5,30}$/.test(String(pixelId ?? '')) || !/^[a-f0-9]{64}$/.test(emailHash ?? '')) throw failure('meta_invalid_request');
      const data = [{ event_name: eventName, event_time: eventTime, event_id: eventId, action_source: 'website',
        user_data: { em: [emailHash], ...(fbclid ? { fbc: `fb.1.${clickedAt}.${fbclid}` } : {}) } }];
      const answer = await post(`${pixelId}/events`, { data }, { signal });
      return { received: Number(answer.events_received ?? 0) };
    },

    async createAd({ adsetId, name, message, headline, description, link, imageHash, imageUrl = null, callToAction }, { signal } = {}) {
      const creative = await post(`act_${account}/adcreatives`, {
        name: name.slice(0, 100),
        object_story_spec: { page_id: page, link_data: { link, message, name: headline, description, ...(imageHash ? { image_hash: imageHash } : imageUrl ? { picture: imageUrl } : {}), call_to_action: { type: callToAction, value: { link } } } },
      }, { signal });
      if (!metaId(creative.id)) throw failure('meta_unconfirmed');
      const ad = await post(`act_${account}/ads`, { name: name.slice(0, 100), adset_id: adsetId, creative: { creative_id: creative.id }, status: 'ACTIVE' }, { signal });
      if (!metaId(ad.id)) throw failure('meta_unconfirmed');
      return { id: String(ad.id ?? ''), creativeId: String(creative.id ?? '') };
    },
  };
}

// Results are leads and sign-ups, whichever the ad was optimized for; clicks are clicks to the destination.
const resultActions = new Set(['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead', 'complete_registration', 'offsite_conversion.fb_pixel_complete_registration']);
function observedMetric(value) {
  if (value == null || value === '') return null;
  if (!/^\d+(?:\.\d+)?$/.test(String(value)) || !Number.isFinite(Number(value))) throw failure('meta_response_invalid');
  return Number(value);
}

function insight(row) {
  const results = (Array.isArray(row.actions) ? row.actions : []).filter(action => resultActions.has(action.action_type)).reduce((sum, action) => sum + Number(action.value ?? 0), 0);
  return { adId: String(row.ad_id ?? ''), impressions: Number(row.impressions ?? 0), clicks: Number(row.inline_link_clicks ?? 0), spendCents: Math.round(Number(row.spend ?? 0) * 100), frequency: Number(row.frequency ?? 0), results };
}
