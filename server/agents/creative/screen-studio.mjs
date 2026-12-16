/** Owner-command boundary for preview-only screen recordings. */
import { HttpError, withSession } from '../../sms-auth.mjs';
import { reviewed } from '../admin.mjs';
import { renderScreenClip, screenEditOptions, screenSourceType } from './screen-editor.mjs';
import { unpackProject } from './video-project.mjs';
import { renderVideoProject } from './project-renderer.mjs';
import { pickMusic } from './video.mjs';

export function screenStudioAdmin({ pool, enabled = false, projectEnabled = false, capture = null, narrator = null, render = renderScreenClip, renderProject = renderVideoProject,
  session = (token, work) => withSession(pool, token, work) }) {
  let busy = false;
  const authorize = (token, command) => session(token, db => db.query(command ? 'select hub.authorize_app_command() as actor' : 'select hub.authorize_app_admin() as actor')).catch(error => { throw reviewed(error); });
  const command = async token => {
    await authorize(token, true);
    if (!enabled) throw new HttpError(503, 'The private screen editor is not enabled.');
  };
  const projectCommand = async token => {
    await command(token);
    if (!projectEnabled) throw new HttpError(503, 'The advanced private video editor is not enabled.');
  };
  const reauthorize = async token => {
    try { await authorize(token, true); } catch { throw new HttpError(409, 'The session changed; the private preview was discarded.'); }
  };
  const exclusive = async work => {
    if (busy) throw new HttpError(409, 'A screen preview is already being prepared.');
    busy = true;
    try { return await work(); } finally { busy = false; }
  };
  const readKit = async (token, product) => {
    const result = await session(token, async db => {
      const row = (await db.query('select hub.get_creative_studio($1) as result', [JSON.stringify({ product, limit: 1 })])).rows[0];
      return row.result;
    }).catch(error => { throw reviewed(error); });
    const kit = result?.brandKits?.find(item => item.product === product);
    if (!kit) throw new HttpError(409, 'The current product brand kit could not be loaded.');
    return kit;
  };
  return {
    async info(token, signal) {
      await authorize(token, false);
      let recipes = [], workerAvailable = false;
      if (enabled && capture?.configured) {
        try { recipes = await capture.recipes(signal); workerAvailable = true; } catch { /* manual recording remains available */ }
      }
      return { enabled, narration: enabled && narrator?.configured === true, workerAvailable, recipes,
        projectEditor: enabled && projectEnabled, projectMusic: enabled && projectEnabled && Boolean(await pickMusic('video-project')) };
    },
    authorize: command,
    authorizeProject: projectCommand,
    async project(token, packet, signal) {
      await projectCommand(token);
      const { project } = unpackProject(packet);
      return exclusive(async () => {
        const kit = await readKit(token, project.product);
        const file = await renderProject({ packet, kit, narrator, signal });
        await reauthorize(token);
        signal?.throwIfAborted();
        return file;
      });
    },
    async auto(token, input, signal) {
      await command(token);
      if (!input || Object.keys(input).sort().join(',') !== 'attested,recipeId' || input.attested !== true || !capture?.configured)
        throw new HttpError(400, 'Choose a reviewed synthetic demo recording.');
      return exclusive(async () => {
        const file = await capture.capture(input.recipeId, signal);
        await reauthorize(token);
        signal?.throwIfAborted();
        return file;
      });
    },
    async render(token, bytes, input, signal) {
      await command(token);
      const options = screenEditOptions(input);
      screenSourceType(bytes);
      return exclusive(async () => {
        const kit = await readKit(token, options.product);
        const file = await render({ bytes, options, kit, narrator, signal });
        await reauthorize(token);
        signal?.throwIfAborted();
        return file;
      });
    }
  };
}
