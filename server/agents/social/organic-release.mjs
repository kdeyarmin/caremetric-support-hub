/** Owner-directed, exact-file Intel launch. Proposals use the existing social.post decision/execution path. */
import catalog from './organic-release-catalog.json' with { type: 'json' };
import imports from './organic-release-imports.json' with { type: 'json' };
import { createHash } from 'node:crypto';
import { HttpError, transaction, withSession } from '../../sms-auth.mjs';
import { reviewed } from '../admin.mjs';
import { checkSocialText } from './content.mjs';
import { linkedinClient } from './linkedin.mjs';
import { metaClient } from './meta.mjs';
import { rebuilt, live } from '../../live.mjs';

export const organicReleaseFeature = 'platform.agents.intel-organic-release.v1';
export const organicReleaseCatalog = catalog;
export const organicReleaseActions = new Set(['overview', 'prepare', 'importVideo']);
export const organicReleaseImports = imports;
const platforms = ['facebook', 'instagram', 'linkedin'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail = code => Object.assign(new Error('The Intel organic destination could not be verified.'), { code });

/** Fetch only a catalog entry from the official deployment, with bounded bytes and an exact digest. */
export async function fetchReleaseVideo(entry, fetchImpl = fetch) {
  if (!imports.some(item => item.episode === entry?.episode && item.url === entry.url && item.sha256 === entry.sha256 && item.bytes === entry.bytes)) {
    throw new HttpError(400, 'Choose an approved release video.');
  }
  let response;
  try { response = await fetchImpl(entry.url, { redirect: 'error', signal: AbortSignal.timeout(120000), headers: { Accept: 'video/mp4' } }); }
  catch { throw new HttpError(409, 'The approved website video could not be fetched. Confirm the website release is live and try again.'); }
  if (!response.ok || !response.body || response.headers.get('content-type')?.split(';')[0] !== 'video/mp4'
    || (response.url && response.url !== entry.url) || response.redirected
    || (response.headers.has('content-length') && Number(response.headers.get('content-length')) !== entry.bytes)) {
    throw new HttpError(409, 'The website response does not match the approved release video. Nothing was imported.');
  }
  const chunks = []; let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > entry.bytes) throw new HttpError(409, 'The downloaded video exceeds the approved byte count. Nothing was imported.');
    chunks.push(Buffer.from(chunk));
  }
  const bytes = Buffer.concat(chunks);
  if (size !== entry.bytes || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw new HttpError(409, 'The downloaded video hash does not match the approved release. Nothing was imported.');
  return bytes;
}

/** An explicit Intel Page client. Never replace the shared legacy organization or borrow the advertising token. */
export function intelOrganicClients({ social, meta = null, fetchImpl = fetch }) {
  const config = () => live(social) ?? {};
  const intelLinkedin = rebuilt(() => ({ ...config().linkedin, organizationId: catalog.destinations.linkedin }), input => linkedinClient({ ...input, fetchImpl }));
  const connectedMeta = meta ?? rebuilt(() => config().meta ?? {}, input => metaClient({ ...input, fetchImpl }));
  return input => {
    if (input?.product !== catalog.product) return null;
    const platform = input.platform;
    if (!platforms.includes(platform)) throw fail('organic_destination_unverified');
    const client = platform === 'linkedin' ? intelLinkedin : connectedMeta;
    const id = platform === 'linkedin' ? client.ids?.organization : platform === 'facebook' ? client.ids?.page : client.ids?.instagram;
    if (id !== catalog.destinations[platform] || (input.destinationId && input.destinationId !== id)) throw fail('organic_destination_changed');
    return { client, destinationId: id };
  };
}

/** Read-only provider checks. Authorization to publish is still a separate Hub decision. */
export async function verifyOrganicDestinations(resolveClient, selected) {
  return Promise.all(selected.map(async platform => {
    try {
      const { client, destinationId } = resolveClient({ product: catalog.product, platform });
      if (typeof client?.checkConnection !== 'function') throw fail('organic_destination_unverified');
      await client.checkConnection({ includeAds: false, ...(platform === 'linkedin' ? {} : { platform }) });
      return { platform, destinationId, verified: true };
    } catch (error) {
      return { platform, destinationId: catalog.destinations[platform], verified: false,
        error: /^[a-z][a-z_]{0,60}$/.test(error?.code ?? '') ? error.code : 'organic_destination_unverified' };
    }
  }));
}

export function validateOrganicSelections(input) {
  if (!input || Object.keys(input).sort().join(',') !== 'assets,platforms' || !Array.isArray(input.platforms)
    || !input.platforms.length || input.platforms.length > 3 || new Set(input.platforms).size !== input.platforms.length
    || input.platforms.some(value => !platforms.includes(value)) || !Array.isArray(input.assets)
    || input.assets.length !== 8 * input.platforms.length) throw new HttpError(400, 'Select the eight release videos and at least one destination.');
  const seen = new Set();
  for (const row of input.assets) {
    if (!row || Object.keys(row).sort().join(',') !== 'assetId,episode,platform' || !uuid.test(row.assetId ?? '')
      || !input.platforms.includes(row.platform) || !catalog.posts.some(item => item.episode === row.episode)
      || seen.has(`${row.episode}:${row.platform}`)) throw new HttpError(400, 'Each release episode needs one exact approved video per destination.');
    seen.add(`${row.episode}:${row.platform}`);
  }
  return input;
}

export function organicReleaseAdmin({ pool, features, resolveClient, publicOrigin, uploadVideo = null, fetchImpl = fetch, downloadVideo = entry => fetchReleaseVideo(entry, fetchImpl),
  session = (token, work) => withSession(pool, token, work), serverCall = (operation, args) => transaction(pool, async db =>
    (await db.query(`select ${operation}(${args.map((_, index) => `$${index + 1}`).join(',')}) as result`, args)).rows[0].result) }) {
  const query = (token, operation, args = []) => session(token, async db =>
    (await db.query(`select ${operation}(${args.map((_, index) => `$${index + 1}`).join(',')}) as result`, args)).rows[0].result).catch(error => { throw reviewed(error); });
  const ready = () => { if (!features?.has(organicReleaseFeature)) throw new HttpError(503, 'The Intel release queue is waiting for its database update.'); };
  return {
    async overview(token, input) {
      if (!input || Object.keys(input).length) throw new HttpError(400, 'Invalid release request.');
      await query(token, 'hub.authorize_app_admin');
      ready();
      const state = await query(token, 'hub.get_intel_organic_release');
      return { ...state, catalog, imports: imports.map(({ episode, title, sha256, placements }) => ({ episode, title, sha256, placements })), destinations: await verifyOrganicDestinations(resolveClient, platforms) };
    },
    async importVideo(token, input) {
      await query(token, 'hub.authorize_app_command');
      ready();
      if (!input || Object.keys(input).sort().join(',') !== 'attested,episode' || input.attested !== true || !Number.isInteger(input.episode)) {
        throw new HttpError(400, 'Choose a release video and confirm it contains no patient, resident or personal information.');
      }
      const entry = imports.find(item => item.episode === input.episode);
      if (!entry || typeof uploadVideo !== 'function') throw new HttpError(400, 'Choose an available approved release video.');
      const bytes = await downloadVideo(entry);
      // The normal intake re-authorizes the owner, validates MP4 dimensions/duration and records the all-market attestation.
      return uploadVideo(token, { product: catalog.product, placements: entry.placements, label: `Intel release: ${entry.title}`,
        attested: true, requestKey: entry.requestKey, bytes, videoScope: entry.scope });
    },
    async prepare(token, input) {
      // Authenticate before inspecting providers; this does not grant or alter any approval policy.
      const actor = await query(token, 'hub.authorize_app_command');
      ready();
      const chosen = validateOrganicSelections(input);
      let origin;
      try { origin = new URL(publicOrigin); } catch { throw new HttpError(503, 'The approved video address is unavailable.'); }
      if (origin.protocol !== 'https:' || origin.username || origin.password) throw new HttpError(503, 'The approved video address is unavailable.');
      for (const post of catalog.posts) for (const platform of chosen.platforms) {
        const message = post.messages[platform];
        const checked = checkSocialText(message, { surface: platform, product: catalog.product });
        if (!checked.ok || checked.text !== message) throw new HttpError(409, 'The release copy needs review under the current writing rules. No posts were prepared.');
      }
      const verified = await verifyOrganicDestinations(resolveClient, chosen.platforms);
      if (verified.some(item => !item.verified)) throw new HttpError(409, 'A selected destination could not be verified. Refresh its connection before preparing the release.');
      // Only the server role can issue this short-lived, owner-bound proof. Browser RPC callers cannot invent provider verification.
      const proof = await serverCall('private.intel_organic_destination_proof', [actor.user_id, JSON.stringify(verified)]);
      return query(token, 'hub.prepare_intel_organic_release', [JSON.stringify(chosen.assets), proof, origin.origin]);
    },
  };
}
