import { z } from "zod";

/**
 * The Hub's settings (server/hub-settings.mjs): switches and values the owner changes on the Settings page instead of in Railway
 * variables. Secrets are never settings, so no value here is secret.
 */
// The database contract allows up to 60 entries in list settings. The authenticated server owns
// the group and setting catalog; do not impose a separate catalog-size ceiling in the browser.
const settingValue = z.union([z.boolean(), z.string().max(1000), z.number(), z.array(z.string().max(1000)).max(60), z.null()]);
const setting = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{1,30}\.[a-z][a-z0-9_]{1,60}$/),
  label: z.string().max(120),
  help: z.string().max(600),
  input: z.enum(["toggle", "choice", "email", "url", "text", "number", "cents", "lines"]),
  default: settingValue,
  choices: z.array(z.object({ value: z.string(), label: z.string() }).strict()).max(10).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  unit: z.string().max(20).optional(),
  value: settingValue,
  effective: settingValue,
  /** Where the value comes from: saved here, copied in once from a Railway variable, the default, or (before the migration) Railway. */
  source: z.enum(["hub", "copied", "default", "railway"]),
  /** The Railway variable this setting replaces (none for a setting that never was one), and whether it is still set there (it is no longer read once copied). */
  variable: z.string().regex(/^[A-Z][A-Z0-9_]{2,80}$/).nullable(),
  variableSet: z.boolean(),
  changedAt: z.string().nullable(),
}).strict();
const group = z.object({ id: z.string().regex(/^[a-z]+$/), label: z.string().max(80), description: z.string().max(400), settings: z.array(setting) }).strict();
export const settingsViewSchema = z.object({ editable: z.boolean(), groups: z.array(group) }).strict();
export type SettingsView = z.infer<typeof settingsViewSchema>;
export type HubSetting = z.infer<typeof setting>;
export type SettingValue = z.infer<typeof settingValue>;

