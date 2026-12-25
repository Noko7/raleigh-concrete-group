// Customers texting back, the parts that need no network: checking a webhook really came from Quo, reading it,
// matching the sender to a job, deciding who is alerted, which quote follow-ups go out, and which unanswered texts
// the owner is reminded about. Database, Quo and Claude calls are passed in (quo-replies.ts, reply-triage.ts).
// Tested in quo-core.test.ts.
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

/** A readable time as ISO, else null. */
const isoTime = (x: unknown) => {
  const at = Date.parse(str(x) ?? "");
  return Number.isNaN(at) ? null : new Date(at).toISOString();
};

export type ParsedQuoEvent =
  | { kind: "ignored" }
  // A message.received without a message id: not the documented shape, so refuse it where Quo's delivery log shows it.
  | { kind: "malformed" }
  // `from` is null when the webhook didn't carry a usable number: look the message up by its id.
  | { kind: "message"; id: string; from: string | null; text: string | null; at: string | null };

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
  const context = obj(data.context);
  return {
    kind: "message",
    id,
    from: toE164(str(context.senderIdentifier) ?? ""),
    text: str(resource.text),
    at: isoTime(resource.createdAt),
  };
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

/** Booked work, where a customer's text matters as much as on an open quote. */
const BOOKED = new Set(["approved", "scheduled"]);
const isOpenQuote = (q: OpenQuote) => q.status === "quoted" && !q.customer_response;

const sentMs = (q: OpenQuote) => (q.quote_sent_at ? Date.parse(q.quote_sent_at) : 0);

/**
 * The jobs this number belongs to (as the customer or their second number): unanswered quotes first, then booked
 * jobs, last sent first within each.
 */
export function matchQuotes<Q extends OpenQuote>(from: string, quotes: readonly Q[]): Q[] {
  const phone = toE164(from);
  if (!phone) return [];
  return quotes
    .filter((q) => (isOpenQuote(q) || BOOKED.has(q.status)) && !q.archived_at)
    .filter((q) => toE164(q.phone) === phone || toE164(q.cc_phone ?? "") === phone)
    .sort((a, b) => Number(isOpenQuote(b)) - Number(isOpenQuote(a)) || sentMs(b) - sentMs(a));
}

/**
 * The event row's id, made from the job and message, so the database's primary key refuses a second copy even when
 * two deliveries land at once.
 */
export function replyEventId(quoteId: string, messageId: string): string {
  const h = createHash("sha256").update(`customer_replied:${quoteId}:${messageId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * What a customer's text asks of us. "reply": someone should answer. "no": they turned the quote down. "none":
 * nothing to do ("Ok thanks"). When in doubt it's "reply": an extra alert beats a missed question.
 */
export type Verdict = "reply" | "no" | "none";

/** "No" only means anything on an open quote; from a booked customer it's a cancellation, so someone answers. */
export const verdictFor = (q: OpenQuote, verdict: Verdict): Verdict => (verdict === "no" && !isOpenQuote(q) ? "reply" : verdict);

export const ALERT_GAP_MS = 2 * 60 * 60 * 1000;

/** A stored customer_replied event. `silent`: it never asked for an alert, alerts were paused, or its alert failed. */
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
const oneLine = (x: string) => x.replace(/\s+/g, " ").trim();
const REPLY_TITLE = "🔔 REPLY";
const REMINDER_TITLE = "⏰ NO REPLY YET";

function threeLines(title: string, name: string, middle: string, link: string): string {
  return [`${title}: ${oneLine(name)}`, middle, link].join("\n");
}

function quoted(text: string | null): string {
  const chars = Array.from(oneLine(text ?? ""));
  const words = chars.length > QUOTED_CHARS ? `${chars.slice(0, QUOTED_CHARS).join("").trimEnd()}…` : chars.join("");
  return words ? `"${words}"` : "(photo)";
}

/** The alert to the owner and the job's contractor: exactly three lines, whatever the customer typed. */
export const replyAlert = (name: string, text: string | null, link: string) => threeLines(REPLY_TITLE, name, quoted(text), link);

/** The owner's reminder. `text` undefined: Quo couldn't say what it was. */
export const replyReminder = (name: string, text: string | null | undefined, link: string) =>
  threeLines(REMINDER_TITLE, name, text === undefined ? "(what they said is in Quo)" : quoted(text), link);

/** What the message log keeps of either. Any contractor given the job later can read the log, so not the words. */
export const replyAlertLogged = (name: string, link: string) => threeLines(REPLY_TITLE, name, "(what they said is in Quo)", link);
export const replyReminderLogged = (name: string, link: string) => replyReminder(name, undefined, link);

/** `at`: when the customer sent it. */
export type Reply = { id: string; text: string | null; at: string | null };

export type ReplyDeps<Q> = {
  openQuotes(): Promise<Q[]>;
  /** How this message was sorted if it's already on any job, else null. */
  recorded(messageId: string): Promise<Verdict | null>;
  /** What the text asks of us. Never throws: "reply" when it can't tell. */
  triage(q: Q, reply: Reply): Promise<Verdict>;
  /**
   * Store the event; null when this job already has this message. `copy`: another job had it first. Throws when it
   * can't be saved.
   */
  record(quoteId: string, reply: Reply, verdict: Verdict, silent: boolean, copy: boolean): Promise<ReplyEvent | null>;
  repliesOn(quoteIds: string[]): Promise<ReplyEvent[]>;
  /** False while the owner has reply alerts paused. */
  alertsOn(): Promise<boolean>;
  /** Text the owner and the job's contractor; false when it reached nobody. */
  alert(q: Q, text: string | null): Promise<boolean>;
  /** The alert failed, so it mustn't hold back the next one. */
  markSilent(eventId: string, reply: Reply, verdict: Verdict): Promise<void>;
};

export type ReplyOutcome = "no open quote" | "duplicate" | "recorded" | "alerted" | "alert failed";

/** A text from a webhook. Throws when it can't be saved, so the webhook answers 5xx and Quo sends it again. */
export async function handleIncoming<Q extends OpenQuote>(from: string, reply: Reply, deps: ReplyDeps<Q>): Promise<ReplyOutcome> {
  const matches = matchQuotes(from, await deps.openQuotes());
  if (matches.length === 0) return "no open quote";
  if (await deps.recorded(reply.id)) return "duplicate";
  return saveAndAlert(matches[0], reply, matches, deps);
}

/**
 * A text the cron found in Quo for this quote. Alerts only if no webhook brought the same message in. True when it
 * means no follow-up.
 */
export async function handleFound<Q extends OpenQuote>(
  q: Q,
  reply: Reply,
  deps: ReplyDeps<Q>,
): Promise<{ outcome: ReplyOutcome; pauses: boolean }> {
  // Sorted once: asking again could answer differently, and hold the follow-up with nobody alerted.
  const before = await deps.recorded(reply.id);
  const verdict = verdictFor(q, before ?? (await deps.triage(q, reply)));
  const outcome = await save(q, reply, verdict, before !== null, [q, ...matchQuotes(q.phone, await deps.openQuotes())], deps);
  return { outcome, pauses: verdict !== "none" };
}

async function saveAndAlert<Q extends OpenQuote>(q: Q, reply: Reply, sameCustomer: Q[], deps: ReplyDeps<Q>): Promise<ReplyOutcome> {
  return save(q, reply, verdictFor(q, await deps.triage(q, reply)), false, sameCustomer, deps);
}

async function save<Q extends OpenQuote>(
  q: Q,
  reply: Reply,
  verdict: Verdict,
  seen: boolean,
  sameCustomer: Q[],
  deps: ReplyDeps<Q>,
): Promise<ReplyOutcome> {
  // Only a text that needs an answer asks for an alert, so "Ok thanks" can't use up the 2 hours before a question.
  // Paused alerts are the same: recorded, nobody texted. If the setting can't be read, an extra alert beats a missed one.
  const silent = seen || verdict !== "reply" || !(await deps.alertsOn().catch(() => true));
  const event = await deps.record(q.id, reply, verdict, silent, seen);
  if (!event) return "duplicate";
  if (silent) return "recorded";
  // Saved: nothing below may throw, or a retry would be a duplicate and the alert lost.
  const events = await deps.repliesOn([...new Set(sameCustomer.map((m) => m.id))]).catch(() => []);
  if (!shouldAlert(event.id, events)) return "recorded";
  if (await deps.alert(q, reply.text).catch(() => false)) return "alerted";
  await deps.markSilent(event.id, reply, verdict).catch(() => {});
  return "alert failed";
}

// ── The backup check: texts Quo has that no webhook brought ─────────────────

export type QuoMessage = { id?: unknown; direction?: unknown; text?: unknown; createdAt?: unknown };

/** The texts from the customer after `sinceIso`, newest first, at most `limit`. */
export function incomingSince(messages: readonly QuoMessage[], sinceIso: string, limit = 5): Reply[] {
  const since = Date.parse(sinceIso);
  const found: { ms: number; reply: Reply }[] = [];
  for (const m of messages) {
    const id = str(m.id);
    const at = isoTime(m.createdAt);
    if (!id || !at || m.direction !== "incoming" || !(Date.parse(at) > since)) continue;
    found.push({ ms: Date.parse(at), reply: { id, text: str(m.text), at } });
  }
  return found.sort((a, b) => b.ms - a.ms).slice(0, limit).map((f) => f.reply);
}

// ── A job's stored events ───────────────────────────────────────────────────

/** The part of a quote_events row these rules read. */
export type StoredEvent = { quote_id: string; type: string; created_at: string; meta?: unknown };

const metaOf = (e: { meta?: unknown }) => obj(e.meta);
export const verdictOf = (e: { meta?: unknown }): Verdict => {
  const v = metaOf(e).verdict;
  return v === "no" || v === "none" ? v : "reply";
};
/** When the customer sent it, or failing that when we stored it. */
const repliedAt = (e: StoredEvent) => Date.parse(isoTime(metaOf(e).at) ?? e.created_at);
const latest = (times: number[]) => times.reduce((a, b) => Math.max(a, b), -Infinity);

/**
 * Jobs whose follow-up is off because the customer answered. "Ok thanks" isn't an answer, and neither is one given
 * to a quote that has since been retracted: its replacement starts fresh.
 */
export function pausedQuotes(events: readonly StoredEvent[]): Set<string> {
  const retracted = new Map<string, number>();
  for (const e of events) {
    if (e.type === "quote_retracted") retracted.set(e.quote_id, Math.max(retracted.get(e.quote_id) ?? -Infinity, Date.parse(e.created_at)));
  }
  return new Set(
    events
      .filter((e) => e.type === "customer_replied" && verdictOf(e) !== "none" && repliedAt(e) > (retracted.get(e.quote_id) ?? -Infinity))
      .map((e) => e.quote_id),
  );
}

/** Someone dealt with it: said so, changed or sent the quote, or the customer decided. */
export const SETTLING_EVENTS = [
  "customer_reply_handled",
  "quote_sent",
  "quote_revised",
  "quote_retracted",
  "customer_accepted",
  "customer_declined",
] as const;
const SETTLES: ReadonlySet<string> = new Set(SETTLING_EVENTS);

/** `at`: when they sent it. `told`: when we stored it and alerted, later if the cron found it. */
export type PendingReply = { messageId: string | null; at: number; told: number };

/** One job's texts still waiting on an answer, oldest first. A copy waits on the job that had it first. */
export function pendingReplies(events: readonly StoredEvent[]): PendingReply[] {
  const settled = latest([
    // Handled covers what was on the screen when it was tapped, not a text that came in since.
    ...events.filter((e) => SETTLES.has(e.type)).map((e) => Date.parse(isoTime(metaOf(e).through) ?? e.created_at)),
    // "Never mind, we went with someone else" takes back the question before it.
    ...events.filter((e) => e.type === "customer_replied" && verdictOf(e) === "no").map(repliedAt),
  ]);
  return events
    .filter((e) => e.type === "customer_replied" && verdictOf(e) === "reply" && !metaOf(e).copy && repliedAt(e) > settled)
    .map((e) => ({ messageId: str(metaOf(e).message_id), at: repliedAt(e), told: Date.parse(e.created_at) }))
    .sort((a, b) => a.at - b.at);
}

// ── The quote follow-up ─────────────────────────────────────────────────────

const HOUR = 60 * 60 * 1000;
export const FOLLOWUP_UNOPENED_MS = 48 * HOUR;
export const FOLLOWUP_OPENED_MS = 12 * HOUR;
/** Older than this is stale pipeline nobody means to chase. */
export const FOLLOWUP_MAX_AGE_MS = 14 * 24 * HOUR;

/**
 * Whether a sent quote is due its follow-up, and which: 12 hours after they first opened the version they have now,
 * or 48 hours after it was sent if they never did.
 */
export function followupDue(sentAt: string | null, viewedAt: readonly string[], nowMs: number): "opened" | "unopened" | null {
  const sent = Date.parse(sentAt ?? "");
  if (Number.isNaN(sent)) return null;
  const opens = viewedAt.map((v) => Date.parse(v)).filter((v) => v >= sent);
  const [from, wait] = opens.length ? [Math.min(...opens), FOLLOWUP_OPENED_MS] : [sent, FOLLOWUP_UNOPENED_MS];
  const age = nowMs - from;
  return age >= wait && age <= FOLLOWUP_MAX_AGE_MS ? (opens.length ? "opened" : "unopened") : null;
}

export type FollowupDeps<Q> = {
  /** Which of these jobs' customers have answered by text (pausedQuotes). Throws when it can't tell. */
  replied(ids: string[]): Promise<Set<string>>;
  /** Texts from this customer since the quote was sent, from Quo. Throws when Quo can't be reached. */
  findReplies(q: Q): Promise<Reply[]>;
  /** Record one. True when it means no follow-up. */
  onReply(q: Q, reply: Reply): Promise<boolean>;
  /** Send and mark it. True when it reached them. */
  send(q: Q): Promise<boolean>;
};

export type FollowupTally = { sent: number; paused: number; deferred: number };

/**
 * One follow-up per quote request, and none once the customer has answered by text. When either can't be checked,
 * nothing is sent or marked, so the next run tries again.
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
      let paused = false;
      // Every one of them: the question may be behind an "ok thanks".
      for (const reply of await deps.findReplies(q)) paused = (await deps.onReply(q, reply)) || paused;
      if (paused) {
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

// ── Nobody got back to them: the owner's 48h reminder ───────────────────────

export const REPLY_REMINDER_MS = 48 * HOUR;
/** If Quo still can't say by now, remind anyway. */
const REMIND_ANYWAY_MS = 96 * HOUR;
export const REMINDED = "reply_reminder_sent";

export type QuoCall = { direction?: unknown; createdAt?: unknown; answeredAt?: unknown };

/**
 * When we last got back to them: a text a person wrote, a call we made, or one of theirs we picked up. The site's own
 * texts go out from the same numbers, so any text matching one in our log doesn't count.
 */
export function lastAnswer(messages: readonly QuoMessage[], calls: readonly QuoCall[], automated: readonly string[]): number | null {
  const ours = new Set(automated.map(oneLine));
  const times = [
    ...messages.filter((m) => m.direction === "outgoing" && !ours.has(oneLine(str(m.text) ?? ""))).map((m) => m.createdAt),
    ...calls.filter((c) => c.direction === "outgoing" || Boolean(str(c.answeredAt))).map((c) => c.createdAt),
  ].map((t) => Date.parse(str(t) ?? ""));
  const last = latest(times.filter((t) => !Number.isNaN(t)));
  return last === -Infinity ? null : last;
}

export type ReminderDeps<J> = {
  /** When someone last got back to this customer, looking from `sinceMs`. Throws when Quo can't say. */
  answeredAt(job: J, sinceMs: number): Promise<number | null>;
  /** Everything waiting has been answered: clear it from the job. */
  settle(job: J): Promise<void>;
  /** Text the owner about this message and record it. True when it reached them. */
  remind(job: J, messageId: string | null): Promise<boolean>;
};

export type ReminderTally = { sent: number; answered: number; deferred: number };

/**
 * One reminder per unanswered spell; a question after a reminder starts its own 48 hours. Counted from the alert, so a
 * text the cron finds late doesn't bring the alert and the reminder together.
 */
export async function runReplyReminders<J extends { id: string }>(
  jobs: readonly J[],
  events: readonly StoredEvent[],
  nowMs: number,
  deps: ReminderDeps<J>,
): Promise<ReminderTally> {
  const tally: ReminderTally = { sent: 0, answered: 0, deferred: 0 };
  for (const job of jobs) {
    const own = events.filter((e) => e.quote_id === job.id);
    const reminded = latest(own.filter((e) => e.type === REMINDED).map((e) => Date.parse(e.created_at)));
    let waiting = pendingReplies(own).filter((p) => p.at > reminded);
    const overdue = (p: PendingReply, by = REPLY_REMINDER_MS) => nowMs - p.told >= by;
    if (!waiting.some((p) => overdue(p))) continue;
    try {
      const answered = await deps.answeredAt(job, waiting[0].at);
      if (answered !== null) waiting = waiting.filter((p) => p.at > answered);
      if (!waiting.length) {
        await deps.settle(job);
        tally.answered += 1;
        continue;
      }
      if (!waiting.some((p) => overdue(p))) continue;
    } catch (e) {
      console.error("[reply-reminder] could not check for an answer", { quoteId: job.id, error: String(e) });
      if (!waiting.some((p) => overdue(p, REMIND_ANYWAY_MS))) {
        tally.deferred += 1;
        continue;
      }
    }
    if (await deps.remind(job, waiting.filter((p) => overdue(p)).at(-1)!.messageId).catch(() => false)) tally.sent += 1;
  }
  return tally;
}
