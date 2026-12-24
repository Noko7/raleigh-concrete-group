"use client";

import { useActionState } from "react";

import { saveQuoteFollowups } from "./actions";
import type { SaveState } from "./types";

const initial: SaveState = { ok: true };

// The owner's pause button for the automatic follow-up on sent quotes. `on` is null when it couldn't be read.
export function QuoteFollowupsForm({ on }: { on: boolean | null }) {
  const [state, formAction, pending] = useActionState(saveQuoteFollowups, initial);

  return (
    <form action={formAction} className="crm-card crm-settings">
      <h2 className="crm-card-title">Quote follow-ups</h2>
      {on === null ? (
        <p className="crm-auth-error">Couldn&apos;t check whether follow-ups are on. Refresh to try again.</p>
      ) : (
        <>
          <p className="crm-muted crm-sm">
            {on
              ? "On: customers who haven't answered a quote get one follow-up text, 12 hours after they open it or 48 hours after it's sent."
              : "Paused: no follow-up texts go to customers. When you turn them back on, unanswered quotes sent or opened in the last two weeks get theirs at the next run."}
          </p>
          <p className="crm-muted crm-sm">Reply alerts and your 48-hour reminders keep working either way.</p>
          <input type="hidden" name="quote_followups" value={on ? "off" : "on"} />

          {state.error && <p className="crm-auth-error">{state.error}</p>}

          <button type="submit" className={on ? "crm-btn crm-btn-ghost" : "crm-btn crm-btn-primary"} disabled={pending}>
            {pending ? "Saving…" : on ? "Pause follow-ups" : "Turn follow-ups back on"}
          </button>
        </>
      )}
    </form>
  );
}
