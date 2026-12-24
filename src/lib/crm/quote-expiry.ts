// Extending a sent quote's expiration by hand. Pure (extendQuote applies it, the job page previews it,
// quote-expiry.test.ts checks it), so the dates shown before saving are the ones saved.
//
// Worked in Raleigh days: "good through Jan 30" means all of Jan 30, so an extended quote runs out at the
// very end of the day shown.
import { endOfDay, todayYmd, ymdInDays } from "./clock.ts";

export const EXTEND_DAYS = [7, 14, 30] as const;

// A typo guard on the picked date (2206 for 2026), not a pricing rule.
export const EXTEND_MAX_DAYS = 365;

type ExtendState = {
  status: string;
  customer_response: string | null;
  quote_sent_at: string | null;
  quote_expires_at: string | null;
  archived_at?: string | null;
};

/** The Raleigh day an expiration falls on. */
export function expiryYmd(expiresAt: string): string {
  return todayYmd(new Date(expiresAt));
}

/** The day `days` after the current expiration, not after today. */
export function extendedYmd(expiresAt: string, days: number): string {
  return ymdInDays(days, new Date(expiresAt));
}

/** Why this quote can't be extended, or null if it can: sent, unanswered, still open, and with a date to move. */
export function extendRefusal(q: ExtendState): string | null {
  if (q.customer_response === "accepted") return "The customer already approved this quote, so there's nothing to extend.";
  if (q.customer_response === "declined") return "The customer declined this quote. Send it again instead of extending it.";
  if (!q.quote_sent_at) return "This quote hasn't been sent yet.";
  if (q.status === "lost") return "This job is marked Lost. Send the quote again to reopen it.";
  if (q.status !== "quoted" || q.archived_at) return "Only a quote that's waiting on the customer can be extended.";
  if (!q.quote_expires_at) return "This quote has no expiration date, so it doesn't need extending.";
  return null;
}

/** The new expiration instant for a chosen day, or why that day won't do. */
export function newExpiry(
  expiresAt: string,
  ymd: string,
  at?: Date,
): { ok: true; expiresAt: string } | { ok: false; error: string } {
  const real = /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? new Date(`${ymd}T00:00:00Z`) : null;
  // Feb 31 parses, as March 3.
  if (!real || Number.isNaN(real.getTime()) || real.toISOString().slice(0, 10) !== ymd) {
    return { ok: false, error: "Pick a new expiration date." };
  }
  if (ymd <= expiryYmd(expiresAt)) return { ok: false, error: "Pick a day after the current expiration date." };
  if (ymd < todayYmd(at)) return { ok: false, error: "That day has already passed." };
  if (ymd > ymdInDays(EXTEND_MAX_DAYS, at)) return { ok: false, error: "Pick a day within the next year." };
  return { ok: true, expiresAt: endOfDay(ymd).toISOString() };
}
