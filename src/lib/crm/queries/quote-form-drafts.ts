// Server-only: quotes being typed and not yet sent (quote_form_drafts; see quote-form-draft.ts). Re-exported from
// ../queries.ts.
//
// Writes go through the service role (the table has no write policy), so every caller first checks the writer
// can load the job (getQuote with their session). The owner reads every draft through RLS; a contractor reads
// only their own, through the server.
import { parseQuoteFormDraft, type QuoteFormDraft } from "../quote-form-draft";
import { pgAdmin, pgUser } from "../rest";
import type { Session } from "../types";

const UUID_RE = /^[0-9a-fA-F-]{36}$/;

export type StoredQuoteFormDraft = {
  quote_id: string;
  staff_id: string;
  draft: QuoteFormDraft;
  updated_at: string;
};

type Row = { quote_id: string; staff_id: string; payload: unknown; updated_at: string };

// Rows that no longer parse (an older shape) are skipped rather than shown half-read.
const toStored = (rows: Row[]): StoredQuoteFormDraft[] =>
  rows.flatMap((r) => {
    const draft = parseQuoteFormDraft(r.payload);
    return draft ? [{ quote_id: r.quote_id, staff_id: r.staff_id, draft, updated_at: r.updated_at }] : [];
  });

/** One writer's draft on one job. Caller has checked the writer can load the job. Null when none, or unreadable. */
export async function getOwnQuoteFormDraft(quoteId: string, staffId: string): Promise<StoredQuoteFormDraft | null> {
  if (!UUID_RE.test(quoteId) || !UUID_RE.test(staffId)) return null;
  try {
    const res = await pgAdmin(
      `quote_form_drafts?quote_id=eq.${quoteId}&staff_id=eq.${staffId}&select=quote_id,staff_id,payload,updated_at&limit=1`,
    );
    if (!res.ok) return null;
    return toStored((await res.json()) as Row[])[0] ?? null;
  } catch {
    return null;
  }
}

/** Every draft on a job, newest first, for the owner's job page. Empty for anyone else (RLS), or on failure. */
export async function listQuoteFormDrafts(session: Session, quoteId: string): Promise<StoredQuoteFormDraft[]> {
  if (session.staff.role !== "owner" || !UUID_RE.test(quoteId)) return [];
  try {
    const res = await pgUser(
      `quote_form_drafts?quote_id=eq.${quoteId}&select=quote_id,staff_id,payload,updated_at&order=updated_at.desc`,
      session.accessToken,
    );
    if (!res.ok) return [];
    return toStored((await res.json()) as Row[]);
  } catch {
    return [];
  }
}

/** Store (or replace) a writer's draft. Caller has checked access and parsed the draft. True when stored. */
export async function putQuoteFormDraft(quoteId: string, staffId: string, draft: QuoteFormDraft): Promise<boolean> {
  if (!UUID_RE.test(quoteId) || !UUID_RE.test(staffId)) return false;
  const res = await pgAdmin("quote_form_drafts?on_conflict=quote_id,staff_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      quote_id: quoteId,
      staff_id: staffId,
      payload: draft,
      updated_at: new Date().toISOString(),
    }),
  }).catch(() => null);
  return Boolean(res?.ok);
}

/**
 * Forget drafts on a job: one writer's (staffId), or everyone's (null) once the quote has gone out and every
 * draft of it is superseded. Caller has checked access. Never throws: a leftover draft is shown, not acted on.
 */
export async function deleteQuoteFormDrafts(quoteId: string, staffId: string | null): Promise<void> {
  if (!UUID_RE.test(quoteId) || (staffId !== null && !UUID_RE.test(staffId))) return;
  await pgAdmin(`quote_form_drafts?quote_id=eq.${quoteId}${staffId ? `&staff_id=eq.${staffId}` : ""}`, {
    method: "DELETE",
    headers: { Prefer: "return=minimal" },
  }).catch(() => {});
}
