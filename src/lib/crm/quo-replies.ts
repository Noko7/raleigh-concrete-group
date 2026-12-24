// Server-only: customers texting back. The rules are in quo-core.ts and what a text asks for in reply-triage.ts;
// this is the database, the Quo API, the alerts and the owner's 48h reminder. Used by the Quo webhook and both daily
// crons (which are also its backup).
import { SITE_ORIGIN } from "./env";
import { alertOwner, jobLink, ownerRecipients, sendSms, SMS_PROVIDER } from "./notify";
import { toE164 } from "./phone";
import { listQuoNumbers, type QuoNumber } from "./phone-lines";
import { addAdminEvent, getStaffContactById } from "./queries";
import {
  handleFound,
  handleIncoming,
  incomingSince,
  lastAnswer,
  pausedQuotes,
  REMINDED,
  replyAlert,
  replyAlertLogged,
  replyEventId,
  replyReminder,
  replyReminderLogged,
  runReplyReminders,
  SETTLING_EVENTS,
  type OpenQuote,
  type QuoCall,
  type QuoMessage,
  type ReminderTally,
  type Reply,
  type ReplyDeps,
  type ReplyEvent,
  type ReplyOutcome,
  type StoredEvent,
  type Verdict,
  verdictOf,
} from "./quo-core";
import { triageReply, type TriageInput } from "./reply-triage";
import { pgAdmin } from "./rest";

export const QUO_WEBHOOK_SECRET = process.env.QUO_WEBHOOK_SECRET || "";

const EVENT = "customer_replied";

type EventRow = { id: string; created_at: string; meta: { message_id?: string; silent?: boolean } | null };
const toReplyEvent = (r: EventRow): ReplyEvent => ({ id: r.id, created_at: r.created_at, silent: Boolean(r.meta?.silent) });

async function rows<T>(path: string, init?: Parameters<typeof pgAdmin>[1]): Promise<T[]> {
  const res = await pgAdmin(path, init);
  if (!res.ok) throw new Error(`${path.split("?")[0]}: HTTP ${res.status}`);
  return (await res.json()) as T[];
}

type Job = OpenQuote & { assigned_to?: string | null };

const linkFor = (q: Job) => (q.job_token ? jobLink(q.job_token) : `${SITE_ORIGIN}/crm/quotes/${q.id}`);

const JOBS =
  "quote_requests?archived_at=is.null&or=(and(status.eq.quoted,customer_response.is.null),status.in.(approved,scheduled))" +
  "&select=id,name,phone,cc_phone,job_token,quote_sent_at,status,customer_response,archived_at,assigned_to";

// Never the customer's words: contractors can read events.
const eventMeta = (source: string, reply: Reply, verdict: Verdict, silent: boolean, copy = false) => ({
  message_id: reply.id,
  source,
  verdict,
  ...(reply.at ? { at: reply.at } : {}),
  ...(silent ? { silent } : {}),
  ...(copy ? { copy } : {}),
});

/** The owner and the contractor on the job. True when it reached either. */
async function alertBoth(q: Job, text: string | null): Promise<boolean> {
  const link = linkFor(q);
  const body = replyAlert(q.name, text, link);
  const log = { quoteId: q.id, kind: EVENT, logBody: replyAlertLogged(q.name, link) };
  const crew = q.assigned_to ? toE164((await getStaffContactById(q.assigned_to).catch(() => null))?.phone ?? "") : null;
  // An owner running their own job gets one copy.
  const owners = crew ? await ownerRecipients().catch(() => []) : [];
  const [owner, contractor] = await Promise.all([
    alertOwner(body, null, log).catch(() => false),
    crew && !owners.includes(crew) ? sendSms(crew, body, { ...log, role: "crew" }).catch(() => false) : false,
  ]);
  return owner || contractor;
}

const deps = (source: "webhook" | "check", numbers?: string[]): ReplyDeps<Job> => ({
  openQuotes: () => rows<Job>(`${JOBS}&order=quote_sent_at.desc.nullslast&limit=1000`),
  triage: async (q, reply) =>
    triageReply({
      stage: q.status === "quoted" ? "open quote" : "booked job",
      earlier: reply.text ? await earlierTexts(q, reply, numbers) : null,
      text: reply.text,
    }),
  recorded: async (messageId) => {
    const [seen] = await rows<{ meta: unknown }>(
      `quote_events?type=eq.${EVENT}&meta->>message_id=eq.${encodeURIComponent(messageId)}&select=meta&limit=1`,
    );
    return seen ? verdictOf(seen) : null;
  },
  record: async (quoteId, reply, verdict, silent, copy) => {
    const saved = await rows<EventRow>("quote_events?on_conflict=id&select=id,created_at,meta", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
      body: JSON.stringify({
        id: replyEventId(quoteId, reply.id),
        quote_id: quoteId,
        type: EVENT,
        meta: eventMeta(source, reply, verdict, silent, copy),
        actor: null,
      }),
    });
    return saved[0] ? toReplyEvent(saved[0]) : null;
  },
  repliesOn: async (ids) =>
    (
      await rows<EventRow>(
        `quote_events?type=eq.${EVENT}&quote_id=in.(${ids.join(",")})&select=id,created_at,meta&order=created_at.desc&limit=500`,
      )
    ).map(toReplyEvent),
  alert: alertBoth,
  markSilent: async (eventId, reply, verdict) => {
    await pgAdmin(`quote_events?id=eq.${eventId}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ meta: eventMeta(source, reply, verdict, true) }),
    });
  },
});

// ── Quo's API ───────────────────────────────────────────────────────────────

async function quoGet(path: string): Promise<Record<string, unknown>> {
  const res = await fetch(`https://api.openphone.com/v1/${path}`, {
    headers: { Authorization: process.env.QUO_API_KEY || "" },
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Quo answered ${res.status} for ${path.split("?")[0]}`);
  return (await res.json()) as Record<string, unknown>;
}

/** One conversation's texts or calls since `sinceIso`. All pages, so it doesn't depend on Quo's sort order. */
async function listSince<T>(what: "messages" | "calls", numberId: string, participant: string, sinceIso: string): Promise<T[]> {
  const all: T[] = [];
  let pageToken = "";
  for (let page = 0; page < 10; page++) {
    const query = new URLSearchParams({
      phoneNumberId: numberId,
      participants: participant,
      createdAfter: new Date(sinceIso).toISOString(),
      maxResults: "100",
      ...(pageToken ? { pageToken } : {}),
    });
    const body = await quoGet(`${what}?${query}`);
    if (!Array.isArray(body.data)) throw new Error(`Quo's list of ${what} had no data`);
    all.push(...(body.data as T[]));
    if (typeof body.nextPageToken !== "string" || !body.nextPageToken) return all;
    pageToken = body.nextPageToken;
  }
  throw new Error(`Quo's list of ${what} did not end`);
}

const usesQuo = () => SMS_PROVIDER === "quo" || SMS_PROVIDER === "openphone";

const phonesOf = (q: { phone: string; cc_phone?: string | null }) =>
  [...new Set([toE164(q.phone), toE164(q.cc_phone ?? "")])].filter((p): p is string => Boolean(p));

/** Every number in the Quo workspace, whether or not it's set in Settings. Listed once per call to this. */
function quoLines(): () => Promise<QuoNumber[]> {
  let listed: ReturnType<typeof listQuoNumbers> | null = null;
  return async () => {
    const lines = await (listed ??= listQuoNumbers());
    if (!lines.ok) throw new Error(lines.error);
    if (lines.numbers.length === 0) throw new Error("Quo listed no numbers");
    return lines.numbers;
  };
}

/** Everything between a customer (either of their numbers) and any of our lines since `sinceIso`. */
async function conversation<T>(what: "messages" | "calls", q: { phone: string; cc_phone?: string | null }, lines: QuoNumber[], sinceIso: string) {
  const pairs = lines.flatMap((line) => phonesOf(q).filter((p) => p !== line.number).map((phone) => ({ line, phone })));
  return (await Promise.all(pairs.map((p) => listSince<T>(what, p.line.id, p.phone, sinceIso)))).flat();
}

const EARLIER_DAYS = 7;
const EARLIER_TEXTS = 6;

/** The last few texts before this one, so "yes" can be read against its question. null when it couldn't be loaded. */
async function earlierTexts(q: Job, reply: Reply, ourNumbers?: string[]): Promise<TriageInput["earlier"]> {
  if (!usesQuo()) return null;
  const before = Date.parse(reply.at ?? new Date().toISOString());
  const look = async () => {
    const all = await quoLines()();
    const used = ourNumbers ? all.filter((l) => ourNumbers.includes(l.number)) : all;
    const texts = await conversation<QuoMessage>("messages", q, used.length ? used : all, new Date(before - EARLIER_DAYS * 86_400_000).toISOString());
    return texts
      .map((m) => ({ id: m.id, at: Date.parse(String(m.createdAt)), text: typeof m.text === "string" ? m.text : "", from: m.direction === "incoming" ? ("customer" as const) : ("us" as const) }))
      .filter((m) => m.id !== reply.id && m.at <= before && m.text)
      .sort((a, b) => a.at - b.at)
      .slice(-EARLIER_TEXTS)
      .map(({ from, text }) => ({ from, text }));
  };
  // Quo is waiting on the webhook, so this gets 3 seconds.
  const slow = new Promise<TriageInput["earlier"]>((done) => setTimeout(() => done(null), 3000));
  return Promise.race([look().catch(() => null), slow]);
}

/**
 * Texts from a quote's customer since the quote was sent, on every number in the workspace. Throws when Quo can't be
 * reached.
 */
export function replyFinder(): (q: { phone: string; cc_phone?: string | null; quote_sent_at: string | null }) => Promise<Reply[]> {
  const lines = quoLines();
  return async (q) => {
    // Texts sent through another provider get no replies in Quo.
    if (!usesQuo() || !q.quote_sent_at || phonesOf(q).length === 0) return [];
    return incomingSince(await conversation<QuoMessage>("messages", q, await lines(), q.quote_sent_at), q.quote_sent_at);
  };
}

// ── Entry points ────────────────────────────────────────────────────────────

/** A message.received webhook. Throws when it can't be looked up or saved, so Quo retries. */
export async function handleQuoMessage(m: {
  id: string;
  from: string | null;
  text: string | null;
  at: string | null;
  to?: string[];
}): Promise<ReplyOutcome> {
  let { from, text } = m;
  if (!from) {
    const data = ((await quoGet(`messages/${encodeURIComponent(m.id)}`)).data ?? {}) as { from?: unknown; text?: unknown };
    from = typeof data.from === "string" ? data.from : "";
    text ??= typeof data.text === "string" && data.text ? data.text : null;
  }
  return handleIncoming(from, { id: m.id, text, at: m.at }, deps("webhook", m.to?.length ? m.to : undefined));
}

/** Record a text the cron found. True when it means no follow-up. */
export async function recordFoundReply(q: Job, reply: Reply): Promise<boolean> {
  return (await handleFound(q, reply, deps("check"))).pauses;
}

/** Which of these jobs' customers have answered by text. Throws when it can't tell. */
export async function repliedQuoteIds(ids: string[]): Promise<Set<string>> {
  return pausedQuotes(await storedEvents(ids, [EVENT, "quote_retracted"]));
}

const storedEvents = (ids: string[], types: readonly string[]) =>
  rows<StoredEvent>(
    `quote_events?type=in.(${types.join(",")})&quote_id=in.(${ids.join(",")})&select=quote_id,type,created_at,meta&order=created_at.desc&limit=1000`,
  );

// ── Nobody got back to them ─────────────────────────────────────────────────

const REMINDER_LOOKBACK_DAYS = 14;
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

/** The site's own texts to this customer. Not "custom": a person typed those. */
async function automatedTexts(q: Job): Promise<string[]> {
  const to = phonesOf(q).map((p) => encodeURIComponent(p)).join(",");
  const sent = await rows<{ body: string | null }>(
    `quote_messages?to_phone=in.(${to})&kind=neq.custom&created_at=gt.${encodeURIComponent(daysAgo(REMINDER_LOOKBACK_DAYS + 7))}&select=body&order=created_at.desc&limit=500`,
  );
  return sent.map((s) => s.body ?? "");
}

/** Remind the owner about texts that needed an answer 48 hours ago and got neither a call nor a text. */
export async function remindUnanswered(): Promise<ReminderTally & { error?: string }> {
  try {
    const recent = await rows<{ quote_id: string }>(
      `quote_events?type=eq.${EVENT}&meta->>verdict=eq.reply&created_at=gt.${encodeURIComponent(daysAgo(REMINDER_LOOKBACK_DAYS))}&select=quote_id&limit=1000`,
    );
    const ids = [...new Set(recent.map((r) => r.quote_id))];
    if (ids.length === 0) return { sent: 0, answered: 0, deferred: 0 };
    const [jobs, events] = await Promise.all([
      rows<Job>(`${JOBS}&id=in.(${ids.join(",")})`),
      storedEvents(ids, [EVENT, REMINDED, ...SETTLING_EVENTS]),
    ]);
    const lines = quoLines();
    return await runReplyReminders(jobs, events, Date.now(), {
      answeredAt: async (q, sinceMs) => {
        const since = new Date(sinceMs).toISOString();
        const ours = await lines();
        const [texts, calls, automated] = await Promise.all([
          conversation<QuoMessage>("messages", q, ours, since),
          conversation<QuoCall>("calls", q, ours, since),
          automatedTexts(q),
        ]);
        return lastAnswer(texts, calls, automated);
      },
      settle: async (q) => {
        await addAdminEvent(q.id, "customer_reply_handled", { auto: true });
      },
      remind: async (q, messageId) => {
        // undefined: Quo couldn't say, which the text admits.
        const text = messageId
          ? await quoGet(`messages/${encodeURIComponent(messageId)}`)
              .then((b) => (b.data ? String((b.data as { text?: unknown }).text ?? "") : undefined))
              .catch(() => undefined)
          : undefined;
        const link = linkFor(q);
        const ok = await alertOwner(replyReminder(q.name, text, link), null, {
          quoteId: q.id,
          kind: REMINDED,
          logBody: replyReminderLogged(q.name, link),
        });
        if (ok) await addAdminEvent(q.id, REMINDED);
        return ok;
      },
    });
  } catch (e) {
    console.error("[reply-reminder] failed", String(e));
    return { sent: 0, answered: 0, deferred: 0, error: String(e) };
  }
}
