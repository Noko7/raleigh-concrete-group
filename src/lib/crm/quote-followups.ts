// Server-only: the one follow-up on a sent quote, run by both daily crons (8am and 5pm Eastern in winter, an hour later
// in summer). Two runs a day, both in working hours, are what "12 hours after they opened it" needs: opened by day, the
// 12 hours are up overnight and the morning run sends it; opened late at night, the evening run does.
import { customerTextsHeld } from "./clock";
import { notifyQuoteFollowup } from "./notify";
import { addAdminEvent, listUnansweredQuotes, markQuoteFollowupSent, quoteFollowupsOn } from "./queries";
import { followupDue, runFollowups, type FollowupTally } from "./quo-core";
import { recordFoundReply, repliedQuoteIds, replyFinder } from "./quo-replies";
import { pgAdmin } from "./rest";
import type { Quote } from "./types";

/** When customers opened these quotes, by job. Throws when it can't be read. */
async function opensOf(ids: string[], sinceIso: string): Promise<Map<string, string[]>> {
  const opens = new Map<string, string[]>();
  for (let offset = 0; ; offset += 1000) {
    const res = await pgAdmin(
      `quote_events?type=eq.customer_viewed&quote_id=in.(${ids.join(",")})&created_at=gte.${encodeURIComponent(sinceIso)}` +
        `&select=quote_id,created_at&order=created_at.asc,id.asc&limit=1000&offset=${offset}`,
    );
    if (!res.ok) throw new Error(`quote_events: HTTP ${res.status}`);
    const page = (await res.json()) as { quote_id: string; created_at: string }[];
    for (const e of page) opens.set(e.quote_id, [...(opens.get(e.quote_id) ?? []), e.created_at]);
    if (page.length < 1000) return opens;
  }
}

export async function sendQuoteFollowups(): Promise<FollowupTally & { off?: true; error?: string }> {
  const none = { sent: 0, paused: 0, deferred: 0 };
  // On a no-text day it waits for the next run instead of the queue, so the check for a reply is always made just
  // before the text goes.
  if (customerTextsHeld()) return none;
  try {
    const on = await quoteFollowupsOn();
    const off = on ? {} : { off: true as const };
    const quotes = await listUnansweredQuotes();
    if (quotes.length === 0) return { ...none, ...off };
    const oldest = quotes.reduce((a, q) => (Date.parse(q.quote_sent_at!) < Date.parse(a) ? q.quote_sent_at! : a), quotes[0].quote_sent_at!);
    const opens = await opensOf(quotes.map((q) => q.id), oldest);
    const kind = new Map(quotes.map((q) => [q.id, followupDue(q.quote_sent_at, opens.get(q.id) ?? [], Date.now())]));
    const tally = await runFollowups<Quote>(quotes.filter((q) => kind.get(q.id)), {
      replied: repliedQuoteIds,
      findReplies: replyFinder(),
      onReply: recordFoundReply,
      on,
      send: async (q) => {
        const opened = kind.get(q.id) === "opened";
        const res = await notifyQuoteFollowup(q, opened).catch(() => null);
        await markQuoteFollowupSent(q.id);
        await addAdminEvent(q.id, "quote_followup_sent", { quote_amount: q.quote_amount, opened });
        return Boolean(res?.ok);
      },
    });
    return { ...tally, ...off };
  } catch (e) {
    console.error("[quote-followup] failed, nothing more sent", String(e));
    return { ...none, error: String(e) };
  }
}
