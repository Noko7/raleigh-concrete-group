// "Did the quote reach them?", read from the record (quote-status.ts): the quote text's log row, and Send presses
// that didn't go. The owner's job page puts the answer in its status card, so the reading is pinned down here.
//
// Same setup as fees.test.ts: Node's own runner, no framework.
//
//   npm test
import { test } from "node:test";
import assert from "node:assert/strict";

import { lastUnsentPress, latestQuoteText } from "./quote-status.ts";

const row = (over: Record<string, unknown> = {}) => ({
  created_at: "2026-11-23T21:00:00Z",
  kind: "quote_ready",
  role: "customer",
  to_phone: "+19196064558",
  ok: true,
  detail: null,
  send_after: null,
  sent_at: null,
  cancelled_at: null,
  ...over,
});

// ── The quote text ─────────────────────────────────────────────────────────

test("no quote text at all: none, whatever else was texted", () => {
  assert.deepEqual(latestQuoteText([row({ kind: "visit_reminder" }), row({ role: "owner" })], "(919) 606-4558"), {
    state: "none",
  });
});

test("accepted by the provider: texted", () => {
  assert.deepEqual(latestQuoteText([row()], "(919) 606-4558"), {
    state: "texted",
    at: "2026-11-23T21:00:00Z",
    to: "+19196064558",
  });
});

test("held for quiet hours, then flushed: queued until it goes, texted at the time it went", () => {
  const held = row({ ok: false, send_after: "2026-11-24T13:00:00Z" });
  assert.equal(latestQuoteText([held], "919-606-4558").state, "queued");
  const flushed = { ...held, ok: true, sent_at: "2026-11-24T13:00:40Z" };
  assert.deepEqual(latestQuoteText([flushed], "919-606-4558"), {
    state: "texted",
    at: "2026-11-24T13:00:40Z",
    to: "+19196064558",
  });
});

test("refused by the provider: failed, with its reason", () => {
  const s = latestQuoteText([row({ ok: false, detail: "Insufficient credit" })], "+19196064558");
  assert.deepEqual(s, { state: "failed", at: "2026-11-23T21:00:00Z", to: "+19196064558", detail: "Insufficient credit" });
});

test("called back before it went: cancelled", () => {
  const s = latestQuoteText([row({ ok: false, send_after: "2026-11-24T13:00:00Z", cancelled_at: "2026-11-23T22:00:00Z" })], null);
  assert.equal(s.state, "cancelled");
});

test("the newest quote text counts: a retry that worked follows a failure", () => {
  const failed = row({ ok: false, created_at: "2026-11-23T21:00:00Z" });
  const retried = row({ ok: true, created_at: "2026-11-23T21:05:00Z" });
  assert.equal(latestQuoteText([failed, retried], "+19196064558").state, "texted");
  assert.equal(latestQuoteText([retried, failed], "+19196064558").state, "texted");
});

test("a copy to the second number can't hide a failure to the customer", () => {
  const own = row({ ok: false, detail: "Landline", created_at: "2026-11-23T21:00:00Z" });
  const copy = row({ ok: true, to_phone: "+19195550142", created_at: "2026-11-23T21:00:01Z" });
  assert.equal(latestQuoteText([own, copy], "(919) 606-4558").state, "failed");
});

test("corrections and added options are quote texts too", () => {
  for (const kind of ["quote_updated", "quote_option_added"]) {
    assert.equal(latestQuoteText([row({ kind })], null).state, "texted", kind);
  }
});

// ── Send presses that didn't go ────────────────────────────────────────────

const ev = (type: string, meta: Record<string, unknown> | null, created_at: string, actor: string | null = "mike") => ({
  type,
  meta,
  created_at,
  actor,
});

test("no presses: null", () => {
  assert.equal(lastUnsentPress([ev("quote_sent", { amount: 1 }, "2026-11-23T21:00:00Z")]), null);
});

test("a refusal, with the reason the sender was shown", () => {
  const p = lastUnsentPress([ev("quote_send_refused", { reason: "Fill in every section" }, "2026-11-23T21:00:00Z")]);
  assert.deepEqual(p, { at: "2026-11-23T21:00:00Z", kind: "refused", reason: "Fill in every section", actor: "mike" });
});

test("a server error is its own kind: it may have got partway", () => {
  const p = lastUnsentPress([ev("quote_send_refused", { reason: "x", error: true }, "2026-11-23T21:00:00Z")]);
  assert.equal(p?.kind, "error");
});

test("the duplicate guard isn't a missing quote: left out", () => {
  assert.equal(lastUnsentPress([ev("quote_send_refused", { reason: "already", duplicate: true }, "2026-11-23T21:00:00Z")]), null);
});

test("a no-signal press is dated when it was pressed, not when the phone reported it", () => {
  const p = lastUnsentPress([
    ev("quote_send_unreached", { at: ["2026-11-23T19:40:00.000Z", "2026-11-23T19:42:00.000Z"] }, "2026-11-24T14:00:00Z"),
  ]);
  assert.deepEqual(p, { at: "2026-11-23T19:42:00.000Z", kind: "unreached", reason: null, actor: "mike" });
});

test("the latest press wins, and `after` drops presses before a time", () => {
  const events = [
    ev("quote_send_refused", { reason: "later" }, "2026-11-23T21:00:00Z"),
    ev("quote_send_unreached", { at: ["2026-11-23T19:42:00.000Z"] }, "2026-11-24T14:00:00Z"),
  ];
  assert.equal(lastUnsentPress(events)?.reason, "later");
  assert.equal(lastUnsentPress(events, "2026-11-23T22:00:00Z"), null);
  assert.equal(lastUnsentPress(events, "2026-11-23T20:00:00Z")?.reason, "later");
});
