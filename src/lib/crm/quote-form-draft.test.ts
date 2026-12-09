// A quote someone is typing and hasn't sent, as the phone and the server keep it (quote-form-draft.ts).
//
// The server stores only what parseQuoteFormDraft returns, and whatever the phone sends is untrusted, so the
// parse is pinned down here: what it keeps, what it cuts, and what it refuses. Also which of two copies wins,
// and what the office is told the draft is worth.
//
// Same setup as fees.test.ts: Node's own runner, no framework.
//
//   npm test
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  draftSummary,
  isBlankDraft,
  newerDraft,
  OFFLINE_ATTEMPTS_MAX,
  parseOfflineAttempts,
  parseQuoteFormDraft,
  sameDraftContent,
  type QuoteFormDraft,
} from "./quote-form-draft.ts";

const NOW = Date.parse("2026-12-09T15:00:00Z");
const UUID = "0f8fad5b-d9cb-469f-a165-70867728950e";

const sections = {
  quote_scope: "Widen the walkway to 5 ft",
  quote_permits: "Not applicable",
  quote_prep: "",
  quote_pour: "",
  quote_cleanup: "",
  estimated_duration: "",
};

const base = (over: Record<string, unknown> = {}) => ({
  v: 1,
  editedAt: NOW - 60_000,
  price: "2400",
  what: "",
  sections,
  rows: [],
  pkgRows: [],
  ...over,
});

const parsed = (over: Record<string, unknown> = {}) => parseQuoteFormDraft(base(over), NOW) as QuoteFormDraft;

// ── What is kept ───────────────────────────────────────────────────────────

test("a well-formed draft comes back as typed", () => {
  const d = parsed({
    rows: [{ id: UUID, title: "Demo", description: "Old slab", amount: "400", required: true }],
    pkgRows: [{ title: "Concrete", description: "", amount: "2400", recommended: true }],
  });
  assert.equal(d.price, "2400");
  assert.equal(d.sections.quote_scope, "Widen the walkway to 5 ft");
  assert.deepEqual(d.rows, [{ id: UUID, title: "Demo", description: "Old slab", amount: "400", required: true }]);
  assert.deepEqual(d.pkgRows, [{ title: "Concrete", description: "", amount: "2400", recommended: true }]);
  assert.equal(d.editedAt, NOW - 60_000);
});

test("half-typed is the point: blank sections and an empty price are kept, not refused", () => {
  const d = parsed({ price: "", sections: { quote_scope: "Started" } });
  assert.equal(d.price, "");
  assert.equal(d.sections.quote_scope, "Started");
  assert.equal(d.sections.quote_pour, "");
});

// ── What is cut or dropped ─────────────────────────────────────────────────

test("unknown keys are dropped and strings are cut to the editors' limits", () => {
  const d = parseQuoteFormDraft(
    base({ evil: "<script>", price: "9".repeat(50), sections: { ...sections, estimated_duration: "d".repeat(500) } }),
    NOW,
  ) as Record<string, unknown> & QuoteFormDraft;
  assert.equal("evil" in d, false);
  assert.equal(d.price.length, 20);
  assert.equal(d.sections.estimated_duration.length, 200);
});

test("a cut never splits an emoji in half", () => {
  const d = parsed({ price: "1".repeat(19) + "👍👍" });
  assert.equal(Array.from(d.price).length, 20);
  assert.equal(d.price.endsWith("👍"), true);
});

test("too many rows: the extra ones are dropped", () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ title: `L${i}`, description: "", amount: "1", required: true }));
  const pkgRows = Array.from({ length: 9 }, (_, i) => ({ title: `P${i}`, description: "", amount: "1", recommended: false }));
  const d = parsed({ rows, pkgRows });
  assert.equal(d.rows.length, 12);
  assert.equal(d.pkgRows.length, 4);
});

test("a row id that isn't a uuid is forgotten, so the row saves as new rather than aiming at another", () => {
  const d = parsed({ rows: [{ id: "1 or 1=1", title: "x", description: "", amount: "1", required: false }] });
  assert.equal("id" in d.rows[0], false);
});

test("wrong types become blanks, and junk rows are skipped", () => {
  const d = parsed({ price: 2400, sections: "nope", rows: ["x", null, { title: 5, amount: 3, required: "yes" }] });
  assert.equal(d.price, "");
  assert.equal(d.sections.quote_scope, "");
  assert.deepEqual(d.rows, [{ title: "", description: "", amount: "", required: false }]);
});

// ── What is refused ────────────────────────────────────────────────────────

test("not a draft at all: refused", () => {
  for (const raw of [null, "x", 5, [], { v: 2, editedAt: NOW }, base({ editedAt: "yesterday" }), base({ editedAt: 0 })]) {
    assert.equal(parseQuoteFormDraft(raw, NOW), null, JSON.stringify(raw));
  }
});

test("a phone clock far in the future can't make a copy look newest forever", () => {
  const d = parsed({ editedAt: NOW + 365 * 24 * 60 * 60 * 1000 });
  assert.equal(d.editedAt, NOW + 24 * 60 * 60 * 1000);
});

// ── Blank, same, newer ─────────────────────────────────────────────────────

test("a draft with nothing typed is blank; one character is not", () => {
  const empty = parsed({ price: "", sections: {}, rows: [{ title: " ", description: "", amount: "", required: true }] });
  assert.equal(isBlankDraft(empty), true);
  assert.equal(isBlankDraft(parsed({ price: "", sections: { quote_cleanup: "x" } })), false);
  assert.equal(isBlankDraft(parsed({ price: "", sections: {}, pkgRows: [{ amount: "5" }] })), false);
});

test("two copies that differ only in when are the same draft", () => {
  assert.equal(sameDraftContent(parsed(), parsed({ editedAt: NOW - 1 })), true);
  assert.equal(sameDraftContent(parsed(), parsed({ price: "2500" })), false);
});

test("same content built in a different key order (the form's state vs a parse) is the same draft", () => {
  const a = parsed({ rows: [{ id: UUID, title: "Demo", description: "", amount: "4", required: true }] });
  const b: QuoteFormDraft = {
    pkgRows: [],
    rows: [{ required: true, amount: "4", description: "", title: "Demo", id: UUID }],
    sections: Object.fromEntries(Object.entries(a.sections).reverse()) as QuoteFormDraft["sections"],
    what: "",
    price: "2400",
    editedAt: 1,
    v: 1,
  };
  assert.equal(sameDraftContent(a, b), true);
  b.rows[0].required = false;
  assert.equal(sameDraftContent(a, b), false);
});

test("of the phone's copy and the server's, the one typed last wins; either may be missing", () => {
  const older = parsed({ editedAt: NOW - 10_000, price: "1" });
  const newer = parsed({ editedAt: NOW - 1_000, price: "2" });
  assert.equal(newerDraft(older, newer), newer);
  assert.equal(newerDraft(newer, older), newer);
  assert.equal(newerDraft(null, older), older);
  assert.equal(newerDraft(older, null), older);
  assert.equal(newerDraft(null, null), null);
});

// ── What the office is told ────────────────────────────────────────────────

test("summary: a single price, and how many sections are written", () => {
  assert.deepEqual(draftSummary(parsed()), { price: 2400, sectionsDone: 2, sectionsTotal: 6 });
  assert.equal(draftSummary(parsed({ price: "" })).price, null);
  assert.equal(draftSummary(parsed({ price: "abc" })).price, null);
});

test("summary: line items own the price, as they do on the form", () => {
  const d = parsed({
    price: "9999",
    rows: [
      { title: "Slab", description: "", amount: "2000", required: true },
      { title: "Sealer", description: "", amount: "150.5", required: false },
    ],
  });
  assert.equal(draftSummary(d).price, 2150.5);
});

test("summary: a choice is priced off the recommended option, plus line items", () => {
  const d = parsed({
    price: "",
    rows: [{ title: "Permit", description: "", amount: "100", required: true }],
    pkgRows: [
      { title: "Concrete", description: "", amount: "3000", recommended: false },
      { title: "Pavers", description: "", amount: "4000", recommended: true },
    ],
  });
  assert.equal(draftSummary(d).price, 4100);
  d.pkgRows[1].recommended = false;
  assert.equal(draftSummary(d).price, 3100);
});

test("summary: a lone priced option is not a choice, so the typed price stands", () => {
  const d = parsed({ price: "500", pkgRows: [{ title: "Only", description: "", amount: "800", recommended: true }] });
  assert.equal(draftSummary(d).price, 500);
});

// ── Send presses with no signal ────────────────────────────────────────────

test("offline send times: kept, sorted, deduplicated to the second, as ISO", () => {
  const at = NOW - 3_600_000;
  assert.deepEqual(parseOfflineAttempts([at + 200, at, at + 60_000], NOW), [
    new Date(at).toISOString(),
    new Date(at + 60_000).toISOString(),
  ]);
});

test("offline send times: junk, the future and the ancient are dropped; at most the latest few", () => {
  assert.deepEqual(parseOfflineAttempts("x", NOW), []);
  assert.deepEqual(parseOfflineAttempts([NaN, "1", NOW + 3_600_000, NOW - 30 * 24 * 3_600_000], NOW), []);
  const many = Array.from({ length: 25 }, (_, i) => NOW - (25 - i) * 60_000);
  const kept = parseOfflineAttempts(many, NOW);
  assert.equal(kept.length, OFFLINE_ATTEMPTS_MAX);
  assert.equal(kept.at(-1), new Date(NOW - 60_000).toISOString());
});
