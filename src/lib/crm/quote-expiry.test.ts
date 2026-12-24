import assert from "node:assert/strict";
import { test } from "node:test";

import { expiryYmd, extendedYmd, extendRefusal, newExpiry } from "./quote-expiry.ts";

const at = new Date("2026-12-24T15:00:00Z");
const open = {
  status: "quoted",
  customer_response: null,
  quote_sent_at: "2026-12-01T15:00:00Z",
  quote_expires_at: "2026-12-31T15:00:00Z",
  archived_at: null,
};

test("only a sent, unanswered, open quote can be extended", () => {
  assert.equal(extendRefusal(open), null);
  assert.match(extendRefusal({ ...open, customer_response: "accepted", status: "approved" }) ?? "", /already approved/);
  assert.match(extendRefusal({ ...open, customer_response: "declined", status: "lost" }) ?? "", /declined/);
  // A decline the office reopened is still an answer until the quote is sent again.
  assert.match(extendRefusal({ ...open, customer_response: "declined" }) ?? "", /declined/);
  assert.match(extendRefusal({ ...open, quote_sent_at: null }) ?? "", /hasn't been sent/);
  assert.match(extendRefusal({ ...open, status: "lost" }) ?? "", /Lost/);
  assert.match(extendRefusal({ ...open, status: "scheduled" }) ?? "", /waiting on the customer/);
  assert.match(extendRefusal({ ...open, archived_at: "2026-12-02T00:00:00Z" }) ?? "", /waiting on the customer/);
  assert.match(extendRefusal({ ...open, quote_expires_at: null }) ?? "", /no expiration/);
});

test("days count from the current expiration, on the Raleigh calendar", () => {
  assert.equal(extendedYmd("2026-12-31T15:00:00Z", 7), "2027-01-07");
  // 9pm on the 30th in Raleigh is already the 31st in UTC.
  assert.equal(expiryYmd("2026-12-31T02:00:00Z"), "2026-12-30");
  assert.equal(extendedYmd("2026-12-31T02:00:00Z", 14), "2027-01-13");
});

test("the quote runs to the end of the chosen day, and extending again starts from that day", () => {
  const winter = newExpiry(open.quote_expires_at, "2027-01-07", at);
  assert.deepEqual(winter, { ok: true, expiresAt: "2027-01-08T04:59:59.000Z" });
  assert.equal(expiryYmd("2027-01-08T04:59:59.000Z"), "2027-01-07");
  assert.equal(extendedYmd("2027-01-08T04:59:59.000Z", 30), "2027-02-06");
  // Daylight time, and the two days the clocks change.
  assert.deepEqual(newExpiry(open.quote_expires_at, "2027-06-01", at), { ok: true, expiresAt: "2027-06-02T03:59:59.000Z" });
  assert.deepEqual(newExpiry(open.quote_expires_at, "2027-03-14", at), { ok: true, expiresAt: "2027-03-15T03:59:59.000Z" });
  assert.deepEqual(newExpiry(open.quote_expires_at, "2027-11-07", new Date("2027-01-01T15:00:00Z")), {
    ok: true,
    expiresAt: "2027-11-08T04:59:59.000Z",
  });
});

test("a date that isn't later, isn't real or is far off is refused", () => {
  const refused = (ymd: string, from = open.quote_expires_at) => {
    const r = newExpiry(from, ymd, at);
    return r.ok ? "" : r.error;
  };
  assert.match(refused("2026-12-31"), /after the current/);
  assert.match(refused("2026-12-30"), /after the current/);
  assert.match(refused("2026-12-20", "2026-12-10T15:00:00Z"), /already passed/);
  assert.match(refused("2027-12-25"), /within the next year/);
  for (const bad of ["", "2027-02-31", "01/07/2027", "2027-1-7"]) assert.match(refused(bad), /Pick a new/);
});
