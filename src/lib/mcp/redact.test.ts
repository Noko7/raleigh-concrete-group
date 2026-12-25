// What the connector masks before Claude sees it, and how search text is made safe for a database filter.
//
//   npm test
import { test } from "node:test";
import assert from "node:assert/strict";

import { phoneDigits, redactLinks, searchTerm, UUID } from "./redact.ts";

test("customer and crew link tokens are masked, the path kept", () => {
  const sent =
    "View it here:\nhttps://raleighconcrete.net/q/0000111122224333a444555566667777\n" +
    "Crew: https://raleighconcrete.net/job/aaaa1111bbbb4222cccc3333dddd4443 pay /pay/abcdefABCDEF123456 " +
    "sign /sign/Zz_9-abcdefghijk receipt /r/0123456789abcdef";
  const out = redactLinks(sent)!;
  assert.doesNotMatch(out, /00001111|aaaa1111|abcdefABCDEF|Zz_9|0123456789abcdef/);
  assert.match(out, /\/q\/\[link\]/);
  assert.match(out, /\/job\/\[link\]/);
});

test("signed query values are masked", () => {
  assert.equal(redactLinks("x.png?sig=abc123&w=640"), "x.png?sig=[redacted]&w=640");
  assert.equal(redactLinks(null), null);
});

test("ordinary text is untouched", () => {
  assert.equal(redactLinks("Quote is good for 30 days. Call (919) 873-3919."), "Quote is good for 30 days. Call (919) 873-3919.");
});

test("search text can't carry filter syntax", () => {
  assert.equal(searchTerm("Taylor"), "Taylor");
  assert.equal(searchTerm("a),status.eq.paid,(name.ilike.*"), "a status.eq.paid name.ilike.");
  assert.equal(searchTerm('x" ,name.eq.y\\'), "x name.eq.y");
  assert.equal(searchTerm("jane.doe@gmail.com"), "jane.doe@gmail.com");
  assert.equal(searchTerm('x"*:'), null);
  assert.equal(searchTerm("1909 Oak St #2"), "1909 Oak St #2");
  assert.equal(searchTerm(" "), null);
  assert.equal(searchTerm("Ñoño"), "Ñoño");
});

test("phone digits", () => {
  assert.equal(phoneDigits("919 555-0143"), "9195550143");
  assert.equal(phoneDigits("+1 919 555 0143"), "9195550143");
  assert.equal(phoneDigits("Taylor"), null);
});

test("job ids must be uuids", () => {
  const re = new RegExp(UUID);
  assert.ok(re.test("11111111-2222-4333-8444-555555555555"));
  assert.equal(re.test("11111111-2222-4333-8444-555555555555&select=*"), false);
});
