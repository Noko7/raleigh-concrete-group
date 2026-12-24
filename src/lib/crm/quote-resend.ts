// What a changed quote going out again restarts: the 48h wait and the expiry, both counted from the new text. Pure
// (saveQuote and addQuoteOption apply it, quo-core.test.ts checks it).
//
// Never quote_followup_sent_at: a customer gets one follow-up per quote request, however often the price changes.
// Only a retracted quote (wipeQuote) starts over.
import { QUOTE_TTL_DAYS } from "./constants.ts";

export function resendStamps(at: Date = new Date()): { quote_sent_at: string; quote_expires_at: string } {
  return {
    quote_sent_at: at.toISOString(),
    quote_expires_at: new Date(at.getTime() + QUOTE_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString(),
  };
}
