"use client";

import { useActionState, useEffect, useState } from "react";

import { prettyYmd, ymdInDays } from "@/lib/crm/clock";
import { EXTEND_DAYS, EXTEND_MAX_DAYS, expiryYmd, extendedYmd, newExpiry } from "@/lib/crm/quote-expiry";
import { extendQuote } from "./expiry-actions";
import type { ScheduleState } from "./types";

// How long the customer has left, and more time if they need it. Owner only; the page shows it only while
// the quote is out and unanswered. Both dates are on screen before anything is saved.
export function ExtendQuote({ id, expiresAt }: { id: string; expiresAt: string }) {
  const [state, formAction, pending] = useActionState<ScheduleState, FormData>(extendQuote, { ok: false });
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<number | "date">(EXTEND_DAYS[0]);
  const [picked, setPicked] = useState("");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- close the form when the server action reports success
    if (state.ok) setOpen(false);
  }, [state]);

  const to = choice === "date" ? picked : extendedYmd(expiresAt, choice);
  const check = to ? newExpiry(expiresAt, to) : null;

  return (
    <div className="crm-card">
      <h2 className="crm-card-title">Quote expiration</h2>

      {!open ? (
        <>
          <p className="crm-sm">
            Good through <strong className="crm-link-strong">{prettyYmd(expiryYmd(expiresAt))}</strong>
          </p>
          <button
            type="button"
            className="crm-btn crm-btn-ghost"
            onClick={() => {
              setChoice(EXTEND_DAYS[0]);
              setPicked("");
              setOpen(true);
            }}
          >
            Extend quote
          </button>
        </>
      ) : (
        <form action={formAction} className="crm-editor">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="from" value={expiresAt} />
          <input type="hidden" name="to" value={to} />

          <div className="xq-choices" role="group" aria-label="Extend by">
            {EXTEND_DAYS.map((d) => (
              <button
                key={d}
                type="button"
                className={`crm-btn ${choice === d ? "crm-btn-primary" : "crm-btn-ghost"}`}
                aria-pressed={choice === d}
                onClick={() => setChoice(d)}
              >
                +{d} days
              </button>
            ))}
            <button
              type="button"
              className={`crm-btn ${choice === "date" ? "crm-btn-primary" : "crm-btn-ghost"}`}
              aria-pressed={choice === "date"}
              onClick={() => setChoice("date")}
            >
              Pick a date
            </button>
          </div>

          {choice === "date" && (
            <label className="crm-field">
              <span>New expiration date</span>
              <input
                type="date"
                className="crm-input"
                min={extendedYmd(expiresAt, 1)}
                max={ymdInDays(EXTEND_MAX_DAYS)}
                value={picked}
                onChange={(e) => setPicked(e.target.value)}
                required
              />
            </label>
          )}

          <dl className="xq-dates" aria-live="polite">
            <div>
              <dt>Current</dt>
              <dd>{prettyYmd(expiryYmd(expiresAt))}</dd>
            </div>
            <div>
              <dt>New</dt>
              <dd>{check?.ok ? <strong>{prettyYmd(to)}</strong> : "Pick a date"}</dd>
            </div>
          </dl>
          {check && !check.ok && <p className="crm-auth-error">{check.error}</p>}
          <p className="crm-muted crm-sm">Only this job changes. The quote isn&apos;t re-sent and the customer isn&apos;t texted.</p>

          <div className="crm-editor-foot">
            <button type="submit" className="crm-btn crm-btn-primary" disabled={pending || !check?.ok}>
              {pending ? "Saving…" : "Save new date"}
            </button>
            <button type="button" className="crm-btn crm-btn-ghost" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {state.error && open && <p className="crm-auth-error">{state.error}</p>}
      {state.ok && state.message && !open && <p className="crm-muted crm-sm">{state.message}</p>}
    </div>
  );
}
