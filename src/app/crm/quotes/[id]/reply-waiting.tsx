"use client";

import { useActionState } from "react";

import { dict, fill, tr, type Locale } from "@/lib/crm/i18n";
import { markReplyHandled } from "./reply-actions";
import type { ScheduleState } from "./types";

// A customer's text needs an answer. On the crew's job page and the owner's; gone once it's handled.
export function ReplyWaiting({ id, name, when, through, locale, office }: { id: string; name: string; when: string; through: string; locale: Locale; office?: boolean }) {
  const [state, action, pending] = useActionState<ScheduleState, FormData>(markReplyHandled, { ok: false });
  const t = dict(locale).contractorJob;
  return (
    <section className={office ? "jb-next jb-next-wait" : "js-card"}>
      <div>
        <h2 className={office ? "jb-next-title" : "js-title"}>{fill(t.replyTitle, { name })}</h2>
        <p className={office ? "jb-next-body" : "js-lead"}>{fill(t.replyLead, { when })}</p>
        {state.error && <p className={office ? "msg-cancel-err" : "js-err"}>{tr(locale, state.error)}</p>}
      </div>
      <form action={action}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="through" value={through} />
        <button type="submit" className={office ? "crm-btn crm-btn-primary jb-next-btn" : "js-confirm"} disabled={pending}>
          {pending ? t.schedSaving : t.replyHandled}
        </button>
      </form>
    </section>
  );
}
