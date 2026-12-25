import assert from "node:assert/strict";
import { test } from "node:test";

import { customerTextsHeld, holdReason, isNoTextDay, nextSendableAt } from "./clock.ts";

const next = (iso: string) => nextSendableAt(new Date(iso)).toISOString();

test("no customer texts on Christmas Eve, Christmas or New Year's Day, on the Raleigh calendar, every year", () => {
  // Midnight Eastern is 05:00 UTC.
  assert.equal(isNoTextDay(new Date("2026-12-24T04:59:59Z")), false);
  assert.equal(isNoTextDay(new Date("2026-12-24T05:00:00Z")), true);
  assert.equal(isNoTextDay(new Date("2026-12-26T04:59:59Z")), true);
  assert.equal(isNoTextDay(new Date("2026-12-26T05:00:00Z")), false);
  assert.equal(isNoTextDay(new Date("2027-01-01T04:59:59Z")), false);
  assert.equal(isNoTextDay(new Date("2027-01-01T05:00:00Z")), true);
  assert.equal(isNoTextDay(new Date("2027-01-02T05:00:00Z")), false);
  assert.equal(isNoTextDay(new Date("2030-12-25T17:00:00Z")), true);
  assert.equal(customerTextsHeld(new Date("2026-12-24T17:00:00Z")), true);
  assert.equal(customerTextsHeld(new Date("2026-12-31T17:00:00Z")), false);
});

test("a held text goes out at 8am on the next day customers are texted", () => {
  const boxingDay = "2026-12-26T13:00:00.000Z";
  // The evening before, before 8am, midday, both days, and the small hours of the 26th.
  for (const at of ["2026-12-24T01:00:00Z", "2026-12-24T11:00:00Z", "2026-12-24T17:00:00Z", "2026-12-25T17:00:00Z", "2026-12-26T06:00:00Z"]) {
    assert.equal(next(at), boxingDay, at);
  }
  assert.equal(next("2027-01-01T01:00:00Z"), "2027-01-02T13:00:00.000Z");
  assert.equal(next("2027-01-01T17:00:00Z"), "2027-01-02T13:00:00.000Z");
});

test("ordinary days are unchanged", () => {
  assert.equal(next("2026-12-23T17:00:00Z"), "2026-12-23T17:00:00.000Z");
  assert.equal(next("2026-12-31T17:00:00Z"), "2026-12-31T17:00:00.000Z");
  assert.equal(next("2026-12-28T11:00:00Z"), "2026-12-28T13:00:00.000Z");
  assert.equal(next("2026-12-29T01:00:00Z"), "2026-12-29T13:00:00.000Z");
  assert.equal(next("2026-07-02T01:00:00Z"), "2026-07-02T12:00:00.000Z");
});

test("the reason given is the holiday from the evening before it until it ends, and quiet hours otherwise", () => {
  const why = (iso: string) => holdReason(new Date(iso));
  assert.equal(why("2026-12-23T17:00:00Z"), null);
  assert.equal(why("2026-12-24T01:00:00Z"), "holiday"); // 8pm on the 23rd
  assert.equal(why("2026-12-24T17:00:00Z"), "holiday");
  assert.equal(why("2026-12-26T01:00:00Z"), "holiday"); // 8pm on the 25th
  assert.equal(why("2026-12-26T06:00:00Z"), "quiet"); // 1am on the 26th
  assert.equal(why("2027-01-01T01:00:00Z"), "holiday"); // 8pm on New Year's Eve
  assert.equal(why("2027-01-01T17:00:00Z"), "holiday");
  assert.equal(why("2026-12-29T01:00:00Z"), "quiet");
});
