"use server";

import { getSession } from "@/lib/crm/auth";
import {
  addEvent,
  deleteQuoteFormDrafts,
  getOwnQuoteFormDraft,
  getQuote,
  putQuoteFormDraft,
} from "@/lib/crm/queries";
import { isBlankDraft, parseOfflineAttempts, parseQuoteFormDraft, sameDraftContent } from "@/lib/crm/quote-form-draft";

export type DraftSyncResult = {
  ok: boolean;
  /** The quote has already gone out: nothing was stored, and the phone should stop keeping a server copy. */
  sent?: boolean;
  error?: string;
};

/**
 * Keep the server's copy of a quote being typed (quote_form_drafts), called by the quote form a couple of seconds
 * after typing stops. `raw` null means "nothing left to keep" (cleared, or back to what is saved on the job) and
 * deletes the copy. Only for a quote that hasn't gone out: a correction to a sent quote is kept on the phone, so a
 * leftover server copy can never be mistaken for the quote the customer holds.
 *
 * Anyone who can load the job may keep a draft of it (getQuote is RLS-scoped). Each writer has their own row, so
 * the office and the crew never overwrite each other. A copy typed earlier than the stored one is ignored, so two
 * tabs can't wind a draft backwards.
 */
export async function autosaveQuoteDraft(id: string, raw: unknown): Promise<DraftSyncResult> {
  const session = await getSession();
  if (!session) return { ok: false, error: "Your session expired. Please sign in again." };
  if (typeof id !== "string" || !id) return { ok: false, error: "Missing quote id." };
  const quote = await getQuote(session, id);
  if (!quote) return { ok: false, error: "You don't have access to this job." };

  const staffId = session.staff.id;
  if (quote.quote_sent_at) {
    await deleteQuoteFormDrafts(id, staffId);
    return { ok: true, sent: true };
  }

  if (raw === null) {
    await deleteQuoteFormDrafts(id, staffId);
    return { ok: true };
  }
  const draft = parseQuoteFormDraft(raw);
  if (!draft) return { ok: false, error: "Could not read the quote you're typing." };
  if (isBlankDraft(draft)) {
    await deleteQuoteFormDrafts(id, staffId);
    return { ok: true };
  }

  const stored = await getOwnQuoteFormDraft(id, staffId);
  if (stored && (stored.draft.editedAt > draft.editedAt || sameDraftContent(stored.draft, draft))) return { ok: true };

  return (await putQuoteFormDraft(id, staffId, draft))
    ? { ok: true }
    : { ok: false, error: "Could not save the quote you're typing to the office." };
}

/**
 * Send pressed with no signal can't be logged when it happens: the phone keeps the times and reports them here the
 * next time it reaches the server, so the job's history shows "tried to send at 2:40 PM, it never reached us"
 * rather than nothing. One event per report. Nothing is texted; the quote's own state is untouched.
 */
export async function reportOfflineSends(id: string, times: unknown): Promise<{ ok: boolean }> {
  const session = await getSession();
  if (!session || typeof id !== "string" || !id) return { ok: false };
  const quote = await getQuote(session, id);
  if (!quote) return { ok: false };
  const at = parseOfflineAttempts(times);
  // Nothing worth logging: still "reported", so the phone stops resending junk.
  if (at.length === 0) return { ok: true };
  await addEvent(session, id, "quote_send_unreached", { at, count: at.length });
  return { ok: true };
}
