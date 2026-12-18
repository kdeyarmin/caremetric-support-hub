import { useCallback, useEffect, useRef, useState } from "react";
import { LockKeyhole, RefreshCw } from "lucide-react";
import { Loading, ReadFailure } from "./AdminReads";
import { useAdminRead } from "./useAdminRead";
import { SettingsApiError } from "./settingsClient";
import { microsoftAdsClient } from "./microsoftAdsClient";
import type { MicrosoftAdsClient } from "./microsoftAdsClient";

const when = (value: string | null) => value ? new Date(value).toLocaleString() : null;

/**
 * Microsoft Advertising reporting, connected by signing in (server/marketing/microsoft-connection.mjs): the developer token is pasted
 * once, then Connect opens Microsoft's sign-in and its callback page finishes the connection. The Hub renews the sign-in on its own.
 */
export function MicrosoftAdsConnection({ client = microsoftAdsClient, go = (url: string) => window.location.assign(url) }: { client?: MicrosoftAdsClient; go?: (url: string) => void }) {
  const [refresh, setRefresh] = useState(0);
  const read = useCallback((signal: AbortSignal) => { void refresh; return client.status(signal); }, [client, refresh]);
  const state = useAdminRead(read);
  const [developerToken, setDeveloperToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  async function connect() {
    setBusy(true); setNotice(null);
    try { const { url } = await client.start(developerToken.trim()); setDeveloperToken(""); go(url); }
    catch (error) { setNotice({ ok: false, text: error instanceof SettingsApiError ? error.message : "The sign-in could not start. Try again." }); setBusy(false); }
  }
  async function disconnect() {
    setBusy(true); setNotice(null);
    try { await client.disconnect(); setNotice({ ok: true, text: "Disconnected. The reports stop reading Microsoft Advertising until you connect again." }); setRefresh(value => value + 1); }
    catch (error) { setNotice({ ok: false, text: error instanceof SettingsApiError ? error.message : "Could not disconnect. Try again." }); }
    finally { setBusy(false); }
  }
  return <form className="social-connection-card" aria-label="Microsoft Advertising connection" autoComplete="off" data-lpignore="true" data-1p-ignore="true"
    onSubmit={event => { event.preventDefault(); void connect(); }}>
    <div className="social-connection-heading"><div><h3>Microsoft Advertising · reporting</h3>
      <p className="muted">{state.status === "ready" ? state.data.connected ? `Connected ${when(state.data.connectedAt) ?? ""}${state.data.rotatedAt ? ` · renewed ${when(state.data.rotatedAt)}` : ""}` : "Not connected" : "Checking…"}</p></div>
      <button type="button" className="button button-secondary button-small" onClick={() => setRefresh(value => value + 1)} disabled={state.status === "loading"}><RefreshCw size={14} aria-hidden="true" /> Refresh</button></div>
    <p><LockKeyhole size={16} aria-hidden="true" /> Lets the marketing reports read the Intel ad account (189422935). Read only: nothing is changed in Microsoft Advertising. The Hub encrypts the developer token and renews the sign-in on its own.</p>
    {state.status === "loading" && <Loading label="Loading Microsoft Advertising" app="Hub" />}
    {state.status === "error" && <ReadFailure error={state.error} retry={() => setRefresh(value => value + 1)} />}
    {state.status === "ready" && <>
      {!state.data.available && <p role="status" className="admin-explanation">Secure credential storage is not enabled yet. Contact the Hub administrator.</p>}
      <ol className="muted">
        <li>In Microsoft Entra → App registrations, register an app (accounts in any organizational directory and personal Microsoft accounts). Under <strong>Authentication</strong>, add the platform <strong>Mobile and desktop applications</strong> with this redirect address: <code>{state.data.redirectUri}</code>. (A <strong>Web</strong> platform also works, with a client secret in <code>HUB_MSADS_CLIENT_SECRET</code>{state.data.clientSecret ? ", which is set" : ""}.)</li>
        <li>Copy its Application (client) ID into <strong>Microsoft Advertising app client ID</strong> below{state.data.clientId ? " (saved)" : ""}. Customer ID: {state.data.customerId ?? "not set"}.</li>
        <li>In the <a href="https://developers.ads.microsoft.com/Account" target="_blank" rel="noreferrer">Microsoft Advertising Developer Portal</a>, request or copy your developer token and paste it here.</li>
        <li>Choose <strong>Connect</strong> and sign in with the account that manages the Intel ad account.</li>
      </ol>
      <div className="social-connection-field">
        <label htmlFor="microsoft-ads-developer-token">Developer token</label>
        <input id="microsoft-ads-developer-token" name="integration_microsoft_developer_token" type="password" autoComplete="new-password" autoCapitalize="none" spellCheck={false}
          data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other" maxLength={4096} value={developerToken}
          disabled={busy || !state.data.available} placeholder={state.data.connected ? "Saved — leave blank to keep" : "Paste the developer token"}
          aria-describedby="microsoft-ads-developer-token-help" onChange={event => setDeveloperToken(event.target.value)} />
        <small id="microsoft-ads-developer-token-help" className="muted">From the Developer Portal, not your password. {state.data.connected ? "A token is saved; its value stays hidden." : ""}</small>
      </div>
      {notice && <p role={notice.ok ? "status" : "alert"} className={notice.ok ? "admin-explanation" : "form-message form-error"}>{notice.text}</p>}
      <div className="button-row">
        <button className="button button-primary" type="submit" disabled={busy || !state.data.available || !state.data.clientId || (!state.data.connected && !developerToken.trim())}>
          {busy ? "Working…" : state.data.connected ? "Reconnect" : "Connect"}</button>
        {state.data.connected && <button className="button button-secondary" type="button" disabled={busy} onClick={() => void disconnect()}>Disconnect</button>}
      </div>
    </>}
  </form>;
}

/** Where Microsoft sends the owner back: the code and state go to the Hub, and the address loses them at once. */
export function MicrosoftAdsCallback({ client = microsoftAdsClient, search = window.location.search }: { client?: MicrosoftAdsClient; search?: string }) {
  // Read once from the address Microsoft sent the owner back to: a cancelled or broken sign-in is answered at once, without a request.
  const [sent] = useState(() => {
    const params = new URLSearchParams(search);
    const code = params.get("code"), state = params.get("state"), error = params.get("error");
    return error || !code || !state ? { code: null, state: null, failure: error === "access_denied" ? "The sign-in was cancelled. Nothing was changed." : "Microsoft did not send a sign-in code. Choose Connect again." }
      : { code, state, failure: null };
  });
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(sent.failure ? { ok: false, text: sent.failure } : null);
  const finished = useRef(false);
  useEffect(() => {
    // The address loses the code and state at once. The code can be redeemed only once, and the first answer spends the state cookie.
    window.history.replaceState(null, "", window.location.pathname);
    if (finished.current || !sent.code || !sent.state) return;
    finished.current = true;
    client.finish(sent.code, sent.state).then(
      () => setResult({ ok: true, text: "Microsoft Advertising is connected. The next marketing report reads the Intel ad account; select Recheck reporting to read it now." }),
      failure => setResult({ ok: false, text: failure instanceof SettingsApiError ? failure.message : "The connection could not be finished. Choose Connect again." }));
  }, [client, sent]);
  return <div className="page-shell">
    <h1>Microsoft Advertising</h1>
    {!result && <Loading label="Finishing the Microsoft Advertising connection" app="Hub" />}
    {result && <p role={result.ok ? "status" : "alert"} className={result.ok ? "admin-explanation" : "form-message form-error"}>{result.text}</p>}
    <p><a href="/admin/settings#settings-ads">Back to Settings → Paid ads</a></p>
  </div>;
}
