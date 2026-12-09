// The phone's own copy of a quote being typed (see lib/crm/quote-form-draft.ts), in localStorage: written on every
// change, readable with no signal, and still there after the browser reloads the tab. Client only.
//
// `base` is the quote's sent-at when the draft was typed. A draft typed before the quote last went out (from this
// phone, another one, or the office) is about a quote that no longer exists, so it is dropped rather than restored.
// `attempts` are Send presses that never reached the server, kept until they are reported (reportOfflineSends).
//
// Storage can be full, disabled or cleared at any moment: every call here fails quietly, and the server copy
// is the backstop.
import { OFFLINE_ATTEMPTS_MAX, parseQuoteFormDraft, type QuoteFormDraft } from "@/lib/crm/quote-form-draft";

type Stored = { draft: QuoteFormDraft | null; base: string | null; attempts: number[] };

const key = (quoteId: string) => `rcg.quoteDraft.${quoteId}`;

export function readLocalDraft(quoteId: string): Stored {
  const empty: Stored = { draft: null, base: null, attempts: [] };
  try {
    const raw = window.localStorage.getItem(key(quoteId));
    if (!raw) return empty;
    const v = JSON.parse(raw) as Partial<Stored>;
    return {
      draft: parseQuoteFormDraft(v.draft),
      base: typeof v.base === "string" ? v.base : null,
      attempts: Array.isArray(v.attempts) ? v.attempts.filter((n): n is number => typeof n === "number") : [],
    };
  } catch {
    return empty;
  }
}

export function writeLocalDraft(quoteId: string, patch: Partial<Stored>): void {
  try {
    const next = { ...readLocalDraft(quoteId), ...patch };
    if (!next.draft && next.attempts.length === 0) window.localStorage.removeItem(key(quoteId));
    else window.localStorage.setItem(key(quoteId), JSON.stringify(next));
  } catch {
    // Full or disabled: the server copy still has it.
  }
}

/** A Send press that never reached the server, to report when it next does. */
export function addLocalAttempt(quoteId: string, at: number): void {
  const { attempts } = readLocalDraft(quoteId);
  writeLocalDraft(quoteId, { attempts: [...attempts, at].slice(-OFFLINE_ATTEMPTS_MAX) });
}
