// The preview card on a crew job link: only initials and the job type, escaped, and a steady colour per job.
//
//   npm test
import { test } from "node:test";
import assert from "node:assert/strict";

import { colourFor, initialsOf, JOB_TOKEN, previewHtml, previewTitle, serviceFontSize, serviceLabel } from "./link-preview.ts";

test("initials: first and last word, letters only", () => {
  assert.equal(initialsOf("Molly Fairbanks"), "MF");
  assert.equal(initialsOf("sam parker"), "SP");
  assert.equal(initialsOf("Cher"), "C");
  assert.equal(initialsOf("Mary Ann de la Cruz"), "MC");
  assert.equal(initialsOf("Rita d'Example"), "RD");
  assert.equal(initialsOf("  "), "?");
  assert.equal(initialsOf(null), "?");
  assert.equal(initialsOf("José Ñúñez"), "JÑ");
  assert.equal(initialsOf("<script> 123"), "S");
});

test("job type label", () => {
  assert.equal(serviceLabel("Front/Back Porch"), "Front/Back Porch");
  assert.equal(serviceLabel(""), "Job");
  assert.equal(serviceLabel(null), "Job");
  assert.equal(previewTitle("Taylor Reed", "Driveway"), "TR · Driveway");
});

test("tokens and colours", () => {
  assert.ok(JOB_TOKEN.test("aaaa1111bbbb4222cccc3333dddd4443"));
  assert.equal(JOB_TOKEN.test("aaaa1111bbbb4222cccc3333dddd444"), false);
  assert.equal(JOB_TOKEN.test("../../etc/passwd"), false);
  assert.equal(colourFor("abc"), colourFor("abc"));
  assert.match(colourFor("aaaa1111bbbb4222cccc3333dddd4443"), /^#[0-9a-f]{6}$/);
});

test("the page carries only the title, escaped, and sends people to sign in", () => {
  const html = previewHtml({ title: 'A"B <x> · Patio', imageUrl: "https://x/i?v=1&w=2", next: "/job/abc" });
  assert.match(html, /og:title" content="A&quot;B &lt;x&gt; · Patio"/);
  assert.match(html, /og:image" content="https:\/\/x\/i\?v=1&amp;w=2"/);
  assert.match(html, /url=\/crm\/login\?next=%2Fjob%2Fabc/);
  assert.doesNotMatch(html, /<x>/);
});

test("long job types get smaller text", () => {
  assert.equal(serviceFontSize("Patio"), 96);
  assert.ok(serviceFontSize("Front/Back Porch") < serviceFontSize("Driveway"));
  assert.ok(serviceFontSize("Commercial Sidewalks & Walkways") <= 54);
});
