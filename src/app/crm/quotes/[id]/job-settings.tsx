"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { STATUS_LABELS, STATUSES } from "@/lib/crm/constants";
import { AutoTextarea } from "@/components/auto-textarea";
import { saveQuote } from "./save-actions";
import type { SaveState } from "./types";

type ContractorOption = { id: string; label: string };

// Job facts apart from the quote. Posts to saveQuote, which only touches the fields sent, so this never
// rewrites the quote and the quote editor never moves the status.
export function JobSettings({
  id,
  isOwner,
  contractors,
  initial,
}: {
  id: string;
  isOwner: boolean;
  contractors: ContractorOption[];
  initial: {
    name: string;
    status: string;
    assigned_to: string | null;
    internal_notes: string | null;
    cc_phone: string | null;
  };
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState<SaveState, FormData>(saveQuote, { ok: false });
  const [name, setName] = useState(initial.name);
  const [status, setStatus] = useState(initial.status);
  const [assigned, setAssigned] = useState(initial.assigned_to ?? "");
  const [notes, setNotes] = useState(initial.internal_notes ?? "");
  const [cc, setCc] = useState(initial.cc_phone ?? "");

  // Follow the saved values when they change underneath (a send moves the status, the customer approves).
  const sig = [initial.name, initial.status, initial.assigned_to ?? "", initial.internal_notes ?? "", initial.cc_phone ?? ""].join("|");
  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect -- resync local draft fields when the server copy changes */
    setName(initial.name);
    setStatus(initial.status);
    setAssigned(initial.assigned_to ?? "");
    setNotes(initial.internal_notes ?? "");
    setCc(initial.cc_phone ?? "");
    /* eslint-enable react-hooks/set-state-in-effect */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  useEffect(() => {
    if (state.ok) router.refresh();
  }, [state, router]);

  const dirty =
    name !== initial.name ||
    status !== initial.status ||
    assigned !== (initial.assigned_to ?? "") ||
    notes !== (initial.internal_notes ?? "") ||
    (isOwner && cc !== (initial.cc_phone ?? ""));

  return (
    <form action={formAction} className="crm-card jb-settings">
      <h2 className="crm-card-title">Job</h2>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="intent" value="save" />

      <div className="jb-settings-row">
        <label className="crm-field">
          <span>Status</span>
          <select name="status" value={status} onChange={(e) => setStatus(e.target.value)} className="crm-input">
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="crm-field">
          <span>Crew</span>
          <select name="assigned_to" value={assigned} onChange={(e) => setAssigned(e.target.value)} className="crm-input">
            <option value="">Unassigned</option>
            {contractors.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Every later text opens with this name, and web forms and calls get it wrong often enough. */}
      <label className="crm-field">
        <span>Customer name</span>
        <input name="name" value={name} onChange={(e) => setName(e.target.value)} className="crm-input" maxLength={120} />
      </label>

      {/* A partner or parent who wants the job's texts too. Office only, like the customer's own number. */}
      {isOwner && (
        <label className="crm-field">
          <span>Second number (optional)</span>
          <input
            name="cc_phone"
            type="tel"
            inputMode="tel"
            value={cc}
            onChange={(e) => setCc(e.target.value)}
            className="crm-input"
            maxLength={32}
            placeholder="919-555-0142"
          />
          <small className="crm-muted crm-sm">
            Gets a copy of every text we send the customer about this job (not the agreement signing link). Leave
            blank for none.
          </small>
        </label>
      )}

      <label className="crm-field">
        <span>Private notes (staff only)</span>
        <AutoTextarea
          name="internal_notes"
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="crm-input"
          placeholder="Gate code, dog in the yard, anything the crew should know."
        />
      </label>

      <div className="crm-editor-foot">
        <button type="submit" className="crm-btn crm-btn-ghost" disabled={pending || !dirty}>
          {pending ? "Saving…" : "Save"}
        </button>
        {state.ok && !pending && !dirty && <span className="crm-saved">Saved</span>}
        {state.error && !pending && <span className="crm-auth-error">{state.error}</span>}
      </div>
    </form>
  );
}
