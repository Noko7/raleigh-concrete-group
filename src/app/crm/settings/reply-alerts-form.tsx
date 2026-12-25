"use client";

import { useActionState } from "react";

import { saveReplyAlerts } from "./actions";
import type { SaveState } from "./types";

const initial: SaveState = { ok: true };

// The owner's pause button for the 🔔 REPLY texts. `on` is null when the setting couldn't be read.
export function ReplyAlertsForm({ on }: { on: boolean | null }) {
  const [state, formAction, pending] = useActionState(saveReplyAlerts, initial);

  return (
    <form action={formAction} className="crm-card crm-settings">
      <h2 className="crm-card-title">Customer reply alerts</h2>
      {on === null ? (
        <p className="crm-auth-error">Couldn&apos;t check whether reply alerts are on. Refresh to try again.</p>
      ) : (
        <>
          <p className="crm-muted crm-sm">
            {on
              ? "On: when a customer texts something that needs an answer, you and the job's contractor get a 🔔 REPLY text."
              : "Paused: nobody gets a 🔔 REPLY text when a customer texts back. Watch Quo for replies."}
          </p>
          <p className="crm-muted crm-sm">
            Everything else keeps working either way, including quote follow-ups and your reminder when nobody has answered in 48 hours.
          </p>
          <input type="hidden" name="reply_alerts" value={on ? "off" : "on"} />

          {state.error && <p className="crm-auth-error">{state.error}</p>}

          <button type="submit" className={on ? "crm-btn crm-btn-ghost" : "crm-btn crm-btn-primary"} disabled={pending}>
            {pending ? "Saving…" : on ? "Pause reply alerts" : "Turn reply alerts back on"}
          </button>
        </>
      )}
    </form>
  );
}
