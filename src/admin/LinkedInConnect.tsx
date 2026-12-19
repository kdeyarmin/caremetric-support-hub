import { useEffect, useRef, useState } from "react";
import { Loading } from "./AdminReads";
import { SettingsApiError } from "./settingsClient";
import { linkedinConnectClient, renewalText, shownDate as shown } from "./linkedinConnectClient";
import type { LinkedInApp, LinkedInConnectClient } from "./linkedinConnectClient";
import type { SocialConnection } from "./socialConnectionsClient";

const apps: { app: LinkedInApp; label: string; clientField: string; secretField: string; tokenField: string; what: string }[] = [
  { app: "page", label: "Company Page", clientField: "clientId", secretField: "clientSecret", tokenField: "token", what: "Pages, posts, comments and Page statistics" },
  { app: "ads", label: "Advertising", clientField: "adsClientId", secretField: "adsClientSecret", tokenField: "adsToken", what: "the ad account and its reports" },
];


/**
 * Connect LinkedIn in the LinkedIn card: one button per app, with the full permission list the Hub needs. The client ID and client secret
 * of each app stay where they are (below); a missing one is named here instead of a button that cannot work.
 */
export function LinkedInConnect({ connection, fields, editable, busy, client = linkedinConnectClient, go = url => window.location.assign(url) }: {
  connection: SocialConnection; fields: Record<string, string>; editable: boolean; busy: boolean; client?: LinkedInConnectClient; go?: (url: string) => void;
}) {
  const [working, setWorking] = useState<LinkedInApp | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  async function connect(app: LinkedInApp) {
    setWorking(app); setFailure(null);
    try { go((await client.start(app)).url); }
    catch (error) { setFailure(error instanceof SettingsApiError ? error.message : "LinkedIn could not be opened. Try again."); setWorking(null); }
  }
  return <section className="social-linkedin-connect" aria-label="Connect LinkedIn">
    <h4>Connect LinkedIn</h4>
    <p className="muted">Sign in to LinkedIn and approve. The Hub asks for every permission it needs, refuses a sign-in that leaves one out, and renews the connection on its own for a year (LinkedIn’s limit).</p>
    {apps.map(item => {
      const unsaved = fields[item.clientField] !== (connection.fields[item.clientField]?.value ?? "");
      const missing = !fields[item.clientField]?.trim() ? `Enter the ${item.label.toLowerCase()} app’s client ID below first.`
        : unsaved ? "Save the client ID below first."
        : !connection.secrets[item.secretField] ? `Save the ${item.label.toLowerCase()} app’s client secret below first.` : null;
      const renewal = renewalText(connection.renewal?.[item.app], Boolean(connection.secrets[item.tokenField]));
      return <div className="social-linkedin-app" key={item.app}>
        <p><strong>{item.label}</strong> · {item.what}</p>
        <p className={renewal.warn ? "form-message form-error" : "muted"} role={renewal.warn ? "alert" : undefined}>{renewal.text}</p>
        {missing && <p className="muted">{missing}</p>}
        <button type="button" className="button button-secondary" disabled={busy || !editable || Boolean(missing) || working !== null}
          aria-label={`Connect LinkedIn ${item.label}`} onClick={() => void connect(item.app)}>
          {working === item.app ? "Opening LinkedIn…" : `Connect LinkedIn ${item.label}`}</button>
      </div>;
    })}
    {failure && <p role="alert" className="form-message form-error">{failure}</p>}
  </section>;
}

/** Where LinkedIn sends the owner back (through the Hub's registered address): the code goes to the Hub, and the address loses it at once. */
export function LinkedInConnectCallback({ client = linkedinConnectClient, search = window.location.search }: { client?: LinkedInConnectClient; search?: string }) {
  const [sent] = useState((): { app: LinkedInApp | null; code: string | null; state: string | null; failure: string | null } => {
    const params = new URLSearchParams(search);
    const app = params.get("app"), code = params.get("code"), state = params.get("state"), error = params.get("error");
    if (app !== "page" && app !== "ads") return { app: null, code: null, state: null, failure: "LinkedIn did not say which connection this was. Choose Connect LinkedIn again." };
    if (error || !code || !state) return { app, code: null, state: null,
      failure: error && /cancel/.test(error) ? "The LinkedIn sign-in was cancelled. Nothing was changed." : "LinkedIn did not send a sign-in code. Choose Connect LinkedIn again." };
    return { app, code, state, failure: null };
  });
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(sent.failure ? { ok: false, text: sent.failure } : null);
  const finished = useRef(false);
  useEffect(() => {
    // The address loses the code and state at once: the code can be redeemed only once.
    window.history.replaceState(null, "", window.location.pathname);
    if (finished.current || !sent.app || !sent.code || !sent.state) return;
    finished.current = true;
    client.finish(sent.app, sent.code, sent.state).then(
      done => {
        const label = done.app === "page" ? "Company Page" : "advertising";
        const renewal = done.renewsUntil ? ` It renews on its own until ${shown(done.renewsUntil)}; the Hub warns you a month before.`
          : " LinkedIn did not issue a renewal token for this app, so the access token lasts about 60 days.";
        setResult({ ok: done.check?.ok !== false, text: `LinkedIn ${label} is connected with every permission the Hub needs.${renewal}${done.check ? ` ${done.check.message}` : ""}` });
      },
      failure => setResult({ ok: false, text: failure instanceof SettingsApiError ? failure.message : "The connection could not be finished. Choose Connect LinkedIn again." }));
  }, [client, sent]);
  return <div className="page-shell">
    <h1>LinkedIn</h1>
    {!result && <Loading label="Finishing the LinkedIn connection" app="Hub" />}
    {result && <p role={result.ok ? "status" : "alert"} className={result.ok ? "admin-explanation" : "form-message form-error"}>{result.text}</p>}
    <p><a href="/admin/settings?technical=1#settings-social">Back to Settings → Social media</a></p>
  </div>;
}
