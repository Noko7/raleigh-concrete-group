import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  handleFound,
  handleIncoming,
  matchQuotes,
  followupDue,
  incomingSince,
  lastAnswer,
  parseQuoEvent,
  pausedQuotes,
  pendingReplies,
  REMINDED,
  replyAlert,
  replyAlertLogged,
  replyEventId,
  replyReminder,
  replyReminderLogged,
  runFollowups,
  runReplyReminders,
  shouldAlert,
  signQuo,
  verifyQuoSignature,
  type OpenQuote,
  type Reply,
  type ReplyDeps,
  type ReplyEvent,
  type StoredEvent,
  type Verdict,
} from "./quo-core.ts";
import { resendStamps } from "./quote-resend.ts";

const SECRET = `whsec_${Buffer.from("a test key, not a real one").toString("base64")}`;
const NOW = 1_798_000_000;
const JANE = "+19195550101";

// ── Signature ───────────────────────────────────────────────────────────────

const signed = (over: Partial<Parameters<typeof verifyQuoSignature>[0]> = {}, ts = NOW) => {
  const rawBody = '{"type":"message.received"}';
  return verifyQuoSignature({
    secret: SECRET, rawBody, id: "msg_1", timestamp: String(ts), signature: signQuo(SECRET, "msg_1", ts, rawBody), nowSeconds: NOW, ...over,
  });
};

test("signature: matches the published Standard Webhooks example", () => {
  assert.equal(
    signQuo("whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", "msg_p5jXN8AQM9LWM0D4loKWxJek", 1614265330, '{"test": 2432232314}'),
    "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
  );
});

test("signature: a good one passes, alone or beside another during rotation", () => {
  assert.deepEqual(signed(), { ok: true });
  assert.deepEqual(signed({ signature: `v1,bm9wZQ== ${signQuo(SECRET, "msg_1", NOW, '{"type":"message.received"}')}` }), { ok: true });
});

test("signature: a changed body, id, secret or scheme is refused", () => {
  assert.equal(signed({ rawBody: "{}" }).ok, false);
  assert.equal(signed({ id: "msg_2" }).ok, false);
  assert.equal(signed({ secret: `whsec_${Buffer.from("other").toString("base64")}` }).ok, false);
  assert.equal(signed({ signature: signQuo(SECRET, "msg_1", NOW, '{"type":"message.received"}').replace("v1,", "v2,") }).ok, false);
  assert.equal(signed({ signature: "v1," }).ok, false);
});

test("signature: missing headers or no secret set is refused", () => {
  assert.equal(signed({ signature: null }).ok, false);
  assert.equal(signed({ id: null }).ok, false);
  assert.equal(signed({ timestamp: "soon" }).ok, false);
  assert.deepEqual(signed({ secret: "" }), { ok: false, reason: "no secret configured" });
  assert.deepEqual(signed({ secret: "whsec_" }), { ok: false, reason: "no secret configured" });
});

test("signature: over 5 minutes old (or ahead) is refused", () => {
  assert.deepEqual(signed({}, NOW - 300), { ok: true });
  assert.deepEqual(signed({}, NOW - 301), { ok: false, reason: "too old" });
  assert.deepEqual(signed({}, NOW + 301), { ok: false, reason: "in the future" });
});

// ── Payload ─────────────────────────────────────────────────────────────────

const payload = (resource: object, context: object, type = "message.received") => ({ id: "EV1", type, data: { resource, context } });

test("payload: the sender is data.context.senderIdentifier", () => {
  assert.deepEqual(
    parseQuoEvent(payload({ id: "AC1", direction: "incoming", text: "Hi", media: [] }, { senderIdentifier: JANE, recipientIdentifiers: ["+19195550199"] })),
    { kind: "message", id: "AC1", from: JANE, text: "Hi", at: null },
  );
});

test("payload: no usable sender leaves it to be looked up; a photo has no text", () => {
  assert.deepEqual(parseQuoEvent(payload({ id: "AC1", text: "", at: null }, { senderIdentifier: "user@internal" })), { kind: "message", id: "AC1", from: null, text: null, at: null });
});

test("payload: other events are ignored, and one with no message id is malformed", () => {
  assert.equal(parseQuoEvent(payload({ id: "AC1" }, {}, "message.delivered")).kind, "ignored");
  assert.equal(parseQuoEvent(payload({ id: "AC1", direction: "outgoing" }, {})).kind, "ignored");
  assert.equal(parseQuoEvent(null).kind, "ignored");
  assert.equal(parseQuoEvent(payload({}, {})).kind, "malformed");
});

// ── Matching ────────────────────────────────────────────────────────────────

const quote = (over: Partial<OpenQuote> = {}): OpenQuote => ({
  id: "11111111-1111-4111-8111-111111111111", name: "Jane Jensen", phone: "(919) 555-0101", cc_phone: null, job_token: "abc",
  quote_sent_at: "2026-11-01T12:00:00+00:00", status: "quoted", customer_response: null, archived_at: null, ...over,
});

test("matching: the stored number's format doesn't matter, and the second number counts", () => {
  for (const phone of ["(919) 555-0101", "919-555-0101", "19195550101", JANE]) assert.equal(matchQuotes(JANE, [quote({ phone })]).length, 1, phone);
  assert.equal(matchQuotes(JANE, [quote({ phone: "9195550000", cc_phone: "919.555.0101" })]).length, 1);
  assert.equal(matchQuotes(JANE, [quote({ phone: "9195550000" })]).length, 0);
  assert.equal(matchQuotes("", [quote({ phone: "" })]).length, 0);
});

test("matching: answered, lost, other-stage and archived jobs are ignored", () => {
  const closed = [
    quote({ customer_response: "accepted" }), quote({ customer_response: "declined" }), quote({ status: "lost" }),
    quote({ status: "new" }), quote({ status: "completed" }), quote({ status: "paid" }), quote({ archived_at: "2026-11-02T00:00:00Z" }),
  ];
  assert.deepEqual(matchQuotes(JANE, closed), []);
});

test("matching: booked jobs count, after any open quote", () => {
  const got = matchQuotes(JANE, [
    quote({ id: "booked", status: "scheduled", customer_response: "accepted", quote_sent_at: "2026-11-09T00:00:00Z" }),
    quote({ id: "approved", status: "approved", customer_response: "accepted" }), quote({ id: "open" }),
  ]);
  assert.deepEqual(got.map((q) => q.id), ["open", "booked", "approved"]);
});

test("matching: the most recently sent quote comes first", () => {
  const got = matchQuotes(JANE, [
    quote({ id: "old", quote_sent_at: "2026-11-01T00:00:00Z" }), quote({ id: "never", quote_sent_at: null }), quote({ id: "new", quote_sent_at: "2026-11-05T00:00:00Z" }),
  ]);
  assert.deepEqual(got.map((q) => q.id), ["new", "old", "never"]);
});

// ── Recording and alerting, against an in-memory database ───────────────────

function world(quotes: OpenQuote[]) {
  const w = {
    events: [] as (ReplyEvent & { quoteId: string; messageId: string; verdict: Verdict; copy: boolean })[],
    alerts: [] as { quoteId: string; text: string | null }[],
    now: Date.parse("2026-11-07T15:00:00Z"),
    verdict: "reply" as Verdict,
    alertsOn: async () => true,
    alertWorks: true,
    canSave: true,
  };
  const deps: ReplyDeps<OpenQuote> = {
    openQuotes: async () => quotes,
    recorded: async (m) => w.events.find((e) => e.messageId === m)?.verdict ?? null,
    triage: async () => w.verdict,
    record: async (quoteId, { id: messageId }, verdict, silent, copy) => {
      if (!w.canSave) throw new Error("HTTP 503");
      const id = replyEventId(quoteId, messageId);
      if (w.events.some((e) => e.id === id)) return null;
      const e = { id, created_at: new Date(w.now).toISOString(), silent, quoteId, messageId, verdict, copy };
      w.events.push(e);
      return e;
    },
    repliesOn: async (ids) => w.events.filter((e) => ids.includes(e.quoteId)),
    alertsOn: () => w.alertsOn(),
    alert: async (q, text) => {
      if (w.alertWorks) w.alerts.push({ quoteId: q.id, text });
      return w.alertWorks;
    },
    markSilent: async (id) => {
      for (const e of w.events) if (e.id === id) e.silent = true;
    },
  };
  return { w, deps };
}

test("a reply is recorded and alerts once; repeat deliveries do nothing", async () => {
  const { w, deps } = world([quote()]);
  assert.equal(await handleIncoming(JANE, { id: "AC1", text: "Question", at: null }, deps), "alerted");
  assert.equal(await handleIncoming(JANE, { id: "AC1", text: "Question", at: null }, deps), "duplicate");
  assert.equal(w.events.length, 1);
  assert.equal(w.alerts.length, 1);
});

test("two deliveries of one message at the same moment still make one event and one alert", async () => {
  const { w, deps } = world([quote()]);
  // Neither sees the other in the read, so only the event's own id stops the second.
  const racing = { ...deps, recorded: async () => null };
  const got = await Promise.all([1, 2].map(() => handleIncoming(JANE, { id: "AC1", text: "Hi", at: null }, racing)));
  assert.deepEqual(got.sort(), ["alerted", "duplicate"]);
  assert.equal(w.alerts.length, 1);
});

test("a number with no open quote records and alerts nothing", async () => {
  const { w, deps } = world([quote({ status: "lost" })]);
  assert.equal(await handleIncoming(JANE, { id: "AC1", text: "Hi", at: null }, deps), "no open quote");
  assert.equal(w.events.length + w.alerts.length, 0);
});

test("a failed save throws, so the webhook answers 5xx, and the retry then alerts", async () => {
  const { w, deps } = world([quote()]);
  w.canSave = false;
  await assert.rejects(handleIncoming(JANE, { id: "AC1", text: "Hi", at: null }, deps));
  assert.equal(w.alerts.length, 0);
  w.canSave = true;
  assert.equal(await handleIncoming(JANE, { id: "AC1", text: "Hi", at: null }, deps), "alerted");
});

test("at most one alert every 2 hours, and every reply is still recorded", async () => {
  const { w, deps } = world([quote()]);
  const t0 = w.now;
  const at = async (minutes: number, id: string) => {
    w.now = t0 + minutes * 60_000;
    return handleIncoming(JANE, { id, text: "Hi", at: null }, deps);
  };
  assert.equal(await at(0, "A"), "alerted");
  assert.equal(await at(1, "B"), "recorded");
  assert.equal(await at(119, "C"), "recorded");
  // Counted from the last alert, not the last text.
  assert.equal(await at(120, "D"), "alerted");
  assert.equal(w.events.length, 4);
});

test("texts handled at the same time agree on which one alerts", () => {
  const events = [
    { id: "b", created_at: "2026-11-07T15:00:00.010Z", silent: false },
    { id: "a", created_at: "2026-11-07T15:00:00.000Z", silent: false },
  ];
  assert.equal(shouldAlert("a", events), true);
  assert.equal(shouldAlert("b", events), false);
});

test("an alert that failed doesn't hold back the next one", async () => {
  const { w, deps } = world([quote()]);
  w.alertWorks = false;
  assert.equal(await handleIncoming(JANE, { id: "A", text: "Hi", at: null }, deps), "alert failed");
  w.alertWorks = true;
  assert.equal(await handleIncoming(JANE, { id: "B", text: "Hello?", at: null }, deps), "alerted");
});

test("a no or a thanks is recorded without an alert, and doesn't hold back a question right after", async () => {
  const { w, deps } = world([quote()]);
  for (const verdict of ["none", "no"] as const) {
    w.verdict = verdict;
    assert.equal(await handleIncoming(JANE, { id: verdict, text: "Ok thanks", at: null }, deps), "recorded");
  }
  w.verdict = "reply";
  assert.equal(await handleIncoming(JANE, { id: "Q", text: "What about the walkway?", at: null }, deps), "alerted");
  assert.equal(w.events.length, 3);
});

test("a no from a booked customer is a cancellation, so it alerts", async () => {
  const { w, deps } = world([quote({ status: "scheduled", customer_response: "accepted" })]);
  w.verdict = "no";
  assert.equal(await handleIncoming(JANE, { id: "A", text: "We changed our mind", at: null }, deps), "alerted");
});

test("alerts paused by the owner: recorded as waiting, nobody texted, and the next one alerts once they're back on", async () => {
  const { w, deps } = world([quote()]);
  w.alertsOn = async () => false;
  assert.equal(await handleIncoming(JANE, { id: "A", text: "Question", at: null }, deps), "recorded");
  assert.deepEqual(await handleFound(quote(), { id: "B", text: "Question", at: null }, deps), { outcome: "recorded", pauses: true });
  assert.deepEqual(w.events.map((e) => [e.verdict, e.silent]), [["reply", true], ["reply", true]]);
  assert.equal(w.alerts.length, 0);
  w.alertsOn = async () => true;
  assert.equal(await handleIncoming(JANE, { id: "C", text: "Hello?", at: null }, deps), "alerted");
});

test("alerts still go out when the pause setting can't be read", async () => {
  const { w, deps } = world([quote()]);
  w.alertsOn = async () => {
    throw new Error("HTTP 503");
  };
  assert.equal(await handleIncoming(JANE, { id: "A", text: "Question", at: null }, deps), "alerted");
});

test("the 2 hours are per customer, across their quotes", async () => {
  const jobs = [quote({ id: "job-a" })];
  const { w, deps } = world(jobs);
  assert.equal(await handleIncoming(JANE, { id: "A", text: "Hi", at: null }, deps), "alerted");
  w.now += 30 * 60_000;
  jobs.push(quote({ id: "job-b", quote_sent_at: "2026-11-07T15:10:00Z" }));
  assert.equal(await handleIncoming(JANE, { id: "B", text: "Hi", at: null }, deps), "recorded");
  assert.deepEqual(w.events.map((e) => e.quoteId), ["job-a", "job-b"]);
});

test("a reply the cron finds alerts, unless a webhook already brought it in on another job", async () => {
  const a = quote({ id: "job-a", quote_sent_at: "2026-11-05T00:00:00Z" });
  const b = quote({ id: "job-b" });
  const one = world([a, b]);
  assert.deepEqual(await handleFound(b, { id: "A", text: "Hi", at: null }, one.deps), { outcome: "alerted", pauses: true });
  const two = world([a, b]);
  await handleIncoming(JANE, { id: "A", text: "Hi", at: null }, two.deps);
  two.w.now += 24 * 60 * 60_000;
  assert.deepEqual(await handleFound(b, { id: "A", text: "Hi", at: null }, two.deps), { outcome: "recorded", pauses: true });
  assert.equal(two.w.alerts.length, 1);
  assert.deepEqual(two.w.events.map((e) => e.quoteId), ["job-a", "job-b"]);
  assert.deepEqual(two.w.events.map((e) => e.copy), [false, true]);
});

test("a text already sorted keeps its verdict when the cron finds it again", async () => {
  const { w, deps } = world([quote()]);
  w.verdict = "none";
  await handleIncoming(JANE, { id: "A", text: "Ok thanks", at: null }, deps);
  w.verdict = "reply";
  assert.deepEqual(await handleFound(quote(), { id: "A", text: "Ok thanks", at: null }, deps), { outcome: "duplicate", pauses: false });
});

// ── The alert ───────────────────────────────────────────────────────────────

const LINK = "https://raleighconcrete.net/job/abc";

test("alert: exactly the agreed three lines", () => {
  assert.equal(replyAlert("Jane Jensen", "I'm good. No thank you", LINK), `🔔 REPLY: Jane Jensen\n"I'm good. No thank you"\n${LINK}`);
});

test("alert: a photo with no text", () => {
  assert.equal(replyAlert("Jane Jensen", null, LINK), `🔔 REPLY: Jane Jensen\n(photo)\n${LINK}`);
  assert.equal(replyAlert("Jane Jensen", " \n ", LINK).split("\n")[1], "(photo)");
});

test("alert: long text is cut at 100 characters without splitting an emoji, and line breaks are flattened", () => {
  assert.equal(replyAlert("J", "x".repeat(100), LINK).split("\n")[1], `"${"x".repeat(100)}"`);
  assert.equal(replyAlert("J", "x".repeat(101), LINK).split("\n")[1], `"${"x".repeat(100)}…"`);
  assert.equal(replyAlert("J", "👍".repeat(150), LINK).split("\n")[1], `"${"👍".repeat(100)}…"`);
  assert.equal(replyAlert("J", "one\n\ntwo", LINK), `🔔 REPLY: J\n"one two"\n${LINK}`);
});

test("alert: the logged copy, which contractors can read, never has the customer's words", () => {
  assert.ok(replyAlertLogged("Jane Jensen", LINK).startsWith("🔔 REPLY: Jane Jensen\n"));
  // The server passes the words only to the text itself.
  const src = readFileSync(new URL("./quo-replies.ts", import.meta.url), "utf8");
  assert.match(src, /logBody: replyAlertLogged\(q\.name, link\)/);
  assert.match(src, /logBody: replyReminderLogged\(q\.name, link\)/);
  assert.ok(!replyReminderLogged("Jane", LINK).includes("walkway"));
});

// ── The backup check and the follow-up ──────────────────────────────────────

test("backup: only texts from the customer after the quote was sent count, newest first", () => {
  const m = (id: string, direction: string, createdAt: string) => ({ id, direction, createdAt, text: id });
  const since = "2026-11-05T12:00:00+00:00";
  assert.deepEqual(incomingSince([m("before", "incoming", "2026-11-05T11:59:00Z"), m("ours", "outgoing", "2026-11-06T00:00:00Z")], since), []);
  const got = incomingSince([m("first", "incoming", "2026-11-06T00:00:00Z"), m("last", "incoming", "2026-11-07T00:00:00Z"), m("mid", "incoming", "2026-11-06T09:00:00Z")], since, 2);
  assert.deepEqual(got.map((x) => x.id), ["last", "mid"]);
  assert.equal(got[0].at, "2026-11-07T00:00:00.000Z");
});

test("timing: 12 hours after it was opened, or 48 after sending if it never was", () => {
  const sent = "2026-11-05T14:00:00Z";
  const at = (iso: string) => Date.parse(iso);
  assert.equal(followupDue(sent, ["2026-11-05T15:00:00Z", "2026-11-06T02:00:00Z"], at("2026-11-06T02:59:00Z")), null);
  assert.equal(followupDue(sent, ["2026-11-05T15:00:00Z", "2026-11-06T02:00:00Z"], at("2026-11-06T03:00:00Z")), "opened");
  assert.equal(followupDue(sent, [], at("2026-11-07T13:59:00Z")), null);
  assert.equal(followupDue(sent, [], at("2026-11-07T14:00:00Z")), "unopened");
  // Opened late: counted from the opening.
  assert.equal(followupDue(sent, ["2026-11-24T15:00:00Z"], at("2026-11-25T13:00:00Z")), "opened");
  assert.equal(followupDue(sent, [], at("2026-11-25T13:00:00Z")), null);
  assert.equal(followupDue(null, [], at("2026-11-25T13:00:00Z")), null);
});

test("timing: opening the earlier version doesn't count as opening the changed quote", () => {
  const resent = "2026-11-07T14:00:00Z";
  assert.equal(followupDue(resent, ["2026-11-05T15:00:00Z"], Date.parse("2026-11-08T13:00:00Z")), null);
  assert.equal(followupDue(resent, ["2026-11-05T15:00:00Z"], Date.parse("2026-11-09T14:00:00Z")), "unopened");
});

const ev = (type: string, created_at: string, meta: object | null = null, quote_id = "job"): StoredEvent => ({ quote_id, type, created_at, meta });

test("pausing: a question or a no stops the follow-up, a thanks doesn't, and a retraction starts over", () => {
  const at = "2026-11-05T12:00:00Z";
  const paused = (...events: StoredEvent[]) => pausedQuotes(events).has("job");
  assert.equal(paused(ev("customer_replied", at, { verdict: "reply" })), true);
  assert.equal(paused(ev("customer_replied", at, { verdict: "no" })), true);
  assert.equal(paused(ev("customer_replied", at, { verdict: "none" })), false);
  assert.equal(paused(ev("quote_retracted", "2026-11-06T12:00:00Z"), ev("customer_replied", at, { verdict: "reply" })), false);
  assert.equal(paused(ev("quote_retracted", "2026-11-04T12:00:00Z"), ev("customer_replied", at, { verdict: "reply" })), true);
  assert.equal(paused(ev("quote_retracted", "2026-11-06T12:00:00Z", null, "other"), ev("customer_replied", at, { verdict: "reply" })), true);
});

test("waiting on an answer: until it's handled, the quote changes or they decide", () => {
  const asked = ev("customer_replied", "2026-11-05T12:00:00Z", { verdict: "reply", message_id: "A" });
  assert.deepEqual(pendingReplies([asked]).map((p) => p.messageId), ["A"]);
  assert.equal(pendingReplies([ev("customer_replied", "2026-11-05T12:00:00Z", { verdict: "none" })]).length, 0);
  for (const type of ["customer_reply_handled", "quote_revised", "quote_retracted", "customer_accepted", "customer_declined"]) {
    assert.equal(pendingReplies([ev(type, "2026-11-05T13:00:00Z"), asked]).length, 0, type);
    assert.equal(pendingReplies([asked, ev(type, "2026-11-05T11:00:00Z")]).length, 1, type);
  }
  // A no after the question takes it back. A reminder doesn't.
  assert.equal(pendingReplies([asked, ev("customer_replied", "2026-11-05T13:00:00Z", { verdict: "no" })]).length, 0);
  assert.equal(pendingReplies([asked, ev(REMINDED, "2026-11-08T13:00:00Z")]).length, 1);
  // A text that came in after the page loaded isn't cleared by Handled, and a copy waits on its first job only.
  const handled = ev("customer_reply_handled", "2026-11-05T12:20:00Z", { through: "2026-11-05T12:00:00.000Z" });
  const later = ev("customer_replied", "2026-11-05T12:10:00Z", { verdict: "reply", message_id: "B" });
  assert.deepEqual(pendingReplies([asked, later, handled]).map((p) => p.messageId), ["B"]);
  assert.equal(pendingReplies([ev("customer_replied", "2026-11-05T12:00:00Z", { verdict: "reply", copy: true })]).length, 0);
  // Found late by the cron: counted from when they sent it.
  assert.equal(pendingReplies([ev("customer_replied", "2026-11-09T12:00:00Z", { at: "2026-11-05T12:00:00Z" }), ev("customer_reply_handled", "2026-11-06T12:00:00Z")]).length, 0);
});

test("answered: a person's text or a call counts, the site's own texts and missed calls don't", () => {
  const at = "2026-11-06T12:00:00Z";
  const ms = Date.parse(at);
  const auto = ["Hey, it's Raleigh Concrete Group. I updated your quote.\n\nDoes everything look right?"];
  assert.equal(lastAnswer([{ direction: "outgoing", text: "It covers the base and rebar", createdAt: at }], [], auto), ms);
  assert.equal(lastAnswer([{ direction: "outgoing", text: `${auto[0]}\n`, createdAt: at }], [], auto), null);
  assert.equal(lastAnswer([{ direction: "incoming", text: "Hello?", createdAt: at }], [{ direction: "incoming", createdAt: at, answeredAt: null }], auto), null);
  assert.equal(lastAnswer([], [{ direction: "outgoing", createdAt: at, answeredAt: null }], auto), ms);
  assert.equal(lastAnswer([], [{ direction: "incoming", createdAt: at, answeredAt: at }], auto), ms);
});

test("reminder: the agreed three lines", () => {
  assert.equal(replyReminder("Jane Jensen", "Can you break down the price?", LINK), `⏰ NO REPLY YET: Jane Jensen\n"Can you break down the price?"\n${LINK}`);
  assert.equal(replyReminder("Jane Jensen", undefined, LINK).split("\n")[1], "(what they said is in Quo)");
});

test("reminder: after 48 hours, once, unless someone got back to them", async () => {
  const asked = ev("customer_replied", "2026-11-05T12:00:00Z", { verdict: "reply", message_id: "A" });
  const run = async (events: StoredEvent[], now: string, answered: number | null | "down" = null) => {
    const did: string[] = [];
    const tally = await runReplyReminders([{ id: "job" }], events, Date.parse(now), {
      answeredAt: async () => {
        if (answered === "down") throw new Error("Quo answered 503");
        return answered;
      },
      settle: async () => void did.push("settled"),
      remind: async (_job, id) => {
        did.push(`reminded ${id}`);
        return true;
      },
    });
    return { did, tally };
  };
  assert.deepEqual((await run([asked], "2026-11-07T11:59:00Z")).did, []);
  assert.deepEqual((await run([asked], "2026-11-07T12:00:00Z")).did, ["reminded A"]);
  assert.deepEqual((await run([asked, ev(REMINDED, "2026-11-07T13:00:00Z")], "2026-11-08T13:00:00Z")).did, []);
  assert.deepEqual((await run([asked, ev("customer_reply_handled", "2026-11-05T13:00:00Z")], "2026-11-08T13:00:00Z")).did, []);
  assert.deepEqual((await run([asked], "2026-11-08T13:00:00Z", Date.parse("2026-11-05T15:00:00Z"))).did, ["settled"]);
  // Answered the first, not the second, which hasn't waited 48 hours yet: neither reminded nor cleared.
  const second = ev("customer_replied", "2026-11-07T12:00:00Z", { verdict: "reply", message_id: "B" });
  assert.deepEqual((await run([asked, second], "2026-11-08T13:00:00Z", Date.parse("2026-11-05T15:00:00Z"))).did, []);
  // The reminder quotes the overdue one, not the one just alerted.
  assert.deepEqual((await run([asked, second], "2026-11-08T13:00:00Z")).did, ["reminded A"]);
  // Found by the cron just now: alerted now, so not reminded in the same breath.
  assert.deepEqual((await run([ev("customer_replied", "2026-11-09T13:00:00Z", { at: "2026-11-05T12:00:00Z", message_id: "A" })], "2026-11-09T13:00:05Z")).did, []);
  // Quo down: wait, but not for ever.
  assert.deepEqual(await run([asked], "2026-11-08T13:00:00Z", "down"), { did: [], tally: { sent: 0, answered: 0, deferred: 1 } });
  assert.deepEqual((await run([asked], "2026-11-09T13:00:00Z", "down")).did, ["reminded A"]);
});

type Due = OpenQuote & { quote_followup_sent_at: string | null };

function cron(quotes: Due[], opts: { inQuo?: Reply[]; means?: Verdict; quoDown?: boolean; dbDown?: boolean } = {}) {
  const replied = new Set<string>();
  const sent: string[] = [];
  const found: Reply[] = [];
  const run = () =>
    runFollowups(quotes, {
      replied: async () => {
        if (opts.dbDown) throw new Error("HTTP 503");
        return replied;
      },
      findReplies: async () => {
        if (opts.quoDown) throw new Error("Quo answered 503");
        return opts.inQuo ?? [];
      },
      onReply: async (q, r) => {
        found.push(r);
        // The last one listed is the question; what's before it is a thanks.
        const pauses = opts.means !== "none" && r === opts.inQuo!.at(-1);
        if (pauses) replied.add(q.id);
        return pauses;
      },
      send: async (q) => {
        sent.push(q.id);
        q.quote_followup_sent_at = "2026-11-03T13:00:00Z";
        return true;
      },
    });
  return { run, sent, replied, found, opts };
}
const due = (): Due => ({ ...quote(), quote_followup_sent_at: null });

test("follow-up: sent once, and a price change doesn't send a second", async () => {
  const q = due();
  const c = cron([q]);
  assert.deepEqual(await c.run(), { sent: 1, paused: 0, deferred: 0 });
  // What saveQuote (a correction) and addQuoteOption write on the row.
  Object.assign(q, resendStamps(new Date("2026-11-04T00:00:00Z")));
  assert.equal(q.quote_sent_at, "2026-11-04T00:00:00.000Z");
  assert.deepEqual(await c.run(), { sent: 0, paused: 0, deferred: 0 });
  assert.equal(c.sent.length, 1);
});

test("follow-up: neither resend path in save-actions.ts clears the marker", () => {
  const src = readFileSync(new URL("../../app/crm/quotes/[id]/save-actions.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /quote_followup_sent_at/);
});

test("follow-up: a recorded reply blocks it, and a later price change doesn't un-pause it", async () => {
  const q = due();
  const c = cron([q]);
  c.replied.add(q.id);
  assert.deepEqual(await c.run(), { sent: 0, paused: 1, deferred: 0 });
  Object.assign(q, resendStamps());
  assert.deepEqual(await c.run(), { sent: 0, paused: 1, deferred: 0 });
  assert.deepEqual(c.sent, []);
});

test("follow-up: a reply only Quo knows about is recorded and blocks it", async () => {
  const c = cron([due()], { inQuo: [{ id: "AC10", text: "Thanks", at: null }, { id: "AC9", text: "Can you do Friday?", at: null }] });
  assert.deepEqual(await c.run(), { sent: 0, paused: 1, deferred: 0 });
  assert.deepEqual(c.found.map((r) => r.id), ["AC10", "AC9"]);
  assert.deepEqual(c.sent, []);
});

test("follow-up: a thanks alone doesn't stop it", async () => {
  const c = cron([due()], { inQuo: [{ id: "AC9", text: "Ok thanks", at: null }], means: "none" });
  assert.deepEqual(await c.run(), { sent: 1, paused: 0, deferred: 0 });
});

test("follow-up: with Quo or the database down nothing is sent or marked, and the next run sends", async () => {
  const q = due();
  const c = cron([q], { quoDown: true });
  assert.deepEqual(await c.run(), { sent: 0, paused: 0, deferred: 1 });
  c.opts.quoDown = false;
  c.opts.dbDown = true;
  assert.deepEqual(await c.run(), { sent: 0, paused: 0, deferred: 1 });
  assert.equal(q.quote_followup_sent_at, null);
  c.opts.dbDown = false;
  assert.deepEqual(await c.run(), { sent: 1, paused: 0, deferred: 0 });
});
