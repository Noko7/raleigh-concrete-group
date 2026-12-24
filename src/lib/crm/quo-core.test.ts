import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  handleFound,
  handleIncoming,
  matchQuotes,
  newestIncoming,
  parseQuoEvent,
  replyAlert,
  replyAlertLogged,
  replyEventId,
  runFollowups,
  shouldAlert,
  signQuo,
  verifyQuoSignature,
  type OpenQuote,
  type Reply,
  type ReplyDeps,
  type ReplyEvent,
} from "./quo-core.ts";
import { resendStamps } from "./quote-resend.ts";

const SECRET = `whsec_${Buffer.from("a test key, not a real one").toString("base64")}`;
const NOW = 1_798_000_000;
const JOSH = "+19195550101";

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
    parseQuoEvent(payload({ id: "AC1", direction: "incoming", text: "Hi", media: [] }, { senderIdentifier: JOSH, recipientIdentifiers: ["+19195550199"] })),
    { kind: "message", id: "AC1", from: JOSH, text: "Hi" },
  );
});

test("payload: no usable sender leaves it to be looked up; a photo has no text", () => {
  assert.deepEqual(parseQuoEvent(payload({ id: "AC1", text: "" }, { senderIdentifier: "user@internal" })), { kind: "message", id: "AC1", from: null, text: null });
});

test("payload: other events are ignored, and one with no message id is malformed", () => {
  assert.equal(parseQuoEvent(payload({ id: "AC1" }, {}, "message.delivered")).kind, "ignored");
  assert.equal(parseQuoEvent(payload({ id: "AC1", direction: "outgoing" }, {})).kind, "ignored");
  assert.equal(parseQuoEvent(null).kind, "ignored");
  assert.equal(parseQuoEvent(payload({}, {})).kind, "malformed");
});

// ── Matching ────────────────────────────────────────────────────────────────

const quote = (over: Partial<OpenQuote> = {}): OpenQuote => ({
  id: "11111111-1111-4111-8111-111111111111", name: "Josh Joyner", phone: "(919) 555-0101", cc_phone: null, job_token: "abc",
  quote_sent_at: "2026-11-01T12:00:00+00:00", status: "quoted", customer_response: null, archived_at: null, ...over,
});

test("matching: the stored number's format doesn't matter, and the second number counts", () => {
  for (const phone of ["(919) 555-0101", "919-555-0101", "19195550101", JOSH]) assert.equal(matchQuotes(JOSH, [quote({ phone })]).length, 1, phone);
  assert.equal(matchQuotes(JOSH, [quote({ phone: "9195550000", cc_phone: "919.555.0101" })]).length, 1);
  assert.equal(matchQuotes(JOSH, [quote({ phone: "9195550000" })]).length, 0);
  assert.equal(matchQuotes("", [quote({ phone: "" })]).length, 0);
});

test("matching: answered, lost, other-stage and archived jobs are ignored", () => {
  const closed = [
    quote({ customer_response: "accepted" }), quote({ customer_response: "declined" }), quote({ status: "lost" }),
    quote({ status: "new" }), quote({ status: "scheduled" }), quote({ archived_at: "2026-11-02T00:00:00Z" }),
  ];
  assert.deepEqual(matchQuotes(JOSH, closed), []);
});

test("matching: the most recently sent quote comes first", () => {
  const got = matchQuotes(JOSH, [
    quote({ id: "old", quote_sent_at: "2026-11-01T00:00:00Z" }), quote({ id: "never", quote_sent_at: null }), quote({ id: "new", quote_sent_at: "2026-11-05T00:00:00Z" }),
  ]);
  assert.deepEqual(got.map((q) => q.id), ["new", "old", "never"]);
});

// ── Recording and alerting, against an in-memory database ───────────────────

function world(quotes: OpenQuote[]) {
  const w = {
    events: [] as (ReplyEvent & { quoteId: string; messageId: string })[],
    alerts: [] as { quoteId: string; text: string | null }[],
    now: Date.parse("2026-11-07T15:00:00Z"),
    alertWorks: true,
    canSave: true,
  };
  const deps: ReplyDeps<OpenQuote> = {
    openQuotes: async () => quotes,
    alreadyRecorded: async (m) => w.events.some((e) => e.messageId === m),
    record: async (quoteId, messageId, silent) => {
      if (!w.canSave) throw new Error("HTTP 503");
      const id = replyEventId(quoteId, messageId);
      if (w.events.some((e) => e.id === id)) return null;
      const e = { id, created_at: new Date(w.now).toISOString(), silent, quoteId, messageId };
      w.events.push(e);
      return e;
    },
    repliesOn: async (ids) => w.events.filter((e) => ids.includes(e.quoteId)),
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
  assert.equal(await handleIncoming(JOSH, { id: "AC1", text: "Question" }, deps), "alerted");
  assert.equal(await handleIncoming(JOSH, { id: "AC1", text: "Question" }, deps), "duplicate");
  assert.equal(w.events.length, 1);
  assert.equal(w.alerts.length, 1);
});

test("two deliveries of one message at the same moment still make one event and one alert", async () => {
  const { w, deps } = world([quote()]);
  // Neither sees the other in the read, so only the event's own id stops the second.
  const racing = { ...deps, alreadyRecorded: async () => false };
  const got = await Promise.all([1, 2].map(() => handleIncoming(JOSH, { id: "AC1", text: "Hi" }, racing)));
  assert.deepEqual(got.sort(), ["alerted", "duplicate"]);
  assert.equal(w.alerts.length, 1);
});

test("a number with no open quote records and alerts nothing", async () => {
  const { w, deps } = world([quote({ status: "lost" })]);
  assert.equal(await handleIncoming(JOSH, { id: "AC1", text: "Hi" }, deps), "no open quote");
  assert.equal(w.events.length + w.alerts.length, 0);
});

test("a failed save throws, so the webhook answers 5xx, and the retry then alerts", async () => {
  const { w, deps } = world([quote()]);
  w.canSave = false;
  await assert.rejects(handleIncoming(JOSH, { id: "AC1", text: "Hi" }, deps));
  assert.equal(w.alerts.length, 0);
  w.canSave = true;
  assert.equal(await handleIncoming(JOSH, { id: "AC1", text: "Hi" }, deps), "alerted");
});

test("at most one alert every 2 hours, and every reply is still recorded", async () => {
  const { w, deps } = world([quote()]);
  const t0 = w.now;
  const at = async (minutes: number, id: string) => {
    w.now = t0 + minutes * 60_000;
    return handleIncoming(JOSH, { id, text: "Hi" }, deps);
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
  assert.equal(await handleIncoming(JOSH, { id: "A", text: "Hi" }, deps), "alert failed");
  w.alertWorks = true;
  assert.equal(await handleIncoming(JOSH, { id: "B", text: "Hello?" }, deps), "alerted");
});

test("the 2 hours are per customer, across their quotes", async () => {
  const jobs = [quote({ id: "job-a" })];
  const { w, deps } = world(jobs);
  assert.equal(await handleIncoming(JOSH, { id: "A", text: "Hi" }, deps), "alerted");
  w.now += 30 * 60_000;
  jobs.push(quote({ id: "job-b", quote_sent_at: "2026-11-07T15:10:00Z" }));
  assert.equal(await handleIncoming(JOSH, { id: "B", text: "Hi" }, deps), "recorded");
  assert.deepEqual(w.events.map((e) => e.quoteId), ["job-a", "job-b"]);
});

test("a reply the cron finds alerts, unless a webhook already brought it in on another job", async () => {
  const a = quote({ id: "job-a", quote_sent_at: "2026-11-05T00:00:00Z" });
  const b = quote({ id: "job-b" });
  const one = world([a, b]);
  assert.equal(await handleFound(b, { id: "A", text: "Hi" }, one.deps), "alerted");
  const two = world([a, b]);
  await handleIncoming(JOSH, { id: "A", text: "Hi" }, two.deps);
  two.w.now += 24 * 60 * 60_000;
  assert.equal(await handleFound(b, { id: "A", text: "Hi" }, two.deps), "recorded");
  assert.equal(two.w.alerts.length, 1);
  assert.deepEqual(two.w.events.map((e) => e.quoteId), ["job-a", "job-b"]);
});

// ── The alert ───────────────────────────────────────────────────────────────

const LINK = "https://raleighconcrete.net/job/abc";

test("alert: exactly the agreed three lines", () => {
  assert.equal(replyAlert("Josh Joyner", "I'm good. No thank you", LINK), `🔔 REPLY: Josh Joyner\n"I'm good. No thank you"\n${LINK}`);
});

test("alert: a photo with no text", () => {
  assert.equal(replyAlert("Josh Joyner", null, LINK), `🔔 REPLY: Josh Joyner\n(photo)\n${LINK}`);
  assert.equal(replyAlert("Josh Joyner", " \n ", LINK).split("\n")[1], "(photo)");
});

test("alert: long text is cut at 100 characters without splitting an emoji, and line breaks are flattened", () => {
  assert.equal(replyAlert("J", "x".repeat(100), LINK).split("\n")[1], `"${"x".repeat(100)}"`);
  assert.equal(replyAlert("J", "x".repeat(101), LINK).split("\n")[1], `"${"x".repeat(100)}…"`);
  assert.equal(replyAlert("J", "👍".repeat(150), LINK).split("\n")[1], `"${"👍".repeat(100)}…"`);
  assert.equal(replyAlert("J", "one\n\ntwo", LINK), `🔔 REPLY: J\n"one two"\n${LINK}`);
});

test("alert: the logged copy, which contractors can read, never has the customer's words", () => {
  assert.ok(replyAlertLogged("Josh Joyner", LINK).startsWith("🔔 REPLY: Josh Joyner\n"));
  // The server passes the words only to the text itself.
  const src = readFileSync(new URL("./quo-replies.ts", import.meta.url), "utf8");
  assert.match(src, /logBody: replyAlertLogged\(q\.name, link\)/);
});

// ── The backup check and the follow-up ──────────────────────────────────────

test("backup: only a text from the customer after the quote was sent counts, newest first", () => {
  const m = (id: string, direction: string, createdAt: string) => ({ id, direction, createdAt, text: id });
  const since = "2026-11-05T12:00:00+00:00";
  assert.equal(newestIncoming([m("before", "incoming", "2026-11-05T11:59:00Z"), m("ours", "outgoing", "2026-11-06T00:00:00Z")], since), null);
  assert.deepEqual(
    newestIncoming([m("first", "incoming", "2026-11-06T00:00:00Z"), m("last", "incoming", "2026-11-07T00:00:00Z"), m("mid", "incoming", "2026-11-06T09:00:00Z")], since),
    { id: "last", text: "last" },
  );
});

type Due = OpenQuote & { quote_followup_sent_at: string | null };

function cron(quotes: Due[], opts: { inQuo?: Reply; quoDown?: boolean; dbDown?: boolean } = {}) {
  const replied = new Set<string>();
  const sent: string[] = [];
  const found: Reply[] = [];
  const run = () =>
    runFollowups(quotes, {
      replied: async () => {
        if (opts.dbDown) throw new Error("HTTP 503");
        return replied;
      },
      findReply: async () => {
        if (opts.quoDown) throw new Error("Quo answered 503");
        return opts.inQuo ?? null;
      },
      onReply: async (q, r) => {
        replied.add(q.id);
        found.push(r);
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
  const c = cron([due()], { inQuo: { id: "AC9", text: "Can you do Friday?" } });
  assert.deepEqual(await c.run(), { sent: 0, paused: 1, deferred: 0 });
  assert.deepEqual(c.found.map((r) => r.id), ["AC9"]);
  assert.deepEqual(c.sent, []);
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
