"use client";

import { useEffect, useState } from "react";

import { linesTotalCents, money, paymentLabel, priceSummary, sameLines, type AgreementLine, type AgreementValues } from "@/lib/crm/agreement-doc";

// The agreement's price, in the editor: the line items (from the quote, editable here), the payments the job has
// received (from the job, read-only), and what is left. The total and the payments always come from the job; the
// lines must add up to the total before the agreement can be sent.

const MAX_LINES = 30;

/** Dollars typed into a box, to cents. Blank or unreadable is 0. */
function toCents(raw: string): number {
  const n = Number(raw.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

const dollars = (cents: number) => (cents / 100).toFixed(2);

/** A dollar amount box that keeps what is being typed ("12.") and commits cents when it loses focus. */
function AmountInput({ cents, onCommit, label, disabled }: { cents: number; onCommit: (c: number) => void; label: string; disabled: boolean }) {
  const [text, setText] = useState(dollars(cents));
  // eslint-disable-next-line react-hooks/set-state-in-effect -- resync the typed text when the committed cents change from the parent
  useEffect(() => setText(dollars(cents)), [cents]);
  return (
    <input
      className="crm-input ae-line-amt"
      inputMode="decimal"
      aria-label={label}
      value={text}
      disabled={disabled}
      maxLength={14}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const c = toCents(text);
        setText(dollars(c));
        if (c !== cents) onCommit(c);
      }}
    />
  );
}

export function PriceEditor({
  values,
  readOnly,
  onLines,
}: {
  values: AgreementValues;
  readOnly: boolean;
  onLines: (lines: AgreementLine[]) => void;
}) {
  const v = values;
  const sum = priceSummary(v);
  const linesTotal = linesTotalCents(v);
  const differs = !sameLines(v.line_items, v.line_items_base);
  const set = (i: number, patch: Partial<AgreementLine>) => onLines(v.line_items.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <div className="ae-price">
      <div className="ae-lines">
        <strong>
          Line items
          {differs && <em className="ae-flag">Differs from the quote</em>}
        </strong>
        {v.line_items.length === 0 && <p className="crm-muted crm-sm">No breakdown: the agreement shows one total price.</p>}
        {v.line_items.map((l, i) => (
          <div key={i} className="ae-line">
            <input className="crm-input" value={l.title} maxLength={120} placeholder="What it is" aria-label={`Line ${i + 1} name`} disabled={readOnly} onChange={(e) => set(i, { title: e.target.value })} />
            <input className="crm-input" value={l.description} maxLength={2000} placeholder="Details (optional)" aria-label={`Line ${i + 1} details`} disabled={readOnly} onChange={(e) => set(i, { description: e.target.value })} />
            <AmountInput cents={l.amount_cents} label={`Line ${i + 1} amount`} disabled={readOnly} onCommit={(c) => set(i, { amount_cents: c })} />
            {!readOnly && (
              <button type="button" className="ae-reset" onClick={() => onLines(v.line_items.filter((_, j) => j !== i))}>
                Remove
              </button>
            )}
          </div>
        ))}
        {!readOnly && (
          <div className="ae-line-acts">
            <button type="button" className="crm-btn crm-btn-ghost" disabled={v.line_items.length >= MAX_LINES} onClick={() => onLines([...v.line_items, { title: "", description: "", amount_cents: 0 }])}>
              Add a line
            </button>
            {differs && v.line_items_base.length > 0 && (
              <button type="button" className="ae-reset" onClick={() => onLines(v.line_items_base.map((l) => ({ ...l })))}>
                Use the quote&apos;s lines
              </button>
            )}
          </div>
        )}
        {v.line_items.length > 0 && linesTotal !== v.total_cents && (
          <p className="jr-err" role="status">
            The lines add up to {money(linesTotal)}, but the job&apos;s total is {money(v.total_cents)}. They must match before this can be sent.
          </p>
        )}
      </div>

      <div className="ae-paid">
        <strong>Payments received</strong>
        {v.payments.length === 0 ? (
          <p className="crm-muted crm-sm">None recorded on the job yet.</p>
        ) : (
          <ul className="crm-sm">
            {v.payments.map((p, i) => (
              <li key={i}>
                {paymentLabel(p)}: <strong>{money(p.amount_cents)}</strong>
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="ae-money">
        Total <strong>{money(v.total_cents)}</strong> · Received <strong>{money(sum.paidCents)}</strong> · Deposit still due{" "}
        <strong>{money(sum.depositDueCents)}</strong> · Balance at completion <strong>{money(sum.balanceCents)}</strong>
      </p>
      <p className="crm-muted crm-sm">
        The total and the payments come from the job. To change the price, change the quote or send a change order; to add a payment, record it on the
        job. Then Refresh from the job.
      </p>
    </div>
  );
}
