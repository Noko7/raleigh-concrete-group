"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import type { LinkTextState } from "@/lib/crm/signing-text";
import { cancelSigningAction } from "./agreement-actions";

// Where an agreement is in signing, on the job's documents page. The contractor signs on DocuSeal's own signing
// page: they're texted that link when it's sent, and on their turn this panel has a "Sign in DocuSeal" button that
// opens it in a new tab (no embedded form, which didn't work on some phones). The customer signs on their own page
// (/sign/<token>) or from DocuSeal's email, only once the contractor has. The owner sees the customer's link to resend.
export type SigningView = {
  status: string;
  versionNo: number | null;
  sentAt: string | null;
  contractorSignedAt: string | null;
  signedAt: string | null;
  expiresAt: string | null;
  declineReason: string | null;
  /** The contractor's own DocuSeal signing link; only for the contractor themselves. */
  contractorEmbed: string | null;
  /** The owner's view only. */
  customerLink: string | null;
  /** Whether the customer has their link by text: sent, held on the queue (quiet hours), or not. */
  customerText: LinkTextState;
  hasPdf: boolean;
  hasAudit: boolean;
  agreementId: string;
};

function day(iso: string | null) {
  return iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) : "";
}

export function SigningPanel({ quoteId, view, isContractor, isOwner }: { quoteId: string; view: SigningView; isContractor: boolean; isOwner: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const out = view.status === "sent" || view.status === "contractor_signed";

  const steps = [
    { done: Boolean(view.sentAt), label: `Sent version ${view.versionNo ?? ""}`, at: view.sentAt },
    { done: Boolean(view.contractorSignedAt), label: "Contractor signed", at: view.contractorSignedAt },
    { done: view.status === "signed", label: "Customer signed", at: view.signedAt },
  ];

  return (
    <section className="crm-card sp" aria-label="Signing">
      <h2 className="crm-card-title">Signing</h2>
      <ol className="sp-steps">
        {steps.map((s) => (
          <li key={s.label} className={s.done ? "sp-done" : undefined}>
            <span aria-hidden="true">{s.done ? "✓" : "○"}</span> {s.label}
            {s.at && <em> · {day(s.at)}</em>}
          </li>
        ))}
      </ol>

      {view.status === "declined" && (
        <p className="ae-note">Declined{view.declineReason ? `: ${view.declineReason.replace(/[.\s]+$/, "")}.` : "."} Edit the agreement and send it again.</p>
      )}
      {view.status === "expired" && <p className="ae-note">Nobody signed in time, so it expired. Edit or just send it again.</p>}
      {out && view.expiresAt && <p className="crm-muted crm-sm">The links stop working {day(view.expiresAt)}.</p>}

      {view.status === "sent" && isContractor && view.contractorEmbed && (
        <div className="sp-form">
          <p>
            <strong>Your signature comes first.</strong> Read it through in DocuSeal, then sign. The customer gets their link as soon as you&apos;re done.
          </p>
          <a className="crm-btn crm-btn-primary" href={view.contractorEmbed} target="_blank" rel="noreferrer">
            Sign in DocuSeal
          </a>
        </div>
      )}
      {view.status === "sent" && !isContractor && <p className="crm-sm">Waiting on the contractor to sign in DocuSeal.</p>}
      {view.status === "contractor_signed" && (
        <div className="crm-sm">
          <p>
            Waiting on the customer.{" "}
            {view.customerText.state === "texted"
              ? "They were texted their link."
              : view.customerText.state === "queued"
                ? `Their link goes out by text ${day(view.customerText.sendAfter)}${view.customerText.quietHours ? " (quiet hours)" : ", when the text is tried again"}.`
                : "Their link couldn't be texted (no phone on the job, or the text failed or was cancelled): send it to them."}
          </p>
          {view.customerLink && (
            <div className="sp-link">
              <code>{view.customerLink}</code>
              <button
                type="button"
                className="crm-btn crm-btn-ghost"
                onClick={() => navigator.clipboard?.writeText(view.customerLink!).then(() => setCopied(true), () => setCopied(false))}
              >
                {copied ? "Copied" : "Copy link"}
              </button>
            </div>
          )}
        </div>
      )}
      {view.status === "signed" && (
        <div className="sp-files">
          {view.hasPdf ? (
            <a className="crm-btn crm-btn-primary" href={`/crm/api/agreement?id=${encodeURIComponent(view.agreementId)}`} target="_blank" rel="noreferrer">
              Signed PDF
            </a>
          ) : (
            <p className="jr-err">Signed, but the PDF hasn&apos;t been stored yet. It is in DocuSeal; it will be copied here on the next try.</p>
          )}
          {view.hasAudit && (
            <a className="crm-btn crm-btn-ghost" href={`/crm/api/agreement?id=${encodeURIComponent(view.agreementId)}&part=audit`} target="_blank" rel="noreferrer">
              Audit log
            </a>
          )}
        </div>
      )}

      {out && (isOwner || isContractor) && (
        <button
          type="button"
          className="ae-link"
          disabled={pending}
          onClick={() => {
            if (!window.confirm("Cancel signing? The links stop working and the agreement can be edited again.")) return;
            start(async () => {
              const r = await cancelSigningAction(quoteId, view.agreementId);
              if (r.ok) router.refresh();
              else setMsg(r.error ?? "Couldn't cancel.");
            });
          }}
        >
          Cancel signing
        </button>
      )}
      {msg && <p className="jr-err" role="alert">{msg}</p>}
    </section>
  );
}
