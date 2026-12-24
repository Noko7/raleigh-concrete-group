// Server-only: customers texting back about a quote. The rules are in quo-core.ts; this is the database, the Quo API
// and the owner's alert. Used by the Quo webhook and, as its backup, the reminders cron.
import { SITE_ORIGIN } from "./env";
import { alertOwner, jobLink, SMS_PROVIDER } from "./notify";
import { toE164 } from "./phone";
import { listQuoNumbers } from "./phone-lines";
import {
  handleFound,
  handleIncoming,
  newestIncoming,
  replyAlert,
  replyAlertLogged,
  replyEventId,
  type OpenQuote,
  type QuoMessage,
  type Reply,
  type ReplyDeps,
  type ReplyEvent,
  type ReplyOutcome,
} from "./quo-core";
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

const deps = (source: "webhook" | "check"): ReplyDeps<OpenQuote> => ({
  openQuotes: () =>
    rows<OpenQuote>(
      "quote_requests?status=eq.quoted&customer_response=is.null&archived_at=is.null" +
        "&select=id,name,phone,cc_phone,job_token,quote_sent_at,status,customer_response,archived_at" +
        "&order=quote_sent_at.desc.nullslast&limit=1000",
    ),
  alreadyRecorded: async (messageId) =>
    (await rows(`quote_events?type=eq.${EVENT}&meta->>message_id=eq.${encodeURIComponent(messageId)}&select=id&limit=1`)).length > 0,
  // Never the message text: contractors can read events.
  record: async (quoteId, messageId, silent) => {
    const saved = await rows<EventRow>("quote_events?on_conflict=id&select=id,created_at,meta", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
      body: JSON.stringify({
        id: replyEventId(quoteId, messageId),
        quote_id: quoteId,
        type: EVENT,
        meta: { message_id: messageId, source, ...(silent ? { silent } : {}) },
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
  alert: (q, text) => {
    const link = q.job_token ? jobLink(q.job_token) : `${SITE_ORIGIN}/crm/quotes/${q.id}`;
    return alertOwner(replyAlert(q.name, text, link), null, {
      quoteId: q.id,
      kind: EVENT,
      logBody: replyAlertLogged(q.name, link),
    });
  },
  markSilent: async (eventId, messageId) => {
    await pgAdmin(`quote_events?id=eq.${eventId}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ meta: { message_id: messageId, source, silent: true } }),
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

/** Every text in one conversation since `sinceIso`. All pages, so it doesn't depend on Quo's sort order. */
async function messagesSince(numberId: string, participant: string, sinceIso: string): Promise<QuoMessage[]> {
  const all: QuoMessage[] = [];
  let pageToken = "";
  for (let page = 0; page < 10; page++) {
    const query = new URLSearchParams({
      phoneNumberId: numberId,
      participants: participant,
      createdAfter: new Date(sinceIso).toISOString(),
      maxResults: "100",
      ...(pageToken ? { pageToken } : {}),
    });
    const body = await quoGet(`messages?${query}`);
    if (!Array.isArray(body.data)) throw new Error("Quo's message list had no data");
    all.push(...(body.data as QuoMessage[]));
    if (typeof body.nextPageToken !== "string" || !body.nextPageToken) return all;
    pageToken = body.nextPageToken;
  }
  throw new Error("Quo's message list did not end");
}

/**
 * Looks in Quo for a text from a quote's customer (or their second number) since the quote was sent, on every number
 * in the workspace: the business line and the contractors' lines, whether or not they're set in Settings. Throws when
 * Quo can't be reached. The numbers are listed once per run.
 */
export function replyFinder(): (q: { phone: string; cc_phone?: string | null; quote_sent_at: string | null }) => Promise<Reply | null> {
  let numbers: ReturnType<typeof listQuoNumbers> | null = null;
  return async (q) => {
    // Texts sent through another provider get no replies in Quo.
    if (SMS_PROVIDER !== "quo" && SMS_PROVIDER !== "openphone") return null;
    const phones = [...new Set([toE164(q.phone), toE164(q.cc_phone ?? "")])].filter((p): p is string => Boolean(p));
    if (!q.quote_sent_at || phones.length === 0) return null;
    const lines = await (numbers ??= listQuoNumbers());
    if (!lines.ok) throw new Error(lines.error);
    if (lines.numbers.length === 0) throw new Error("Quo listed no numbers");
    const found: QuoMessage[] = [];
    for (const line of lines.numbers) {
      for (const phone of phones) {
        if (phone !== line.number) found.push(...(await messagesSince(line.id, phone, q.quote_sent_at)));
      }
    }
    return newestIncoming(found, q.quote_sent_at);
  };
}

// ── Entry points ────────────────────────────────────────────────────────────

/** A message.received webhook. Throws when it can't be looked up or saved, so Quo retries. */
export async function handleQuoMessage(m: { id: string; from: string | null; text: string | null }): Promise<ReplyOutcome> {
  let { from, text } = m;
  if (!from) {
    const data = ((await quoGet(`messages/${encodeURIComponent(m.id)}`)).data ?? {}) as { from?: unknown; text?: unknown };
    from = typeof data.from === "string" ? data.from : "";
    text ??= typeof data.text === "string" && data.text ? data.text : null;
  }
  return handleIncoming(from, { id: m.id, text }, deps("webhook"));
}

export function recordFoundReply(q: OpenQuote, reply: Reply): Promise<ReplyOutcome> {
  return handleFound(q, reply, deps("check"));
}

/** Which of these jobs' customers have texted back. Throws when it can't tell. */
export async function repliedQuoteIds(ids: string[]): Promise<Set<string>> {
  const found = await rows<{ quote_id: string }>(
    `quote_events?type=eq.${EVENT}&quote_id=in.(${ids.join(",")})&select=quote_id&limit=1000`,
  );
  return new Set(found.map((r) => r.quote_id));
}
