import { useEffect, useRef, useState, type FormEvent } from "react";
import { LoaderCircle, Phone, ShieldCheck } from "lucide-react";
import { Sheet } from "../billing/BillingUi";
// The sheet's styles live with Billing, which loads them lazily; the dialog is mounted on every page (Codex on #333).
import "../billing/billing.css";
import { appRequest } from "../lib/appSession";
import { setStepUpHandler } from "../lib/stepUp";

/**
 * Asks a password session for a text code before its first owner command (src/lib/stepUp.ts). Mounted once at the root; it opens
 * only when a command answers step_up_required, and the command is sent again once the code is confirmed. The confirmation
 * lasts the rest of the session.
 */
export function StepUpDialog() {
  const [open, setOpen] = useState(false);
  const [challengeId, setChallengeId] = useState("");
  const [phoneEnding, setPhoneEnding] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [remaining, setRemaining] = useState(0);
  const settle = useRef<((confirmed: boolean) => void) | null>(null);

  useEffect(() => {
    setStepUpHandler(() => new Promise<boolean>(resolve => {
      settle.current = resolve;
      setOpen(true); setChallengeId(""); setPhoneEnding(""); setCode(""); setMessage(""); setRemaining(0);
    }));
    return () => { setStepUpHandler(null); settle.current?.(false); settle.current = null; };
  }, []);
  useEffect(() => {
    if (remaining <= 0) return;
    const timeout = window.setTimeout(() => setRemaining(value => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timeout);
  }, [remaining]);

  function finish(confirmed: boolean) {
    settle.current?.(confirmed);
    settle.current = null;
    setOpen(false);
  }
  async function send() {
    setBusy(true); setMessage("");
    try {
      const result = await appRequest<{ challengeId: string; retryAfter: number; phoneEnding: string }>("auth/step-up/start", {});
      setChallengeId(result.challengeId); setPhoneEnding(result.phoneEnding); setCode(""); setRemaining(result.retryAfter);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The code could not be sent.");
    } finally { setBusy(false); }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!challengeId) { await send(); return; }
    setBusy(true); setMessage("");
    try {
      await appRequest("auth/step-up/verify", { challengeId, code });
      finish(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The code could not be checked.");
    } finally { setBusy(false); }
  }

  if (!open) return null;
  return <Sheet title="Confirm it's you" onClose={() => finish(false)} busy={busy}>
    <form className="step-up-form" onSubmit={submit}>
      <p><ShieldCheck size={16} aria-hidden="true" /> You signed in with your password. To make changes, confirm a text code once; it lasts until you sign out.</p>
      {challengeId
        ? <>
          <p role="status">We texted a code to your phone ending in {phoneEnding}.</p>
          <label htmlFor="step-up-code">Code</label>
          <input id="step-up-code" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric"
            autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} autoFocus required />
        </>
        : null}
      <button className="button button-primary" disabled={busy || (Boolean(challengeId) && code.length !== 6)}>
        {busy ? <LoaderCircle className="spin" size={17} aria-hidden="true" /> : <Phone size={17} aria-hidden="true" />}{challengeId ? "Confirm" : "Text me a code"}
      </button>
      {challengeId && <button type="button" className="button button-secondary" disabled={busy || remaining > 0} onClick={() => void send()}>
        {remaining > 0 ? `Send a new code in ${remaining}s` : "Send a new code"}</button>}
      {message && <p className="form-message" role="alert">{message}</p>}
    </form>
  </Sheet>;
}
