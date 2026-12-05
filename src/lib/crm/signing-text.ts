// Whether the customer has their signing link by text, for the Signing panel once the contractor has signed. Pure,
// so it's unit-tested (signing-text.test.ts).
//
// The message log is the truth when it has this send's text: a customer text raised in quiet hours (7pm-8am) is
// held on the queue and goes out in the morning, so "not sent yet" is not "failed". `customer_texted_at` on the
// signing record is the fallback when there's no row to read (an older send, or the log couldn't be read).

/** The `kind` the customer's signing-link text is logged under. */
export const CUSTOMER_SIGN_TEXT_KIND = "agreement_sign_customer";

/** The log row of the customer's signing-link text: the fields this needs from QuoteMessage. */
export type LinkTextRow = {
  ok: boolean;
  send_after?: string | null;
  sent_at?: string | null;
  cancelled_at?: string | null;
  attempts?: number | null;
};

export type LinkTextState =
  /** Delivered to the SMS provider. */
  | { state: "texted" }
  /** On the queue, going out at `sendAfter`. `quietHours` is false for a failed send waiting to be retried. */
  | { state: "queued"; sendAfter: string; quietHours: boolean }
  /** Not texted: no phone, the text failed, or staff called it back. */
  | { state: "not_texted" };

export function customerLinkText(textedAt: string | null, row: LinkTextRow | null): LinkTextState {
  if (!row) return textedAt ? { state: "texted" } : { state: "not_texted" };
  if (row.ok) return { state: "texted" };
  // Held: waiting for its time, or due and not yet flushed. A claimed row (sent_at set) is with the provider or
  // finished; until `ok` is written back it reads as not texted, the cautious side (the owner may send it by hand).
  if (row.send_after && !row.sent_at && !row.cancelled_at) {
    return { state: "queued", sendAfter: row.send_after, quietHours: !(row.attempts && row.attempts > 0) };
  }
  return { state: "not_texted" };
}
