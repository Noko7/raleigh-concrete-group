"use server";

import { revalidatePath } from "next/cache";

import { getSession } from "@/lib/crm/auth";
import { prettyYmd } from "@/lib/crm/clock";
import { addEvent, extendQuoteExpiry, getQuote } from "@/lib/crm/queries";
import { expiryYmd, extendRefusal, newExpiry } from "@/lib/crm/quote-expiry";
import type { ScheduleState } from "./types";

/**
 * Give one customer longer to decide. Moves this job's expiration and logs it, nothing else: the quote is
 * not re-sent, and no text goes out. Owner only.
 */
export async function extendQuote(_prev: ScheduleState, formData: FormData): Promise<ScheduleState> {
  const session = await getSession();
  if (!session) return { ok: false, error: "Your session expired. Please sign in again." };
  if (session.staff.role !== "owner") return { ok: false, error: "Only the owner can extend a quote." };

  const id = String(formData.get("id") ?? "");
  if (!id) return { ok: false, error: "Missing job id." };
  const current = await getQuote(session, id);
  if (!current) return { ok: false, error: "You don't have access to this job." };

  const refusal = extendRefusal(current);
  const from = current.quote_expires_at;
  if (refusal || !from) return { ok: false, error: refusal ?? "This quote has no expiration date." };

  const changed = "This quote changed while you were looking at it. Reload the page and check it before extending.";
  // The date the owner was shown as current: a stale tab must not move a different one.
  if (String(formData.get("from") ?? "") !== from) return { ok: false, error: changed };

  const next = newExpiry(from, String(formData.get("to") ?? ""));
  if (!next.ok) return { ok: false, error: next.error };

  const saved = await extendQuoteExpiry(session, id, from, next.expiresAt);
  if (!saved.ok) return { ok: false, error: saved.unmatched ? changed : "Could not extend the quote. Please try again." };

  const logged = await addEvent(session, id, "quote_extended", { from, to: next.expiresAt });

  revalidatePath(`/crm/quotes/${id}`);
  revalidatePath("/crm");
  return {
    ok: true,
    message: `Quote is now good through ${prettyYmd(expiryYmd(next.expiresAt))}. The customer wasn't texted.${
      logged ? "" : " The change saved, but it could not be added to the activity log."
    }`,
  };
}
