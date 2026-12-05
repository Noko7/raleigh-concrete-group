// The Signing panel's line about the customer's link: a text held for quiet hours must read as "goes out in the
// morning", never as "couldn't be texted, send it yourself".
//
//   npm test
import { test } from "node:test";
import assert from "node:assert/strict";

import { customerLinkText } from "./signing-text.ts";

const AT = "2026-12-05T13:00:00.000Z";
const MORNING = "2026-12-05T13:00:00+00:00";

test("held for quiet hours reads as queued, with its send time", () => {
  assert.deepEqual(customerLinkText(AT, { ok: false, send_after: MORNING, sent_at: null, cancelled_at: null, attempts: 0 }), {
    state: "queued",
    sendAfter: MORNING,
    quietHours: true,
  });
});

test("a held text is queued even when the signing record wasn't stamped (sent before the fix)", () => {
  assert.equal(customerLinkText(null, { ok: false, send_after: MORNING }).state, "queued");
});

test("a failed queued send waiting to retry is queued, but not because of quiet hours", () => {
  assert.deepEqual(customerLinkText(AT, { ok: false, send_after: MORNING, sent_at: null, attempts: 1 }), {
    state: "queued",
    sendAfter: MORNING,
    quietHours: false,
  });
});

test("sent straight away, or flushed in the morning, is texted", () => {
  assert.equal(customerLinkText(AT, { ok: true }).state, "texted");
  assert.equal(customerLinkText(AT, { ok: true, send_after: MORNING, sent_at: AT }).state, "texted");
});

test("a held text staff cancelled is not texted, even though the record was stamped when it was queued", () => {
  assert.equal(customerLinkText(AT, { ok: false, send_after: MORNING, cancelled_at: AT }).state, "not_texted");
});

test("a held text that failed for good in the morning is not texted", () => {
  assert.equal(customerLinkText(AT, { ok: false, send_after: MORNING, sent_at: AT, attempts: 3 }).state, "not_texted");
});

test("an immediate send that failed is not texted", () => {
  assert.equal(customerLinkText(null, { ok: false }).state, "not_texted");
});

test("with no log row, the signing record decides", () => {
  assert.equal(customerLinkText(AT, null).state, "texted");
  assert.equal(customerLinkText(null, null).state, "not_texted");
});
