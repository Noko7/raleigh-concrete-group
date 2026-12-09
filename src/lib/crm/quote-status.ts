// Did the quote reach the customer? Read from the record rather than anyone's memory: the quote text's own log
// row (quote_messages, which the quiet-hours flush and retries keep up to date), and Send presses that didn't go
// (quote_send_refused, quote_send_unreached). The owner's job page states the answer in one line.
//
// Pure, so the job page and its tests (quote-status.test.ts) read the record the same way.
import { toE164 } from "./phone.ts";

// The texts that carry the quote's link: first send, a correction, another option.
export const QUOTE_TEXT_KINDS = new Set(["quote_ready", "quote_updated", "quote_option_added"]);

type MessageRow = {
  created_at: string;
  kind: string;
  role: string;
  to_phone: string | null;
  ok: boolean;
  detail: string | null;
  send_after?: string | null;
  sent_at?: string | null;
  cancelled_at?: string | null;
};

export type QuoteTextState =
  | { state: "none" }
  /** Handed to the text provider, which accepted it. */
  | { state: "texted"; at: string; to: string | null }
  /** Waiting for quiet hours to end (or for its next try). */
  | { state: "queued"; until: string; to: string | null }
  | { state: "failed"; at: string; to: string | null; detail: string | null }
  | { state: "cancelled"; at: string; to: string | null };

/**
 * The latest quote text to the customer's own number. Copies to their second number have rows of their own and
 * are skipped, so a copy that went through can't hide a failure to the customer. A row with no number counts.
 */
export function latestQuoteText(messages: MessageRow[], customerPhone: string | null): QuoteTextState {
  const own = customerPhone ? toE164(customerPhone) : null;
  const rows = messages
    .filter((m) => QUOTE_TEXT_KINDS.has(m.kind) && m.role === "customer")
    .filter((m) => !own || !m.to_phone || toE164(m.to_phone) === own)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const m = rows[0];
  if (!m) return { state: "none" };
  if (m.cancelled_at && !m.sent_at) return { state: "cancelled", at: m.cancelled_at, to: m.to_phone };
  if (m.send_after && !m.sent_at) return { state: "queued", until: m.send_after, to: m.to_phone };
  if (m.ok) return { state: "texted", at: m.sent_at ?? m.created_at, to: m.to_phone };
  return { state: "failed", at: m.created_at, to: m.to_phone, detail: m.detail };
}

type EventRow = { type: string; meta: Record<string, unknown> | null; created_at: string; actor: string | null };

export type UnsentPress = {
  /** When Send was pressed (for a no-signal press, the phone's own time, not when it was reported). */
  at: string;
  kind: "unreached" | "refused" | "error";
  reason: string | null;
  actor: string | null;
};

/**
 * The latest Send press that didn't go, newest first. Presses the duplicate guard stopped are left out: the
 * customer already had that quote, so nothing is missing. `after` limits it to presses after a time (ISO).
 */
export function lastUnsentPress(events: EventRow[], after: string | null = null): UnsentPress | null {
  const presses: UnsentPress[] = [];
  for (const e of events) {
    const m = e.meta ?? {};
    if (e.type === "quote_send_refused" && !m.duplicate) {
      presses.push({
        at: e.created_at,
        kind: m.error ? "error" : "refused",
        reason: typeof m.reason === "string" ? m.reason : null,
        actor: e.actor,
      });
    } else if (e.type === "quote_send_unreached") {
      const times = (Array.isArray(m.at) ? m.at : []).filter((v): v is string => typeof v === "string").sort();
      presses.push({ at: times.at(-1) ?? e.created_at, kind: "unreached", reason: null, actor: e.actor });
    }
  }
  const later = after ? presses.filter((p) => p.at > after) : presses;
  return later.sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
}
