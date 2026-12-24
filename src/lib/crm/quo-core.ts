// Customers texting back about a quote, the parts that need no network: checking a webhook really came from Quo,
// reading it, matching the sender to a quote, deciding whether the owner is alerted, and deciding which 48h
// follow-ups go out. Database and Quo calls are passed in (quo-replies.ts). Tested in quo-core.test.ts.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { toE164 } from "./phone.ts";

// ── Webhook signature ───────────────────────────────────────────────────────

const TOLERANCE_SECONDS = 300;

function quoKey(secret: string): Buffer {
  return Buffer.from(secret.trim().replace(/^whsec_/, ""), "base64");
}

const sign = (key: Buffer, id: string, ts: string, rawBody: string) =>
  createHmac("sha256", key).update(`${id}.${ts}.${rawBody}`).digest("base64");

/**
 * Quo signs each webhook (API version 2026-03-30) with base64 HMAC-SHA256 over "{id}.{timestamp}.{raw body}", keyed
 * with the base64-decoded secret after "whsec_". The header lists one or more space-separated "v1,<signature>"
 * entries (two while a secret is being rotated); any one matching is enough. The old openphone-signature format is
 * not accepted.
 */
export function verifyQuoSignature(input: {
  secret: string;
  rawBody: string;
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  nowSeconds: number;
}): { ok: true } | { ok: false; reason: string } {
  const key = quoKey(input.secret);
  if (key.length === 0) return { ok: false, reason: "no secret configured" };
  const { id, timestamp } = input;
  if (!id || !timestamp || !input.signature || !/^\d{1,12}$/.test(timestamp)) return { ok: false, reason: "malformed headers" };
  const ts = Number(timestamp);
  if (ts < input.nowSeconds - TOLERANCE_SECONDS) return { ok: false, reason: "too old" };
  if (ts > input.nowSeconds + TOLERANCE_SECONDS) return { ok: false, reason: "in the future" };
  const expected = Buffer.from(sign(key, id, timestamp, input.rawBody), "utf8");
  const good = input.signature.split(" ").some((entry) => {
    if (!entry.startsWith("v1,")) return false;
    const given = Buffer.from(entry.slice(3), "utf8");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  return good ? { ok: true } : { ok: false, reason: "bad signature" };
}

/** For tests and local tools: the webhook-signature header Quo would send. */
export function signQuo(secret: string, id: string, ts: number, rawBody: string): string {
  return `v1,${sign(quoKey(secret), id, String(ts), rawBody)}`;
}

// ── Reading a webhook ───────────────────────────────────────────────────────

const str = (x: unknown) => (typeof x === "string" && x ? x : null);
const obj = (x: unknown) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});

export type ParsedQuoEvent =
  | { kind: "ignored" }
  // A message.received without a message id: not the documented shape, so refuse it where Quo's delivery log shows it.
  | { kind: "malformed" }
  // `from` is null when the webhook didn't carry a usable number: look the message up by its id.
  | { kind: "message"; id: string; from: string | null; text: string | null };

/**
 * message.received: the message is data.resource (id, text, direction) and the sender is
 * data.context.senderIdentifier, "usually" an E.164 number per Quo's docs.
 */
export function parseQuoEvent(raw: unknown): ParsedQuoEvent {
  const body = obj(raw);
  if (body.type !== "message.received") return { kind: "ignored" };
  const data = obj(body.data);
  const resource = obj(data.resource);
  if (resource.direction === "outgoing") return { kind: "ignored" };
  const id = str(resource.id);
  if (!id) return { kind: "malformed" };
  return { kind: "message", id, from: toE164(str(obj(data.context).senderIdentifier) ?? ""), text: str(resource.text) };
}

// ── Matching and recording ──────────────────────────────────────────────────

export type OpenQuote = {
  id: string;
  name: string;
  phone: string;
  cc_phone?: string | null;
  job_token?: string | null;
  quote_sent_at: string | null;
  status: string;
  customer_response: string | null;
  archived_at?: string | null;
};

const sentMs = (q: OpenQuote) => (q.quote_sent_at ? Date.parse(q.quote_sent_at) : 0);

/** The unanswered quotes this number belongs to (as the customer or their second number), last sent first. */
export function matchQuotes<Q extends OpenQuote>(from: string, quotes: readonly Q[]): Q[] {
  const phone = toE164(from);
  if (!phone) return [];
  return quotes
    .filter((q) => q.status === "quoted" && !q.customer_response && !q.archived_at)
    .filter((q) => toE164(q.phone) === phone || toE164(q.cc_phone ?? "") === phone)
    .sort((a, b) => sentMs(b) - sentMs(a));
}

/**
 * The event row's id, made from the job and message, so the database's primary key refuses a second copy even when
 * two deliveries land at once.
 */
export function replyEventId(quoteId: string, messageId: string): string {
  const h = createHash("sha256").update(`customer_replied:${quoteId}:${messageId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const ALERT_GAP_MS = 2 * 60 * 60 * 1000;

/** A stored customer_replied event. `silent`: it never asked for an alert, or its alert failed. */
export type ReplyEvent = { id: string; created_at: string; silent: boolean };

/**
 * Is this reply the one that alerts, at most one per ALERT_GAP_MS? Worked out from the stored replies in order, so
 * two texts seconds apart, handled at the same time, agree on which of them alerts.
 */
export function shouldAlert(eventId: string, events: readonly ReplyEvent[]): boolean {
  const at = (e: ReplyEvent) => Date.parse(e.created_at);
  const ordered = events.filter((e) => !e.silent).sort((a, b) => at(a) - at(b) || (a.id < b.id ? -1 : 1));
  let last = -Infinity;
  for (const e of ordered) {
    const alerts = at(e) - last >= ALERT_GAP_MS;
    if (e.id === eventId) return alerts;
    if (alerts) last = at(e);
  }
  // Not in the list (a stale read): an extra alert beats a missed one.
  return true;
}

const QUOTED_CHARS = 100;

/** The owner's alert: exactly three lines, whatever the customer typed. */
export function replyAlert(name: string, text: string | null, link: string): string {
  const chars = Array.from((text ?? "").replace(/\s+/g, " ").trim());
  const words = chars.length > QUOTED_CHARS ? `${chars.slice(0, QUOTED_CHARS).join("").trimEnd()}…` : chars.join("");
  return [`🔔 REPLY: ${name.replace(/\s+/g, " ").trim()}`, words ? `"${words}"` : "(photo)", link].join("\n");
}

/** What the message log keeps of it. Contractors can read the log for their jobs, so not the customer's words. */
export function replyAlertLogged(name: string, link: string): string {
  return [`🔔 REPLY: ${name.replace(/\s+/g, " ").trim()}`, "(what they said is in Quo)", link].join("\n");
}

export type Reply = { id: string; text: string | null };

export type ReplyDeps<Q> = {
  openQuotes(): Promise<Q[]>;
  /** Is this message already on any job? */
  alreadyRecorded(messageId: string): Promise<boolean>;
  /** Store the event; null when this job already has this message. Throws when it can't be saved. */
  record(quoteId: string, messageId: string, silent: boolean): Promise<ReplyEvent | null>;
  repliesOn(quoteIds: string[]): Promise<ReplyEvent[]>;
  /** Text the owner; false when it reached nobody. */
  alert(q: Q, text: string | null): Promise<boolean>;
  /** The alert failed, so it mustn't hold back the next one. */
  markSilent(eventId: string, messageId: string): Promise<void>;
};

export type ReplyOutcome = "no open quote" | "duplicate" | "recorded" | "alerted" | "alert failed";

/** A text from a webhook. Throws when it can't be saved, so the webhook answers 5xx and Quo sends it again. */
export async function handleIncoming<Q extends OpenQuote>(from: string, reply: Reply, deps: ReplyDeps<Q>): Promise<ReplyOutcome> {
  const matches = matchQuotes(from, await deps.openQuotes());
  if (matches.length === 0) return "no open quote";
  if (await deps.alreadyRecorded(reply.id)) return "duplicate";
  return saveAndAlert(matches[0], reply, false, matches, deps);
}

/** A text the cron found in Quo for this quote. Alerts only if no webhook brought the same message in. */
export async function handleFound<Q extends OpenQuote>(q: Q, reply: Reply, deps: ReplyDeps<Q>): Promise<ReplyOutcome> {
  const seen = await deps.alreadyRecorded(reply.id);
  return saveAndAlert(q, reply, seen, [q, ...matchQuotes(q.phone, await deps.openQuotes())], deps);
}

async function saveAndAlert<Q extends OpenQuote>(
  q: Q,
  reply: Reply,
  silent: boolean,
  sameCustomer: Q[],
  deps: ReplyDeps<Q>,
): Promise<ReplyOutcome> {
  const event = await deps.record(q.id, reply.id, silent);
  if (!event) return "duplicate";
  if (silent) return "recorded";
  // Saved: nothing below may throw, or a retry would be a duplicate and the alert lost.
  const events = await deps.repliesOn([...new Set(sameCustomer.map((m) => m.id))]).catch(() => []);
  if (!shouldAlert(event.id, events)) return "recorded";
  if (await deps.alert(q, reply.text).catch(() => false)) return "alerted";
  await deps.markSilent(event.id, reply.id).catch(() => {});
  return "alert failed";
}

// ── The backup check: texts Quo has that no webhook brought ─────────────────

export type QuoMessage = { id?: unknown; direction?: unknown; text?: unknown; createdAt?: unknown };

/** The newest text from the customer after `sinceIso`, or null. */
export function newestIncoming(messages: readonly QuoMessage[], sinceIso: string): Reply | null {
  const since = Date.parse(sinceIso);
  let best: { at: number; reply: Reply } | null = null;
  for (const m of messages) {
    const id = str(m.id);
    const at = Date.parse(str(m.createdAt) ?? "");
    if (!id || m.direction !== "incoming" || !(at > since)) continue;
    if (!best || at > best.at) best = { at, reply: { id, text: str(m.text) } };
  }
  return best?.reply ?? null;
}

// ── The 48h follow-up ───────────────────────────────────────────────────────

export type FollowupDeps<Q> = {
  /** Which of these jobs have a customer_replied event. Throws when it can't tell. */
  replied(ids: string[]): Promise<Set<string>>;
  /** A text from this customer since the quote was sent, from Quo. Throws when Quo can't be reached. */
  findReply(q: Q): Promise<Reply | null>;
  onReply(q: Q, reply: Reply): Promise<unknown>;
  /** Send and mark it. True when it reached them. */
  send(q: Q): Promise<boolean>;
};

export type FollowupTally = { sent: number; paused: number; deferred: number };

/**
 * One follow-up per quote request, and none once the customer has texted back. When either can't be checked, nothing
 * is sent or marked, so the next run tries again.
 */
export async function runFollowups<Q extends { id: string; quote_followup_sent_at: string | null }>(
  quotes: readonly Q[],
  deps: FollowupDeps<Q>,
): Promise<FollowupTally> {
  const tally: FollowupTally = { sent: 0, paused: 0, deferred: 0 };
  const due = quotes.filter((q) => !q.quote_followup_sent_at);
  if (due.length === 0) return tally;
  let replied: Set<string>;
  try {
    replied = await deps.replied(due.map((q) => q.id));
  } catch (e) {
    console.error("[quote-followup] could not read replies, nothing sent", String(e));
    return { ...tally, deferred: due.length };
  }
  for (const q of due) {
    if (replied.has(q.id)) {
      tally.paused += 1;
      continue;
    }
    try {
      const reply = await deps.findReply(q);
      if (reply) {
        await deps.onReply(q, reply);
        tally.paused += 1;
        continue;
      }
    } catch (e) {
      console.error("[quote-followup] could not check for a reply, not sent", { quoteId: q.id, error: String(e) });
      tally.deferred += 1;
      continue;
    }
    if (await deps.send(q)) tally.sent += 1;
  }
  return tally;
}
