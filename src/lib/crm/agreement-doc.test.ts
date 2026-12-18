// The customer agreement: what a draft says, what can't be sent, how it renders for DocuSeal, and how two versions
// differ. A wrong figure or a missing clause here goes out for a legal signature, so it is pinned down.
//
//   npm test
import { test } from "node:test";
import assert from "node:assert/strict";

import { REPAIR_SEED, STANDARD_SEED, defaultTemplateNameFor } from "./template-seeds.ts";
import {
  BUILTIN_STANDARD,
  linesTotalCents,
  addCustomBlock,
  parseSnapshot,
  parseTemplateBody,
  type TemplateSnapshot,
  diffVersions,
  diffWords,
  draftAgreement,
  draftInputFromJob,
  jobDepositCents,
  paymentsReceived,
  priceSummary,
  setTaxMode,
  refreshFromJob,
  editedBlocks,
  parseBody,
  renderAgreementHtml,
  sendProblems,
  textToHtml,
  toggleClause,
  type DraftInput,
} from "./agreement-doc.ts";

const input = (over: Partial<DraftInput> = {}): DraftInput => ({
  today: "2026-10-31",
  quote: {
    name: "Josh  Joyner",
    phone: "+19195550100",
    email: "josh@example.com",
    address: "5604 Merion Station Drive",
    city: "Apex",
    quote_scope: "New 12x20 patio, broom finish.",
    quote_permits: "N/A",
    quote_prep: "Remove grass, 4 in. gravel base.",
    quote_pour: "4 in. 3500 PSI with fiber.",
    quote_cleanup: "Haul all debris.",
    estimated_duration: "2 days",
  },
  boughtLines: ["Patio, 240 sq ft", "Sealer"],
  contractor: { full_name: "Mike Smith", business_name: "Smith Concrete LLC", license_number: "L-123", phone: "9195550199", payment_methods: ["zelle", "check"] },
  totalCents: 850000,
  depositCents: 425000,
  taxMode: "plus_tax",
  optionalClauses: [],
  replacesSignedOn: null,
  ...over,
});

test("draft: values come from the job and the contractor", () => {
  const d = draftAgreement(input());
  assert.equal(d.values.customer_name, "Josh  Joyner".trim());
  assert.equal(d.values.customer_phone, "(919) 555-0100");
  assert.equal(d.values.job_address, "5604 Merion Station Drive, Apex");
  assert.equal(d.values.contractor_name, "Smith Concrete LLC");
  assert.equal(d.values.contractor_phone, "(919) 555-0199");
  assert.deepEqual(d.values.payment_methods, ["zelle", "check"]);
  assert.equal(d.values.total_cents, 850000);
});

test("draft: the six work sections in order, the lines bought printed under Scope", () => {
  const d = draftAgreement(input());
  assert.deepEqual(
    d.blocks.filter((b) => b.kind === "work").map((b) => b.id),
    ["work.scope", "work.permits", "work.prep", "work.pour", "work.cleanup", "work.duration"],
  );
  assert.equal(d.blocks[0].text, "New 12x20 patio, broom finish.\n\n- Patio, 240 sq ft\n- Sealer");
  assert.equal(d.blocks[5].text, "2 days");
});

test("draft: required clauses always, optional ones only when switched on", () => {
  const plain = draftAgreement(input()).blocks.map((b) => b.id);
  assert.ok(plain.includes("clause.warranty") && plain.includes("clause.authorization"));
  assert.ok(!plain.includes("clause.repair"));
  const repair = draftAgreement(input({ optionalClauses: ["clause.repair", "clause.insurance"] })).blocks.map((b) => b.id);
  assert.ok(repair.indexOf("clause.repair") < repair.indexOf("clause.warranty"), "template order kept");
  assert.ok(repair.includes("clause.insurance"));
});

test("draft: an amended agreement says what it replaces", () => {
  const d = draftAgreement(input({ replacesSignedOn: "2026-10-20", taxMode: "includes_tax" }));
  const html = renderAgreementHtml(d);
  assert.ok(html.includes("AMENDED AGREEMENT: replaces the version signed on October 20, 2026"));
  assert.ok(html.includes("(includes all sales tax and fees)"));
  assert.ok(d.blocks.find((b) => b.id === "clause.authorization")!.text.includes("replaces the version signed earlier"));
});

test("toggle: optional clauses on and off in place; required ones can't be removed", () => {
  const d = draftAgreement(input());
  const on = toggleClause(d, "clause.liability", true);
  const ids = on.blocks.map((b) => b.id);
  assert.ok(ids.indexOf("clause.liability") < ids.indexOf("clause.cancel"));
  assert.deepEqual(toggleClause(on, "clause.liability", false).blocks.map((b) => b.id), d.blocks.map((b) => b.id));
  assert.equal(toggleClause(d, "clause.warranty", false), d);
});

test("custom sections sit just before Authorization, numbered", () => {
  const d = addCustomBlock(addCustomBlock(draftAgreement(input()), "Access", "Gate code 1234"), "", "Dog in yard");
  const ids = d.blocks.map((b) => b.id);
  assert.deepEqual(ids.slice(-3), ["custom.1", "custom.2", "clause.authorization"]);
  assert.equal(d.blocks.find((b) => b.id === "custom.2")!.title, "Additional terms");
});

test("send checks: a draft with holes can't go out", () => {
  const ok = draftAgreement(input());
  assert.deepEqual(sendProblems(ok), []);
  const bad = draftAgreement(input({ contractor: null, totalCents: 0, quote: { ...input().quote, quote_permits: "" } }));
  const fields = sendProblems(bad).map((p) => p.field);
  assert.ok(fields.includes("contractor_name"));
  assert.ok(!fields.includes("contractor_license"), "a license # is optional");
  assert.ok(fields.includes("total_cents"));
  assert.ok(fields.includes("work.permits"));
});

test("render: money, balance, signature fields for both roles, initials per repair item", () => {
  const html = renderAgreementHtml(draftAgreement(input({ optionalClauses: ["clause.repair"] })));
  assert.ok(html.includes("$8,500.00 (plus tax &amp; any permit fees)"));
  assert.ok(html.includes("<th>Balance due at completion</th><td>$4,250.00</td>"));
  assert.equal((html.match(/<signature-field /g) ?? []).length, 2);
  assert.ok(html.includes('role="Contractor"') && html.includes('role="Customer"'));
  assert.equal((html.match(/<initials-field /g) ?? []).length, 4);
  // One box per accepted method, for the customer, never required (they tick as many as they like).
  assert.match(html, /<checkbox-field name="Pays by Zelle" role="Customer"[^>]*><\/checkbox-field> Zelle/);
  assert.match(html, /<checkbox-field name="Pays by Check" role="Customer"[^>]*><\/checkbox-field> Check/);
  assert.ok(!html.includes('name="Pays by Venmo"'), "only the contractor's methods");
  // DocuSeal makes a field required unless told otherwise: every payment box must say required="false".
  const boxes = html.match(/<checkbox-field[^>]*>/g) ?? [];
  assert.ok(boxes.length >= 2 && boxes.every((b) => b.includes('required="false"')));
});

test("render: anything typed is text, never markup or a field", () => {
  const evil = draftAgreement(input({ quote: { ...input().quote, quote_scope: '<signature-field role="Customer"></signature-field><script>x</script> **bold**' } }));
  const html = renderAgreementHtml(evil);
  assert.equal((html.match(/<signature-field /g) ?? []).length, 2, "no extra signature field");
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("<strong>bold</strong>"));
});

test("text: paragraphs and bullets", () => {
  assert.equal(textToHtml("One\n\nTwo\n- a\n- b\nThree"), "<p>One</p><p>Two</p><ul><li>a</li><li>b</li></ul><p>Three</p>");
});

test("diff: words, values and blocks between two versions", () => {
  assert.deepEqual(diffWords("pour 4 in slab", "pour 5 in slab"), [
    { op: "same", text: "pour " },
    { op: "del", text: "4" },
    { op: "add", text: "5" },
    { op: "same", text: " in slab" },
  ]);
  const a = draftAgreement(input());
  const b = toggleClause({ ...a, values: { ...a.values, tax_mode: "includes_tax" as const }, blocks: a.blocks.map((x) => (x.id === "work.duration" ? { ...x, text: "3 days" } : x)) }, "clause.insurance", true);
  const changes = diffVersions(a, b);
  assert.deepEqual(
    changes.map((c) => (c.kind === "value" ? `value:${c.key}` : `${c.change}:${c.id}`)),
    ["value:tax_mode", "edited:work.duration", "added:clause.insurance"],
  );
  assert.deepEqual(diffVersions(a, a), []);
  assert.deepEqual(editedBlocks(b), ["work.duration"]);
});

test("parse: a saved body round-trips; anything malformed is refused", () => {
  const d = draftAgreement(input());
  assert.deepEqual(parseBody(JSON.parse(JSON.stringify(d))), d);
  assert.equal(parseBody({ ...d, values: { ...d.values, total_cents: 1.5 } }), null);
  assert.equal(parseBody({ ...d, blocks: [...d.blocks, d.blocks[0]] }), null, "duplicate block id");
  assert.equal(parseBody({ ...d, blocks: [{ ...d.blocks[0], id: "x.<b>" }] }), null);
  assert.equal(parseBody(null), null);
});

test("from a job: package then accepted options as priced line items (not under Scope); the job's deposit target wins; the template decides the clauses", () => {
  const base = input();
  const di = draftInputFromJob({
    today: "2026-10-31",
    quote: { ...base.quote, service: "Concrete repair", deposit_target_cents: 300000 },
    options: [
      { title: "Sealer", description: null, amount: "350.00", required: false, customer_response: "accepted" },
      { title: "Steps", description: "3 risers", amount: 900, required: false, customer_response: "declined" },
      { title: "Base", description: "4 in gravel", amount: 1150.5, required: true, customer_response: null },
    ],
    packages: [{ title: "Premium", description: "Stamped", amount: "6999.50", customer_response: "accepted" }],
    contractor: base.contractor,
    totalCents: 850000,
  });
  assert.deepEqual(di.boughtLines, []);
  assert.deepEqual(di.lineItems, [
    { title: "Premium", description: "Stamped", amount_cents: 699950 },
    { title: "Sealer", description: "", amount_cents: 35000 },
    { title: "Base", description: "4 in gravel", amount_cents: 115050 },
  ]);
  const d = draftAgreement(di);
  assert.equal(d.blocks[0].text, base.quote.quote_scope, "lines aren't repeated under Scope");
  assert.deepEqual(d.values.line_items, d.values.line_items_base);
  assert.deepEqual(sendProblems(d), [], "the lines add up to the total");
  assert.equal(di.depositCents, 300000);
  assert.equal(di.optionalClauses, undefined);
  assert.equal(di.taxMode, undefined);
  const half = draftInputFromJob({ today: "2026-10-31", quote: { ...base.quote, service: "Patio" }, options: [], packages: [], contractor: null, totalCents: 100001 });
  assert.equal(half.depositCents, 50001);
});

test("refresh from the job: new money and untouched sections come in; edits and editor choices stay", () => {
  const old = draftAgreement(input());
  const edited = {
    ...old,
    values: { ...old.values, tax_mode: "includes_tax" as const },
    blocks: old.blocks.map((b) => (b.id === "work.pour" ? { ...b, text: "5 in. slab" } : b)),
  };
  const fresh = draftAgreement(input({ totalCents: 900000, quote: { ...input().quote, quote_cleanup: "Haul and sweep.", quote_pour: "4 in. 4000 PSI" } }));
  const r = refreshFromJob(edited, fresh);
  assert.equal(r.values.total_cents, 900000);
  assert.equal(r.values.tax_mode, "includes_tax");
  assert.equal(r.blocks.find((b) => b.id === "work.cleanup")!.text, "Haul and sweep.");
  assert.equal(r.blocks.find((b) => b.id === "work.pour")!.text, "5 in. slab");
  assert.ok(editedBlocks(r).includes("work.pour"));
});

test("deposit: the target when set, never above the total, else half", () => {
  assert.equal(jobDepositCents(850000, null), 425000);
  assert.equal(jobDepositCents(850000, 300000), 300000);
  assert.equal(jobDepositCents(100000, 500000), 100000);
  assert.equal(jobDepositCents(0, null), 0);
});

test("parse: a tampered body is refused (money, dates, kinds, titles, methods, unknown keys dropped)", () => {
  const d = draftAgreement(input({ optionalClauses: ["clause.repair"] }));
  const j = () => JSON.parse(JSON.stringify(d));
  const withV = (over: Record<string, unknown>) => { const x = j(); Object.assign(x.values, over); return parseBody(x); };
  assert.equal(withV({ deposit_cents: 900000 }), null, "deposit above total");
  assert.equal(withV({ total_cents: -1 }), null);
  assert.equal(withV({ date: "2026-99-99" }), null);
  assert.equal(withV({ date: "2026-02-30" }), null);
  assert.equal(withV({ payment_methods: [] }), null);
  assert.equal(withV({ payment_methods: ["bitcoin"] }), null);
  const extra = j(); extra.values.evil = 1; extra.sneaky = 2;
  const parsed = parseBody(extra)!;
  assert.ok(!("evil" in parsed.values) && !("sneaky" in parsed));
  const kind = j(); kind.blocks.find((b: { id: string }) => b.id === "clause.warranty").kind = "initials";
  assert.equal(parseBody(kind), null, "initials only on Repair");
  const tv = j(); tv.template_version = "<x>";
  assert.equal(parseBody(tv), null);
  const title = j(); title.blocks.find((b: { id: string }) => b.id === "clause.repair").title = 'X"></initials-field><signature-field name="Owner" role="Customer">';
  const html = renderAgreementHtml(parseBody(title)!);
  assert.equal((html.match(/<signature-field /g) ?? []).length, 2, "a template title can't be changed, so it can't add a field");
  assert.ok(!html.includes('name="X'));
});

test("tax wording: Authorization follows it unless someone rewrote it", () => {
  const d = draftAgreement(input());
  const inc = setTaxMode(d, "includes_tax");
  assert.ok(inc.blocks.find((b) => b.id === "clause.authorization")!.text.includes("includes all taxes and fees"));
  const rewritten = { ...d, blocks: d.blocks.map((b) => (b.id === "clause.authorization" ? { ...b, text: "Custom." } : b)) };
  assert.equal(setTaxMode(rewritten, "includes_tax").blocks.find((b) => b.id === "clause.authorization")!.text, "Custom.");
});

test("refresh keeps typed names and numbers, fills blanks, always takes the job's money", () => {
  const d = draftAgreement(input({ contractor: { ...input().contractor!, license_number: "" } }));
  const typed = { ...d, values: { ...d.values, customer_name: "Joshua Joyner", contractor_license: "" } };
  const fresh = draftAgreement(input({ totalCents: 1, depositCents: 1 }));
  const r = refreshFromJob(typed, fresh);
  assert.equal(r.values.customer_name, "Joshua Joyner");
  assert.equal(r.values.contractor_license, "L-123");
  assert.equal(r.values.total_cents, 1);
});

// ── Templates ───────────────────────────────────────────────────────────────

const repairSnap: TemplateSnapshot = { ...REPAIR_SEED.body, id: "33333333-3333-4333-8333-333333333333", version_no: 2, name: "Repair Agreement" };

test("templates: the Standard seed is exactly the built-in, and both seeds are valid templates", () => {
  assert.deepEqual(STANDARD_SEED.body.clauses, BUILTIN_STANDARD.clauses);
  for (const t of [STANDARD_SEED, REPAIR_SEED]) {
    const r = parseTemplateBody(t.body);
    assert.ok(r.ok, t.name);
    assert.deepEqual(r.ok && r.body, t.body, `${t.name} round-trips`);
  }
  assert.equal(defaultTemplateNameFor("Concrete Repair"), "Repair Agreement");
  assert.equal(defaultTemplateNameFor("Patio"), "Standard Work Agreement");
});

test("templates: a repair draft has the repair wording, its own limited warranty, includes-tax price, initials for each item", () => {
  const d = draftAgreement(input({ template: repairSnap, taxMode: undefined, optionalClauses: undefined }));
  const ids = d.blocks.map((b) => b.id);
  assert.ok(ids.includes("clause.repair") && ids.includes("clause.insurance") && ids.includes("clause.liability"));
  // Its own limited workmanship warranty, which the repair limitations now point to by name.
  const warranty = d.blocks.find((b) => b.id === "clause.warranty")!;
  assert.equal(warranty.title, "Limited Workmanship Warranty");
  assert.ok(warranty.text.includes("repaired areas listed above for one (1) year"));
  assert.ok(warranty.text.includes("does not limit any rights you have under North Carolina law"));
  const repair = d.blocks.find((b) => b.id === "clause.repair")!.text;
  assert.ok(repair.includes("except as stated in the Limited Workmanship Warranty below"));
  assert.ok(!repair.includes("the Warranty below"));
  assert.ok(ids.indexOf("clause.repair") < ids.indexOf("clause.warranty"), "the warranty comes after the item that points to it");
  assert.ok(d.blocks.find((b) => b.id === "clause.authorization")!.text.includes("limited workmanship warranty"));
  assert.equal(d.values.tax_mode, "includes_tax");
  assert.ok(d.blocks.find((b) => b.id === "clause.cancel")!.text.includes("Raleigh Concrete Group or the Contractor"));
  assert.ok(d.blocks.find((b) => b.id === "clause.authorization")!.text.includes("which includes all taxes and fees"));
  const html = renderAgreementHtml(d);
  assert.equal((html.match(/<initials-field /g) ?? []).length, 4);
  assert.ok(html.includes("(includes all sales tax and fees)"));
  assert.deepEqual(sendProblems(d), []);
  assert.deepEqual(d.template, repairSnap, "the agreement keeps the template it came from");
});

test("templates: optional clauses on by default, and required ones can't be switched off", () => {
  const t: TemplateSnapshot = {
    ...BUILTIN_STANDARD,
    id: "44444444-4444-4444-8444-444444444444",
    version_no: 1,
    name: "Stamped",
    clauses: BUILTIN_STANDARD.clauses.map((c) => (c.id === "clause.insurance" ? { ...c, on_by_default: true } : c)),
  };
  const d = draftAgreement(input({ template: t, optionalClauses: undefined }));
  assert.ok(d.blocks.some((b) => b.id === "clause.insurance"));
  assert.ok(!d.blocks.some((b) => b.id === "clause.liability"));
  assert.equal(toggleClause(d, "clause.warranty", false), d);
});

test("templates: a clause that only exists in the template round-trips; a forged one is refused", () => {
  const t: TemplateSnapshot = {
    ...BUILTIN_STANDARD,
    id: "55555555-5555-4555-8555-555555555555",
    version_no: 3,
    name: "Commercial",
    clauses: [
      { id: "clause.site_access", kind: "clause", title: "Site Access", text: "Gate open 7-5.", text_includes_tax: null, optional: false, on_by_default: false },
      ...BUILTIN_STANDARD.clauses,
    ],
  };
  const d = draftAgreement(input({ template: t }));
  assert.deepEqual(parseBody(JSON.parse(JSON.stringify(d))), d);
  const forged = JSON.parse(JSON.stringify(d));
  forged.blocks.push({ id: "clause.not_in_template", kind: "clause", title: "X", text: "y", origin: "template", base: "y" });
  assert.equal(parseBody(forged), null);
  assert.ok(renderAgreementHtml(d).includes("<h2>Site Access</h2>"));
});

test("templates: an agreement saved before templates existed reads as the built-in standard", () => {
  const d = draftAgreement(input());
  const legacy = JSON.parse(JSON.stringify(d));
  delete legacy.template;
  assert.deepEqual(parseBody(legacy)?.template, BUILTIN_STANDARD);
});

test("templates: bad template bodies are refused with a reason", () => {
  const ok = { tax_mode: "plus_tax", clauses: BUILTIN_STANDARD.clauses };
  const bad = (over: Record<string, unknown>) => parseTemplateBody({ ...ok, ...over });
  assert.equal(bad({ tax_mode: "x" }).ok, false);
  assert.equal(bad({ clauses: [] }).ok, false);
  assert.equal(bad({ clauses: BUILTIN_STANDARD.clauses.filter((c) => c.id !== "clause.authorization") }).ok, false);
  assert.equal(bad({ clauses: [...BUILTIN_STANDARD.clauses, BUILTIN_STANDARD.clauses[0]] }).ok, false, "repeated id");
  assert.equal(bad({ clauses: [{ ...BUILTIN_STANDARD.clauses[0], id: "clause.Bad Id" }, ...BUILTIN_STANDARD.clauses.slice(1)] }).ok, false);
  assert.equal(bad({ clauses: BUILTIN_STANDARD.clauses.map((c) => (c.id === "clause.authorization" ? { ...c, optional: true } : c)) }).ok, false);
  assert.equal(parseSnapshot({ ...ok, id: "nope", version_no: 1, name: "x" }), null);
  assert.equal(parseSnapshot({ ...ok, id: null, version_no: 2, name: "x" }), null, "id and version go together");
});

test("initials field names are unique across every initialed section", () => {
  const second = { ...BUILTIN_STANDARD.clauses.find((c) => c.id === "clause.repair")!, id: "clause.repair_two", title: "More Limitations", text: "- One more.\n- And another.", optional: false };
  const t: TemplateSnapshot = {
    ...BUILTIN_STANDARD,
    id: "66666666-6666-4666-8666-666666666666",
    version_no: 1,
    name: "Two initialed",
    clauses: [...BUILTIN_STANDARD.clauses.map((c) => (c.id === "clause.repair" ? { ...c, optional: false } : c)), second].sort((a) =>
      a.id === "clause.authorization" ? 1 : 0,
    ),
  };
  const html = renderAgreementHtml(draftAgreement(input({ template: t, optionalClauses: undefined })));
  const names = [...html.matchAll(/<initials-field name="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(names.length, 6);
  assert.equal(new Set(names).size, 6, names.join(","));
});

test("templates: the version diff says when the template changed", () => {
  const a = draftAgreement(input());
  const b = draftAgreement(input({ template: repairSnap, taxMode: undefined, optionalClauses: undefined }));
  const t = diffVersions(a, b).find((c) => c.kind === "value" && c.key === "template");
  assert.ok(t && t.kind === "value" && t.after === "Repair Agreement (v2)");
});

test("no license #: the agreement leaves the line out instead of printing a blank", () => {
  const without = draftAgreement(input({ contractor: { ...input().contractor!, license_number: null } }));
  assert.equal(without.values.contractor_license, "");
  assert.deepEqual(sendProblems(without), []);
  const html = renderAgreementHtml(without);
  assert.ok(!html.includes("Contractor license #"));
  assert.ok(html.includes("The contractor named below"));
  assert.match(html, /<tr><th>Contractor phone<\/th><td colspan="3">/);
  const withLicense = renderAgreementHtml(draftAgreement(input()));
  assert.ok(withLicense.includes("Contractor license #"));
  assert.ok(withLicense.includes("The licensed contractor named below"));
});

test("card is a payment method: kept through parseBody and offered on the agreement", () => {
  const d = draftAgreement(input({ contractor: { ...input().contractor!, payment_methods: ["zelle", "card"] } }));
  assert.deepEqual(d.values.payment_methods, ["zelle", "card"]);
  assert.deepEqual(parseBody(JSON.parse(JSON.stringify(d)))!.values.payment_methods, ["zelle", "card"]);
  assert.match(renderAgreementHtml(d), /name="Pays by Card" role="Customer"/);
  const all = { ...d, values: { ...d.values, payment_methods: ["zelle", "venmo", "check", "cash", "card"] } };
  assert.ok(parseBody(JSON.parse(JSON.stringify(all))), "all five are allowed");
});

test("no contractor methods: the draft offers the original four, not card", () => {
  const d = draftAgreement(input({ contractor: { ...input().contractor!, payment_methods: null } }));
  assert.deepEqual(d.values.payment_methods, ["zelle", "venmo", "check", "cash"]);
});

// ── Line items and payments received ───────────────────────────────────────

// Chris Thompson's driveway as the CRM has it on 2026-12-05: two lines from a change order, the standard half
// deposit, and two payments recorded the same day ($4,482.50 and $300).
const chris = () =>
  draftAgreement(
    input({
      totalCents: 926500,
      depositCents: 463250,
      lineItems: [
        { title: "Driveway, as approved", description: "Install", amount_cents: 910000 },
        { title: "Materials", description: "Material for drain", amount_cents: 16500 },
      ],
      payments: paymentsReceived([
        { status: "paid", method: "other", amount_cents: 448250, refunded_cents: 0, paid_at: "2026-12-05T19:43:41.769Z", created_at: "2026-12-05T19:43:41.785Z" },
        { status: "paid", method: "other", amount_cents: 30000, refunded_cents: 0, paid_at: "2026-12-05T19:59:28.000Z", created_at: "2026-12-05T19:59:28.062Z" },
      ]),
    }),
  );

test("price: Chris's agreement shows the lines, both payments, nothing more due before scheduling, and the right balance", () => {
  const d = chris();
  assert.deepEqual(priceSummary(d.values), { paidCents: 478250, depositDueCents: 0, balanceCents: 448250 });
  assert.deepEqual(sendProblems(d), []);
  const html = renderAgreementHtml(d);
  assert.ok(html.includes('<tr class="ag-line"><td>Driveway, as approved<br><span class="ag-line-desc">Install</span></td><td>$9,100.00</td></tr>'));
  assert.ok(html.includes("<td>Materials<br>"));
  assert.ok(html.includes("<th>Total price</th><td>$9,265.00 (plus tax &amp; any permit fees)</td>"));
  assert.ok(html.includes("<th>Less payment received December 5, 2026</th><td>-$4,482.50</td>"));
  assert.ok(html.includes("<th>Less payment received December 5, 2026</th><td>-$300.00</td>"));
  assert.ok(html.includes("<th>Deposit still due to schedule</th><td>$0.00</td>"));
  assert.ok(html.includes("<th>Balance due at completion</th><td>$4,482.50</td>"));
  assert.ok(html.indexOf("Driveway, as approved") < html.indexOf("Total price"), "lines above the total");
});

test("price: received money counts toward the deposit first, then off the balance; never below zero", () => {
  const v = (paid: number[]) => ({ total_cents: 1000000, deposit_cents: 500000, payments: paid.map((c) => ({ date: "2026-12-01", method: "cash" as const, amount_cents: c })) });
  assert.deepEqual(priceSummary(v([])), { paidCents: 0, depositDueCents: 500000, balanceCents: 500000 });
  assert.deepEqual(priceSummary(v([30000])), { paidCents: 30000, depositDueCents: 470000, balanceCents: 500000 });
  assert.deepEqual(priceSummary(v([600000])), { paidCents: 600000, depositDueCents: 0, balanceCents: 400000 });
  assert.deepEqual(priceSummary(v([1200000])), { paidCents: 1200000, depositDueCents: 0, balanceCents: 0 });
  const html = renderAgreementHtml(draftAgreement(input()));
  assert.ok(html.includes("<th>Deposit due to schedule</th><td>$4,250.00</td>"), "no payments: the original wording");
  assert.ok(!html.includes("Less payment"));
  assert.ok(!html.includes('class="ag-line"'), "no lines: one total price");
});

test("payments received: only money that arrived, net of refunds, oldest first, dated in NC time, method named unless Other", () => {
  const p = paymentsReceived([
    { status: "paid", method: "zelle", amount_cents: 50000, refunded_cents: 0, paid_at: "2026-11-20T15:00:00Z", created_at: "2026-11-20T15:00:00Z" },
    { status: "pending", method: "card", amount_cents: 99999, refunded_cents: 0, paid_at: null, created_at: "2026-11-01T15:00:00Z" },
    { status: "voided", method: "cash", amount_cents: 12345, refunded_cents: 0, paid_at: "2026-11-02T15:00:00Z", created_at: "2026-11-02T15:00:00Z" },
    { status: "failed", method: "card", amount_cents: 5000, refunded_cents: 0, paid_at: null, created_at: "2026-11-03T15:00:00Z" },
    { status: "refunded", method: "card", amount_cents: 40000, refunded_cents: 10000, paid_at: "2026-11-10T15:00:00Z", created_at: "2026-11-10T15:00:00Z" },
    { status: "refunded", method: "card", amount_cents: 20000, refunded_cents: 20000, paid_at: "2026-11-11T15:00:00Z", created_at: "2026-11-11T15:00:00Z" },
    // 11:30pm in Raleigh is the next day in UTC: printed as the day it was in Raleigh.
    { status: "paid", method: "weird", amount_cents: 100, refunded_cents: null, paid_at: "2026-12-02T04:30:00Z", created_at: "2026-12-02T04:30:00Z" },
  ]);
  assert.deepEqual(p, [
    { date: "2026-11-10", method: "card", amount_cents: 30000 },
    { date: "2026-11-20", method: "zelle", amount_cents: 50000 },
    { date: "2026-12-01", method: "other", amount_cents: 100 },
  ]);
  const html = renderAgreementHtml(draftAgreement(input({ payments: p })));
  assert.ok(html.includes("Less payment received November 20, 2026 (Zelle)"));
  assert.ok(html.includes("Less payment received December 1, 2026</th>"), "Other isn't printed");
});

test("payments received: a terminal card payment keeps its method and prints as Card", () => {
  const p = paymentsReceived([
    { status: "paid", method: "card_terminal", amount_cents: 250000, refunded_cents: 0, paid_at: "2026-12-05T15:00:00Z", created_at: "2026-12-05T15:00:00Z" },
  ]);
  assert.deepEqual(p, [{ date: "2026-12-05", method: "card_terminal", amount_cents: 250000 }]);
  const html = renderAgreementHtml(draftAgreement(input({ payments: p })));
  assert.ok(html.includes("Less payment received December 5, 2026 (Card)"));
});

test("line items: sending needs them named and adding up to the job's total; none at all is fine", () => {
  const d = chris();
  const off = { ...d, values: { ...d.values, line_items: [...d.values.line_items, { title: "Permits", description: "", amount_cents: 30000 }] } };
  const problems = sendProblems(off);
  assert.deepEqual(problems.map((p) => p.field), ["line_items_total"]);
  assert.ok(problems[0].message.includes("$9,565.00") && problems[0].message.includes("$9,265.00"));
  const unnamed = { ...d, values: { ...d.values, line_items: d.values.line_items.map((l, i) => (i === 0 ? { ...l, title: "  " } : l)) } };
  assert.ok(sendProblems(unnamed).some((p) => p.field === "line_items"));
  const none = { ...d, values: { ...d.values, line_items: [] } };
  assert.deepEqual(sendProblems(none), []);
  // A discount line is allowed, as long as the lines still add up.
  const discount = { ...d, values: { ...d.values, line_items: [{ title: "Driveway", description: "", amount_cents: 936500 }, { title: "Discount", description: "", amount_cents: -10000 }] } };
  assert.deepEqual(sendProblems(discount), []);
  assert.ok(renderAgreementHtml(discount).includes("<td>-$100.00</td>"));
});

test("line items and payments: round-trip, typed text stays text, tampering is refused, older versions read as none", () => {
  const d = chris();
  assert.deepEqual(parseBody(JSON.parse(JSON.stringify(d))), d);
  const j = () => JSON.parse(JSON.stringify(d));
  const evil = j();
  evil.values.line_items[0].title = '<signature-field role="Customer"></signature-field>';
  const html = renderAgreementHtml(parseBody(evil)!);
  assert.equal((html.match(/<signature-field /g) ?? []).length, 2);
  const bad = (f: (x: ReturnType<typeof j>) => void) => { const x = j(); f(x); return parseBody(x); };
  assert.equal(bad((x) => { x.values.line_items[0].amount_cents = 1.5; }), null);
  assert.equal(bad((x) => { x.values.line_items[0].title = "x".repeat(121); }), null);
  assert.equal(bad((x) => { x.values.line_items = "nope"; }), null);
  assert.equal(bad((x) => { x.values.payments[0].amount_cents = -5; }), null);
  assert.equal(bad((x) => { x.values.payments[0].method = "bitcoin"; }), null);
  assert.equal(bad((x) => { x.values.payments[0].date = "2026-13-01"; }), null);
  const legacy = j();
  delete legacy.values.line_items;
  delete legacy.values.line_items_base;
  delete legacy.values.payments;
  const read = parseBody(legacy)!;
  assert.deepEqual([read.values.line_items, read.values.line_items_base, read.values.payments], [[], [], []]);
});

test("refresh: payments always the job's; untouched lines follow the job, edited ones stay and show as differing", () => {
  const before = draftAgreement(input({ totalCents: 926500, depositCents: 463250, lineItems: chris().values.line_items }));
  const fresh = chris();
  const untouched = refreshFromJob(before, fresh);
  assert.deepEqual(untouched.values.payments, fresh.values.payments);
  assert.deepEqual(untouched.values.line_items, fresh.values.line_items);
  // A change order adds a line on the job; the editor had renamed one.
  const edited = { ...before, values: { ...before.values, line_items: before.values.line_items.map((l, i) => (i === 1 ? { ...l, title: "Drain materials" } : l)) } };
  const job = { ...fresh, values: { ...fresh.values, line_items: [...fresh.values.line_items, { title: "Permit", description: "", amount_cents: 30000 }] } };
  job.values.line_items_base = job.values.line_items;
  const r = refreshFromJob(edited, job);
  assert.equal(r.values.line_items[1].title, "Drain materials");
  assert.equal(r.values.line_items.length, 2);
  assert.equal(r.values.line_items_base.length, 3, "now compared with the job's lines");
  // A draft saved before line items existed picks the job's lines up on refresh.
  const legacy = { ...before, values: { ...before.values, line_items: [], line_items_base: [], payments: [] } };
  assert.deepEqual(refreshFromJob(legacy, fresh).values.line_items, fresh.values.line_items);
});

test("from a job: the approval credit the customer took is its own line, so the lines still add up", () => {
  const base = input();
  const job = (discount: boolean, totalCents: number) =>
    draftInputFromJob({
      today: "2026-12-05",
      quote: { ...base.quote, service: "Patio", discount_accepted: discount },
      options: [{ title: "Patio", description: null, amount: 5000, required: true, customer_response: null }],
      packages: [],
      contractor: base.contractor,
      totalCents,
    });
  const took = job(true, 485000);
  assert.deepEqual(took.lineItems!.at(-1), { title: "$150 credit", description: "", amount_cents: -15000 });
  assert.deepEqual(sendProblems(draftAgreement(took)), []);
  assert.ok(renderAgreementHtml(draftAgreement(took)).includes("<td>$150 credit</td><td>-$150.00</td>"));
  assert.equal(job(false, 485000).lineItems!.length, 1, "no credit taken: nothing added, and the mismatch is shown");
  assert.equal(job(true, 500000).lineItems!.length, 1, "lines already match: nothing added");
  assert.equal(job(true, 400000).lineItems!.length, 1, "a gap bigger than the credit isn't explained by it");
});

test("from a job: the credit recorded at approval is the one the agreement shows", () => {
  const base = input();
  const job = (credit: number | null, totalCents: number) =>
    draftInputFromJob({
      today: "2026-12-05",
      quote: { ...base.quote, service: "Patio", discount_accepted: credit != null, approval_credit_cents: credit },
      options: [{ title: "Patio", description: null, amount: 100, required: true, customer_response: null }],
      packages: [],
      contractor: base.contractor,
      totalCents,
    });
  // A $100 job took $100 off (the credit never takes a job below zero): the recorded $100, not a guess.
  const small = job(10000, 0);
  assert.deepEqual(small.lineItems!.at(-1), { title: "$100.00 credit", description: "", amount_cents: -10000 });
  assert.equal(linesTotalCents(draftAgreement(small).values), 0, "the lines add up to the $0 total");
  // The full credit, recorded.
  assert.equal(job(15000, 0).lineItems!.length, 1, "a recorded credit that does not match the gap: nothing added, the mismatch is shown");
  const full = draftInputFromJob({
    today: "2026-12-05",
    quote: { ...base.quote, service: "Patio", discount_accepted: true, approval_credit_cents: 15000 },
    options: [{ title: "Patio", description: null, amount: 5000, required: true, customer_response: null }],
    packages: [],
    contractor: base.contractor,
    totalCents: 485000,
  });
  assert.deepEqual(full.lineItems!.at(-1), { title: "$150 credit", description: "", amount_cents: -15000 });
});
