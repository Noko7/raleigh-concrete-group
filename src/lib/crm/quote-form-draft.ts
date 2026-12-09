// A quote someone is typing and hasn't sent: the form exactly as it stands (price, the six sections, line items,
// options), so a dropped signal, a reloaded tab or a dead phone doesn't cost the crew the quote they wrote in the
// customer's driveway. Kept twice: on the phone (localStorage, on every keystroke, works with no signal) and on
// the server (quote_form_drafts, a couple of seconds after typing stops, and the copy the office sees).
//
// Pure (no network, no DOM), so the phone, the server and the office page read a draft the same way, and the
// parsing is tested (quote-form-draft.test.ts). Whatever arrives is treated as untrusted: the server stores only
// what parseQuoteFormDraft gives back. A draft is never the quote: nothing here reaches the customer until the
// writer presses Send, which goes through saveQuote and all of its checks.
import {
  MAX_QUOTE_OPTIONS,
  MAX_QUOTE_PACKAGES,
  OPTION_DESC_MAX,
  OPTION_TITLE_MAX,
  PACKAGE_DESC_MAX,
  PACKAGE_TITLE_MAX,
  QUOTE_SECTION_FIELDS,
  type QuoteSectionField,
} from "./constants.ts";

export const QUOTE_FORM_DRAFT_VERSION = 1;

// Typed text is kept as text: while typing, "" and "0" differ, as in the editors.
export type DraftLine = { id?: string; title: string; description: string; amount: string; required: boolean };
export type DraftOption = { id?: string; title: string; description: string; amount: string; recommended: boolean };

export type QuoteFormDraft = {
  v: typeof QUOTE_FORM_DRAFT_VERSION;
  /** When it was last typed in, ms since the epoch, on the writer's phone. Orders two copies of one draft. */
  editedAt: number;
  price: string;
  /** The free-text summary, only on quotes written before the sections. */
  what: string;
  sections: Record<QuoteSectionField, string>;
  rows: DraftLine[];
  pkgRows: DraftOption[];
};

// Caps match what saveQuote keeps, so restoring a draft never puts back more than a send could store.
const PRICE_MAX = 20;
const SUMMARY_MAX = 4000;
const SECTION_MAX = 2000;
const DURATION_MAX = 200;
const ID_RE = /^[0-9a-fA-F-]{36}$/;
// A day of slack for a phone clock that runs fast; anything further ahead is a bad clock, not a time.
const FUTURE_SLACK_MS = 24 * 60 * 60 * 1000;

const text = (v: unknown, max: number): string => (typeof v === "string" ? Array.from(v).slice(0, max).join("") : "");
const bool = (v: unknown): boolean => v === true;
const id = (v: unknown): string | undefined => (typeof v === "string" && ID_RE.test(v) ? v : undefined);
const record = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/**
 * A draft from the phone, checked and capped; null when it isn't one. Unknown keys are dropped, strings are cut to
 * the editors' limits, extra rows are dropped, and ids that aren't uuids are forgotten (the row then saves as new).
 * `now` bounds editedAt so a wrong phone clock can't make an old copy look newest forever.
 */
export function parseQuoteFormDraft(raw: unknown, now: number = Date.now()): QuoteFormDraft | null {
  const r = record(raw);
  if (!r || r.v !== QUOTE_FORM_DRAFT_VERSION) return null;
  const editedAt = typeof r.editedAt === "number" && Number.isFinite(r.editedAt) && r.editedAt > 0 ? r.editedAt : 0;
  if (!editedAt) return null;

  const s = record(r.sections) ?? {};
  const sections = Object.fromEntries(
    QUOTE_SECTION_FIELDS.map((f) => [f, text(s[f], f === "estimated_duration" ? DURATION_MAX : SECTION_MAX)]),
  ) as Record<QuoteSectionField, string>;

  const rows: DraftLine[] = (Array.isArray(r.rows) ? r.rows : [])
    .map(record)
    .filter((x): x is Record<string, unknown> => x !== null)
    .slice(0, MAX_QUOTE_OPTIONS)
    .map((x) => ({
      ...(id(x.id) ? { id: id(x.id) } : {}),
      title: text(x.title, OPTION_TITLE_MAX),
      description: text(x.description, OPTION_DESC_MAX),
      amount: text(x.amount, PRICE_MAX),
      required: bool(x.required),
    }));

  const pkgRows: DraftOption[] = (Array.isArray(r.pkgRows) ? r.pkgRows : [])
    .map(record)
    .filter((x): x is Record<string, unknown> => x !== null)
    .slice(0, MAX_QUOTE_PACKAGES)
    .map((x) => ({
      ...(id(x.id) ? { id: id(x.id) } : {}),
      title: text(x.title, PACKAGE_TITLE_MAX),
      description: text(x.description, PACKAGE_DESC_MAX),
      amount: text(x.amount, PRICE_MAX),
      recommended: bool(x.recommended),
    }));

  return {
    v: QUOTE_FORM_DRAFT_VERSION,
    editedAt: Math.min(editedAt, now + FUTURE_SLACK_MS),
    price: text(r.price, PRICE_MAX),
    what: text(r.what, SUMMARY_MAX),
    sections,
    rows,
    pkgRows,
  };
}

/** Nothing typed: not worth keeping, and an empty copy must not replace a full one. */
export function isBlankDraft(d: QuoteFormDraft): boolean {
  const blank = (s: string) => s.trim() === "";
  return (
    blank(d.price) &&
    blank(d.what) &&
    QUOTE_SECTION_FIELDS.every((f) => blank(d.sections[f])) &&
    d.rows.every((x) => blank(x.title) && blank(x.description) && blank(x.amount)) &&
    d.pkgRows.every((x) => blank(x.title) && blank(x.description) && blank(x.amount))
  );
}

/** The same quote as typed? editedAt is ignored: a copy that only differs in when is the same draft. */
export function sameDraftContent(a: QuoteFormDraft, b: QuoteFormDraft): boolean {
  // Field by field in a fixed order: the form builds its copy from state and the server from a parse, so the two
  // objects' key order can differ.
  const canon = (d: QuoteFormDraft) =>
    JSON.stringify([
      d.price,
      d.what,
      QUOTE_SECTION_FIELDS.map((f) => d.sections[f] ?? ""),
      d.rows.map((r) => [r.id ?? null, r.title, r.description, r.amount, r.required]),
      d.pkgRows.map((r) => [r.id ?? null, r.title, r.description, r.amount, r.recommended]),
    ]);
  return canon(a) === canon(b);
}

/** Of two copies of a draft (phone and server), the one typed last; either may be missing. */
export function newerDraft(a: QuoteFormDraft | null, b: QuoteFormDraft | null): QuoteFormDraft | null {
  if (!a) return b;
  if (!b) return a;
  return b.editedAt > a.editedAt ? b : a;
}

const amountOf = (s: string): number => {
  const n = Number(s.trim());
  return s.trim() !== "" && Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * What the office is told about a draft: the price as it would go out (options: the recommended or first one,
 * plus line items; line items alone: their sum; else the typed price), and how far along it is. Null price when
 * nothing is priced yet.
 */
export function draftSummary(d: QuoteFormDraft): { price: number | null; sectionsDone: number; sectionsTotal: number } {
  const lines = d.rows.reduce((sum, r) => sum + amountOf(r.amount), 0);
  const priced = d.pkgRows.filter((p) => amountOf(p.amount) > 0);
  const lead = priced.length > 1 ? (priced.find((p) => p.recommended) ?? priced[0]) : null;
  const derived = lead || d.rows.some((r) => amountOf(r.amount) > 0);
  const raw = derived ? (lead ? amountOf(lead.amount) : 0) + lines : amountOf(d.price);
  return {
    price: raw > 0 ? Math.round(raw * 100) / 100 : null,
    sectionsDone: QUOTE_SECTION_FIELDS.filter((f) => d.sections[f].trim() !== "").length,
    sectionsTotal: QUOTE_SECTION_FIELDS.length,
  };
}

// ── Send presses that never reached the server ─────────────────────────────
// Pressing Send with no signal can't be logged when it happens. The phone keeps the times and reports them the
// next time it reaches the server, so the office sees "tried to send at 2:40 PM, no signal".

export const OFFLINE_ATTEMPTS_MAX = 10;
// Older than this and the report is history nobody will act on; the sent quote (or its absence) says the rest.
const OFFLINE_ATTEMPT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/** Times (ISO) from the phone, checked: real times, not in the future, not ancient, sorted, deduplicated, capped. */
export function parseOfflineAttempts(raw: unknown, now: number = Date.now()): string[] {
  if (!Array.isArray(raw)) return [];
  const ms = raw
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v))
    .filter((v) => v <= now + 5 * 60 * 1000 && v >= now - OFFLINE_ATTEMPT_MAX_AGE_MS)
    .map((v) => Math.round(v / 1000) * 1000);
  return [...new Set(ms)]
    .sort((a, b) => a - b)
    .slice(-OFFLINE_ATTEMPTS_MAX)
    .map((v) => new Date(v).toISOString());
}
