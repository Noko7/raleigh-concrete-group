// A change order's breakdown: what a change starts from, and when it counts as
// a change at all.
//
// A change to an agreed job is what the customer approves, and approving it
// replaces the job's line items. So the two questions worth pinning down are
// "which lines is the job made of today" (the change is prefilled from them)
// and "has the breakdown actually changed" (a same-total change is only sent
// when it has).
//
// Same setup as fees.test.ts: Node's own runner, no framework.
//
//   npm test
import { test } from "node:test";
import assert from "node:assert/strict";

import { approvalCreditCents, boughtLines, changeStartLines, changeTotalFromLines, optionsTotal, sameChangeLines } from "./constants.ts";

const opt = (
  title: string,
  amount: number | string,
  required: boolean,
  customer_response: "accepted" | "declined" | null = null,
  description: string | null = null,
) => ({ title, amount, required, customer_response, description });

test("the job is made of its required lines plus the extras they said yes to", () => {
  const lines = boughtLines([
    opt("Materials", "4200.00", true, "accepted", "4,000 psi concrete"),
    opt("Labor", 3800, true, "accepted"),
    opt("Sealer coat", 450, false, "accepted"),
    opt("Sidewalk", 1200, false, "declined"),
  ]);
  assert.deepEqual(lines, [
    { title: "Materials", description: "4,000 psi concrete", amount: 4200 },
    { title: "Labor", description: null, amount: 3800 },
    { title: "Sealer coat", description: null, amount: 450 },
  ]);
  // A declined extra is not part of the job, so it is not part of the total.
  assert.equal(optionsTotal(lines), 8450);
});

test("an unanswered extra is not part of the job", () => {
  assert.deepEqual(boughtLines([opt("Sealer coat", 450, false, null)]), []);
});

test("a one-price job has no lines to start from", () => {
  assert.deepEqual(boughtLines([]), []);
});

test("an empty description reads the same as none", () => {
  assert.equal(
    sameChangeLines(
      [{ title: "Labor", description: "", amount: 3800 }],
      [{ title: "Labor", description: null, amount: 3800 }],
    ),
    true,
  );
});

test("moving money between lines is a change, even at the same total", () => {
  const before = [
    { title: "Materials", description: null, amount: 4200 },
    { title: "Labor", description: null, amount: 3800 },
  ];
  const after = [
    { title: "Materials", description: null, amount: 4000 },
    { title: "Labor", description: null, amount: 4000 },
  ];
  assert.equal(optionsTotal(before), optionsTotal(after));
  assert.equal(sameChangeLines(before, after), false);
});

test("a renamed, reordered, added or removed line is a change", () => {
  const base = [
    { title: "Materials", description: null, amount: 4200 },
    { title: "Labor", description: null, amount: 3800 },
  ];
  assert.equal(sameChangeLines(base, [{ ...base[0], title: "Concrete" }, base[1]]), false);
  assert.equal(sameChangeLines(base, [base[1], base[0]]), false);
  assert.equal(sameChangeLines(base, [...base, { title: "Permits", description: null, amount: 0 }]), false);
  assert.equal(sameChangeLines(base, [base[0]]), false);
  // Dropping every line puts the job back to one price.
  assert.equal(sameChangeLines(base, []), false);
});

test("amounts compare as money whether they arrive as text or numbers", () => {
  assert.equal(
    sameChangeLines(
      [{ title: "Labor", description: null, amount: 3800 }],
      [{ title: "Labor", description: null, amount: "3800.00" as unknown as number }],
    ),
    true,
  );
});

// ── Where a change starts ───────────────────────────────────────────────────
// The bug this guards: Dave's $8,000 patio needed $1,390 more materials. The
// breakdown started empty, so one "Materials $1,390" line became the whole new
// price and the screen offered to refund him $2,610.

test("a one-price job starts from its agreed total, so a new line adds to it", () => {
  const start = changeStartLines([], "8000.00", "Patio");
  assert.deepEqual(start, [{ title: "Patio, as approved", description: null, amount: 8000 }]);
  const withMaterials = [...start, { title: "Materials", description: null, amount: 1390 }];
  assert.equal(optionsTotal(withMaterials), 9390);
  // Untouched, it is the same job: not a change.
  assert.equal(sameChangeLines(start, changeStartLines([], 8000, "Patio")), true);
});

test("a job with its own lines starts from those lines", () => {
  const bought = [
    { title: "Materials", description: null, amount: 4200 },
    { title: "Labor", description: null, amount: 3800 },
  ];
  assert.deepEqual(changeStartLines(bought, 8000, "Patio"), bought);
});

test("no service name still reads as a sentence; no price starts empty", () => {
  assert.equal(changeStartLines([], 500, null)[0].title, "Original job, as approved");
  assert.equal(changeStartLines([], "  ", " ")[0]?.title ?? null, null);
  assert.deepEqual(changeStartLines([], null, "Patio"), []);
});

// The $150 approval credit: the job's lines are full prices and quote_amount is after the credit, so a change
// order carries the credit as its own row. Before, a change built from the lines quietly charged it back.
test("approval credit: a one-price job's line is the agreed total plus the credit", () => {
  // Agreed $7,850 after a $150 credit: the line is the $8,000 they were quoted, the credit comes off below.
  const start = changeStartLines([], "7850.00", "Patio", 15000);
  assert.deepEqual(start, [{ title: "Patio, as approved", description: null, amount: 8000 }]);
  assert.equal(changeTotalFromLines(start, 15000), 7850, "untouched: the same total they agreed to");
  // Same job plus $1,390 of materials: up by exactly that, the credit kept.
  assert.equal(changeTotalFromLines([...start, { title: "Materials", description: null, amount: 1390 }], 15000), 9240);
  // No credit: as before.
  assert.deepEqual(changeStartLines([], "7850.00", "Patio", 0), [{ title: "Patio, as approved", description: null, amount: 7850 }]);
  assert.deepEqual(changeStartLines([], "7850.00", "Patio"), changeStartLines([], "7850.00", "Patio", 0));
});

test("approval credit: a job with lines keeps them at full price, and the total is their sum less the credit", () => {
  const bought = [
    { title: "Materials", description: null, amount: 4200 },
    { title: "Labor", description: null, amount: 3800 },
  ];
  // The lines don't move: the credit is never spread into them.
  assert.deepEqual(changeStartLines(bought, 7850, "Patio", 15000), bought);
  assert.equal(changeTotalFromLines(bought, 15000), 7850);
  assert.equal(changeTotalFromLines(bought, 0), optionsTotal(bought));
  // Cents add up exactly, as the database checks them (string amounts as stored).
  assert.equal(changeTotalFromLines([{ amount: "0.10" }, { amount: "0.20" }, { amount: "150.05" }], 15000), 0.35);
  // Lines under the credit come out negative, which the server refuses.
  assert.ok(changeTotalFromLines([{ amount: 100 }], 15000) < 0);
});

test("approval credit: read as whole cents, anything unusable is none", () => {
  assert.equal(approvalCreditCents({ approval_credit_cents: 15000 }), 15000);
  assert.equal(approvalCreditCents({ approval_credit_cents: 9999.6 }), 10000);
  assert.equal(approvalCreditCents({ approval_credit_cents: null }), 0);
  assert.equal(approvalCreditCents({}), 0);
  assert.equal(approvalCreditCents({ approval_credit_cents: -5 }), 0);
  assert.equal(approvalCreditCents({ approval_credit_cents: Number.NaN }), 0);
});

test("approval credit: a job under the credit still starts from what they were quoted", () => {
  // A $100 job took the credit and came to $0: its line is the $100, the $100 credit comes off below.
  const start = changeStartLines([], "0.00", "Repair", 10000);
  assert.deepEqual(start, [{ title: "Repair, as approved", description: null, amount: 100 }]);
  assert.equal(changeTotalFromLines(start, 10000), 0);
  // Adding $500 of work raises the total by $500, not $400.
  assert.equal(changeTotalFromLines([...start, { title: "Extra", description: null, amount: 500 }], 10000), 500);
  // Nothing agreed and no credit: still empty.
  assert.deepEqual(changeStartLines([], "0.00", "Repair", 0), []);
});
