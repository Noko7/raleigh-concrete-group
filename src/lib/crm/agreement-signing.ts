// Server-only: sending a saved agreement version for signature through DocuSeal, and following it to the end.
//
//   send     the newest saved version goes to DocuSeal exactly as stored (POST /submissions/html). The agreement
//            becomes `sent` and its text is frozen. The contractor is texted their own DocuSeal signing link
//            (whoever pressed Send), which opens DocuSeal's signing page directly: no CRM login. The documents
//            page also has a "Sign in DocuSeal" button that opens the same link.
//            DocuSeal also emails the signers in order (order "preserved"): the contractor at once, the customer
//            once the contractor has signed. A submission DocuSeal created but this site never recorded (a send
//            that timed out) is withdrawn when its first signature arrives, so the customer's link to it is dead.
//   webhook  the contractor signs -> `contractor_signed`, the customer is texted their link (/sign/<token>,
//            quiet hours apply) and the owner is texted once. The customer signs -> `signed`: the signed PDF and
//            audit log are copied into the private agreements bucket at once (DocuSeal's links expire), and the
//            contractor and the owner are each texted once, so the crew know they can go ahead. (The contractor
//            isn't texted about their own signature.)
//            Declined or expired -> the owner is texted once and the agreement can be edited and sent again.
//   cancel   archives the DocuSeal submission and puts the agreement back to a draft.
//
// What lets someone sign (each signer's DocuSeal link, the customer's token) lives in agreement_signing, which only
// the server can read: each person is handed their own link and nobody else's.
//
// Webhooks: each is recorded in document_events, acted on, and only then marked processed. A retry of one that
// failed part way is acted on again; every status change is guarded on the status it expects, so acting twice
// moves nothing twice and texts nobody twice.
import { randomBytes } from "node:crypto";

import { anySubmissionId, buildSubmissionRequest, contractorSignLink, readSigners, SENDABLE, transitionFor, type AgreementSigningStatus, type DocusealEvent, type Signer } from "./docuseal-core";
import { archiveSubmission, createHtmlSubmission, docusealConfigured, getSubmission, storeSignedFile } from "./docuseal";
import { parseBody, sendProblems } from "./agreement-doc";
import { jobMoney, moneyMatches } from "./agreement-versions";
import { methodsFromSignedValues } from "./pay-methods";
import { canEditJobAgreement } from "./documents";
import { SITE_ORIGIN } from "./env";
import { alertOwner, sendSms, sendSmsResult } from "./notify/send";
import { BUSINESS, block, firstName, text } from "./notify/format";
import { jobLink } from "./notify/templates";
import { addAdminEvent } from "./queries";
import { pgAdmin } from "./rest";
import type { Agreement, AgreementVersion, Quote, Session, Staff } from "./types";

const UUID_RE = /^[0-9a-fA-F-]{36}$/;
/** How long a customer has to sign, matching how long a quote is good for. */
const SIGN_DAYS = 30;

export const signLink = (token: string) => `${SITE_ORIGIN}/sign/${token}`;
const hubLink = (quoteId: string) => `${SITE_ORIGIN}/crm/documents/${quoteId}`;

/** The server-only signing record of an agreement that is (or was) out for signature. */
export type SigningSecrets = {
  agreement_id: string;
  submission_id: number;
  sign_token: string;
  contractor_staff_id: string | null;
  signers: Signer[];
  customer_texted_at: string | null;
};

export async function signingFor(agreementId: string): Promise<SigningSecrets | null> {
  if (!UUID_RE.test(agreementId)) return null;
  const res = await pgAdmin(`agreement_signing?agreement_id=eq.${agreementId}&select=*&limit=1`);
  if (!res.ok) throw new Error(`[signing] couldn't read the signing record (${res.status})`);
  return ((await res.json()) as SigningSecrets[])[0] ?? null;
}

export async function signingByToken(token: string): Promise<SigningSecrets | null> {
  if (!/^[0-9a-f]{32}$/.test(token)) return null;
  const res = await pgAdmin(`agreement_signing?sign_token=eq.${token}&select=*&limit=1`);
  return res.ok ? (((await res.json()) as SigningSecrets[])[0] ?? null) : null;
}

/**
 * Update an agreement only if it is still in one of `onlyIfStatus` (and still on `versionId`, when given). True
 * when it moved; false when it had already moved on. Throws when the write itself failed, so a webhook is retried.
 */
async function patchAgreement(id: string, patch: Record<string, unknown>, onlyIfStatus?: string[], versionId?: string): Promise<boolean> {
  const guard = (onlyIfStatus ? `&status=in.(${onlyIfStatus.join(",")})` : "") + (versionId ? `&current_version_id=eq.${versionId}` : "");
  const res = await pgAdmin(`agreements?id=eq.${id}${guard}&select=id`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`[signing] agreement update failed (${res.status})`);
  return ((await res.json()) as unknown[]).length === 1;
}

async function patchSigning(agreementId: string, patch: Record<string, unknown>): Promise<void> {
  const res = await pgAdmin(`agreement_signing?agreement_id=eq.${agreementId}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify(patch) });
  if (!res.ok) throw new Error(`[signing] signing record update failed (${res.status})`);
}

async function staffRow(id: string | null): Promise<Pick<Staff, "id" | "full_name" | "business_name" | "phone" | "email"> | null> {
  if (!id || !UUID_RE.test(id)) return null;
  const res = await pgAdmin(`staff?id=eq.${id}&select=id,full_name,business_name,phone,email&limit=1`);
  return res.ok ? (((await res.json()) as Staff[])[0] ?? null) : null;
}

async function withdraw(submissionId: number, why: string) {
  const r = await archiveSubmission(submissionId);
  if (!r.ok && r.status !== 404) console.error("[signing] COULDN'T ARCHIVE a DocuSeal submission; archive it by hand:", submissionId, why);
}

export type SendResult = { ok: true } | { ok: false; error: string };

/** Send the agreement's newest saved version for signing. `agreement` and `quote` were read and matched by the caller. */
export async function sendForSigning(session: Session, quote: Quote, agreement: Agreement, expectVersionId: string | null): Promise<SendResult> {
  if (!canEditJobAgreement(session, quote)) return { ok: false, error: "Only the owner or the job's contractor can send this agreement." };
  if (!docusealConfigured()) return { ok: false, error: "Signing isn't set up yet (DocuSeal key missing)." };
  if (!SENDABLE.includes(agreement.status as AgreementSigningStatus)) return { ok: false, error: "This agreement is already out for signature or closed." };
  if (!agreement.current_version_id || agreement.current_version_id !== expectVersionId) {
    return { ok: false, error: "Save your changes first. What gets signed is the newest saved version." };
  }
  if (!quote.assigned_to) return { ok: false, error: "Assign a contractor to the job first: they sign before the customer." };
  if (quote.change_requested_at) return { ok: false, error: "A change order is waiting on the customer. Send after they answer it." };

  const vr = await pgAdmin(`agreement_versions?id=eq.${agreement.current_version_id}&agreement_id=eq.${agreement.id}&select=*&limit=1`);
  const version = vr.ok ? (((await vr.json()) as AgreementVersion[])[0] ?? null) : null;
  const body = version ? parseBody(version.body) : null;
  if (!version || !body) return { ok: false, error: "Couldn't read the saved version. Reload and try again." };
  const problems = sendProblems(body);
  if (problems.length) return { ok: false, error: `Fix these first: ${problems.map((p) => p.message).join(" ")}` };
  // What gets signed must state the job's money as it is now: a payment recorded or a price changed since this
  // version was saved would otherwise go out wrong.
  if (!moneyMatches(body, await jobMoney(quote))) {
    return { ok: false, error: "The job's price or payments changed since this version was saved. Press Refresh from the job, save, then send." };
  }

  const contractor = await staffRow(quote.assigned_to);
  if (!contractor) return { ok: false, error: "Couldn't read the contractor. Try again." };
  const expireAt = new Date(Date.now() + SIGN_DAYS * 86_400_000).toISOString();
  const title = ["Agreement", body.values.customer_name, body.values.job_address].filter(Boolean).join(" · ");

  const created = await createHtmlSubmission(
    buildSubmissionRequest({
      agreementId: agreement.id,
      version: { id: version.id, version_no: version.version_no, html: version.html, html_sha256: version.html_sha256 },
      title,
      contractor: { name: body.values.contractor_name, email: contractor.email, phone: contractor.phone },
      customer: { name: body.values.customer_name, email: quote.email, phone: quote.phone },
      expireAt,
    }),
  );
  if (!created.ok) return { ok: false, error: `DocuSeal didn't accept it: ${created.error}` };
  const read = readSigners(created.data);
  if (!read) {
    // DocuSeal emails the first signer as soon as it creates the submission, so an unreadable reply is withdrawn
    // (its link then says it's no longer active) rather than left live and untracked.
    console.error("[signing] unexpected DocuSeal response for agreement", agreement.id);
    const stray = anySubmissionId(created.data);
    if (stray) await withdraw(stray, "reply couldn't be read");
    else console.error("[signing] COULDN'T WITHDRAW an unreadable DocuSeal submission; find it in DocuSeal and archive it by hand. Agreement", agreement.id);
    return { ok: false, error: "DocuSeal's reply was incomplete, so the send was withdrawn. If the contractor got an email for it, that link won't work. Try again." };
  }

  // The links first (server-only), then the agreement, guarded on its status AND on the version that was sent,
  // so a save that slipped in meanwhile stops this send instead of signing an older version.
  const token = randomBytes(16).toString("hex");
  // The row left by the previous, finished send (declined or expired) is cleared, by its own submission id, so
  // a send racing this one can never clear this one's links; if two race, the second insert fails on the key.
  if (agreement.docuseal_submission_id) {
    await pgAdmin(`agreement_signing?agreement_id=eq.${agreement.id}&submission_id=eq.${agreement.docuseal_submission_id}`, { method: "DELETE" });
  }
  const links = await pgAdmin("agreement_signing", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ agreement_id: agreement.id, submission_id: read.submissionId, sign_token: token, contractor_staff_id: contractor.id, signers: read.signers, customer_texted_at: null }),
  });
  let saved = false;
  try {
    saved =
      links.ok &&
      (await patchAgreement(
        agreement.id,
        {
          status: "sent",
          sent_version_id: version.id,
          docuseal_submission_id: read.submissionId,
          sent_at: new Date().toISOString(),
          contractor_signed_at: null,
          completed_at: null,
          signed_at: null,
          expires_at: expireAt,
          decline_reason: null,
        },
        SENDABLE,
        version.id,
      ));
  } catch (e) {
    console.error((e as Error).message);
  }
  if (!saved) {
    // Only this send's links are removed: a send that won meanwhile keeps its own.
    await pgAdmin(`agreement_signing?agreement_id=eq.${agreement.id}&submission_id=eq.${read.submissionId}`, { method: "DELETE" });
    await withdraw(read.submissionId, "send didn't complete");
    return { ok: false, error: "It changed while sending (a new save, or someone else sent it). Reload and check before sending again." };
  }
  await addAdminEvent(quote.id, "agreement_sent", { agreement_id: agreement.id, version_no: version.version_no, by: session.staff.id });

  // The contractor signs first: they're texted their own DocuSeal signing link (no CRM login needed, works on a
  // phone), whoever pressed Send. Only the Contractor's link is ever texted here, never the customer's.
  const contractorLink = contractorSignLink(read.signers);
  if (contractor.phone && contractorLink) {
    await sendSms(
      contractor.phone,
      text([`Please sign the agreement for ${body.values.customer_name} (v${version.version_no}). Sign here:`, "", contractorLink]),
      { quoteId: quote.id, kind: "agreement_sign_crew", role: "crew" },
    ).catch(() => {});
  } else if (!contractorLink) {
    console.error("[signing] no contractor DocuSeal link to text for agreement", agreement.id);
  }
  return { ok: true };
}

/** Withdraw an agreement that is out for signature: archive it in DocuSeal and make it an editable draft again. */
export async function cancelSigning(session: Session, quote: Quote, agreement: Agreement): Promise<SendResult> {
  if (!canEditJobAgreement(session, quote)) return { ok: false, error: "Only the owner or the job's contractor can cancel this." };
  if (agreement.status !== "sent" && agreement.status !== "contractor_signed") return { ok: false, error: "This agreement isn't out for signature." };
  if (agreement.docuseal_submission_id) {
    const r = await archiveSubmission(agreement.docuseal_submission_id);
    if (!r.ok && r.status !== 404) return { ok: false, error: `DocuSeal didn't cancel it: ${r.error}` };
  }
  // The links die first: if that fails, nothing else changes and Cancel can simply be pressed again. (Cleared the
  // other way round, a leftover row would block every later send.)
  const del = await pgAdmin(`agreement_signing?agreement_id=eq.${agreement.id}`, { method: "DELETE" });
  if (!del.ok) return { ok: false, error: "Couldn't cancel just now. Try again." };
  let ok = false;
  try {
    ok = await patchAgreement(agreement.id, { status: "pending", docuseal_submission_id: null }, ["sent", "contractor_signed"]);
  } catch (e) {
    console.error((e as Error).message);
  }
  if (!ok) return { ok: false, error: "It changed meanwhile (maybe it was just signed). Reload." };
  await addAdminEvent(quote.id, "agreement_cancelled", { agreement_id: agreement.id, by: session.staff.id });
  return { ok: true };
}

type AgreementForEvent = Agreement & { quote: Pick<Quote, "id" | "name" | "phone" | "assigned_to" | "service" | "address" | "job_token"> | null };

/** Act on one verified DocuSeal webhook. Returns what happened, for the log; throws (so DocuSeal retries) on failure. */
export async function handleDocusealEvent(e: DocusealEvent, payload: unknown): Promise<string> {
  const key = `submission_id=eq.${e.submissionId}&event_type=eq.${encodeURIComponent(e.type)}&signer_role=eq.${e.role ?? ""}&event_at=eq.${encodeURIComponent(e.at)}`;
  const seen = await pgAdmin(`document_events?${key}&select=id,processed_at&limit=1`);
  if (!seen.ok) throw new Error(`[signing] couldn't read document_events (${seen.status})`);
  const [prior] = (await seen.json()) as { id: string; processed_at: string | null }[];
  if (prior?.processed_at) return "duplicate";

  const ar = await pgAdmin(`agreements?docuseal_submission_id=eq.${e.submissionId}&select=*,quote:quote_requests(id,name,phone,assigned_to,service,address,job_token)&limit=1`);
  if (!ar.ok) throw new Error(`[signing] couldn't read the agreement (${ar.status})`);
  const agreement = ((await ar.json()) as AgreementForEvent[])[0] ?? null;

  if (!prior) {
    const rec = await pgAdmin("document_events?on_conflict=submission_id,event_type,signer_role,event_at", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify({ agreement_id: agreement?.id ?? null, submission_id: e.submissionId, event_type: e.type, signer_role: e.role ?? "", event_at: e.at, payload }),
    });
    if (!rec.ok) throw new Error(`[signing] document_events insert failed (${rec.status})`);
  }

  const outcome = agreement?.quote ? await act(agreement as AgreementForEvent & { quote: NonNullable<AgreementForEvent["quote"]> }, e) : await untracked(e);
  const done = await pgAdmin(`document_events?${key}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ processed_at: new Date().toISOString() }) });
  if (!done.ok) throw new Error(`[signing] couldn't mark the event processed (${done.status})`);
  return outcome;
}

/**
 * A signature on a submission this site sent but never recorded (the send timed out after DocuSeal had already
 * created it and emailed the contractor). It is withdrawn, so the customer's link (which DocuSeal may already have
 * emailed them) says it's no longer active and nothing can be signed that the site would never see. A submission
 * whose links were saved is a send still finishing, and is left alone. If DocuSeal can't withdraw it, this throws,
 * so the event stays unprocessed and DocuSeal's retry tries again.
 */
async function untracked(e: DocusealEvent): Promise<string> {
  if (e.type !== "form.completed" || !e.sentForAgreement) return "no matching agreement";
  const known = await pgAdmin(`agreement_signing?submission_id=eq.${e.submissionId}&select=agreement_id&limit=1`);
  if (!known.ok) throw new Error(`[signing] couldn't read agreement_signing (${known.status})`);
  if (((await known.json()) as unknown[]).length) return "no matching agreement (send still finishing)";
  // Only a submission for one of this site's agreements is touched.
  const ours = await pgAdmin(`agreements?id=eq.${e.sentForAgreement}&select=id&limit=1`);
  if (!ours.ok) throw new Error(`[signing] couldn't read the agreement (${ours.status})`);
  if (!((await ours.json()) as unknown[]).length) return "no matching agreement";
  const r = await archiveSubmission(e.submissionId);
  if (!r.ok && r.status !== 404) throw new Error(`[signing] couldn't withdraw untracked submission ${e.submissionId} (${r.status})`);
  console.error("[signing] withdrew an untracked DocuSeal submission", e.submissionId, "for agreement", e.sentForAgreement);
  return "untracked submission withdrawn";
}

async function act(agreement: AgreementForEvent & { quote: NonNullable<AgreementForEvent["quote"]> }, e: DocusealEvent): Promise<string> {
  // How the customer said they'll pay (the boxes they ticked when signing), kept on the job for the office and the
  // contractor. Before the status check: submission.completed can move the agreement to signed first, and this
  // form.completed then changes no status but still carries their ticks.
  // The customer's own signature always writes it (null when they ticked nothing), so an earlier agreement's
  // ticks never stand in for this one's.
  const customerSigned = e.type === "form.completed" && e.role === "Customer";
  if ((customerSigned || e.payMethods.length) && agreement.status !== "void") {
    const saved = await pgAdmin(`quote_requests?id=eq.${agreement.quote.id}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ customer_pay_methods: e.payMethods.length ? e.payMethods : null }),
    });
    if (!saved.ok) throw new Error(`[signing] couldn't save the customer's payment choice (${saved.status})`);
    if (e.payMethods.length) {
      await addAdminEvent(agreement.quote.id, "payment_choice", { choice: "direct", methods: e.payMethods, agreement_id: agreement.id });
    }
  }
  const t = transitionFor(agreement.status as AgreementSigningStatus, e);
  if (t.kind === "none") return "recorded";
  const q = agreement.quote;
  const links = await signingFor(agreement.id);
  const signers = links?.signers ?? [];
  const mark = (role: "Contractor" | "Customer", patch: Partial<Signer>) => signers.map((s) => (s.role === role ? { ...s, ...patch } : s));

  if (t.kind === "contractor_signed") {
    const moved = await patchAgreement(agreement.id, { status: "contractor_signed", contractor_signed_at: e.at }, ["sent"]);
    if (links) await patchSigning(agreement.id, { signers: mark("Contractor", { completed_at: e.at }) });
    if (!moved) return "already moved";
    await addAdminEvent(q.id, "agreement_contractor_signed", { agreement_id: agreement.id });
    if (q.phone && links) {
      const sent = await sendSmsResult(
        q.phone,
        text([`Hi ${firstName(q.name)},`, "your contractor has signed your agreement. Please read and sign it here:", "", signLink(links.sign_token), "", BUSINESS]),
        { quoteId: q.id, kind: "agreement_sign_customer", role: "customer" },
      ).catch(() => null);
      if (sent?.ok) await patchSigning(agreement.id, { customer_texted_at: new Date().toISOString() });
    }
    // The owner hears too, unless the owner is the contractor who just signed. The status has already moved, so a
    // failure here is logged rather than thrown (a retry would find it "already moved" and text nobody anyway).
    await staffRow(links?.contractor_staff_id ?? q.assigned_to)
      .then((contractor) =>
        alertOwner(
          text([`CONTRACTOR SIGNED`, "", `${contractor?.full_name || "The contractor"} signed the agreement for ${q.name}. Waiting on ${firstName(q.name)} to sign now.`, "", hubLink(q.id)]),
          contractor?.phone,
          { quoteId: q.id, kind: "agreement_contractor_signed" },
        ),
      )
      .catch((err) => console.error("[signing] contractor-signed owner alert failed", agreement.id, (err as Error).message));
    return "contractor signed";
  }

  if (t.kind === "signed") {
    const stamp = new Date().toISOString().slice(0, 10);
    const base = `signed/${agreement.id}-${stamp}`;
    const pdfUrl = e.combinedDocumentUrl ?? e.documentUrls[0] ?? null;
    const [pdf, audit] = await Promise.all([
      pdfUrl ? storeSignedFile(pdfUrl, `${base}.pdf`, "application/pdf") : Promise.resolve(null),
      e.auditLogUrl ? storeSignedFile(e.auditLogUrl, `${base}-audit.pdf`, "application/pdf") : Promise.resolve(null),
    ]);
    const moved = await patchAgreement(
      agreement.id,
      { status: "signed", signed_at: e.at, completed_at: e.at, ...(pdf ? { signed_pdf_path: pdf, file_path: pdf } : {}), ...(audit ? { audit_log_path: audit } : {}) },
      ["sent", "contractor_signed"],
    );
    if (links) await patchSigning(agreement.id, { signers: mark("Customer", { completed_at: e.at }) });
    if (!moved) return "already moved";
    if (!pdf) console.error("[signing] signed but the PDF wasn't stored; it is fetched again on the next page view", agreement.id);
    await addAdminEvent(q.id, "agreement_signed", { agreement_id: agreement.id, stored: Boolean(pdf) });
    // The contractor who signed it hears that the customer has too, so they can go ahead. The status has already
    // moved, so a failure here is logged rather than thrown (a retry would find it "already moved" and text nobody).
    const contractor = await staffRow(links?.contractor_staff_id ?? q.assigned_to).catch(() => null);
    let crewTexted = false;
    if (contractor?.phone) {
      crewTexted = await sendSms(
        contractor.phone,
        text([
          "AGREEMENT SIGNED",
          "",
          `${q.name} signed the agreement. You've both signed, so you're clear to go ahead.`,
          "",
          ...block("Customer:", q.name, q.phone),
          ...block("Job:", q.service, q.address),
          ...block("Signed copy:", hubLink(q.id)),
          ...block("Job page:", q.job_token ? jobLink(q.job_token) : null),
          "Both links need your CRM sign-in.",
        ]),
        { quoteId: q.id, kind: "agreement_signed_crew", role: "crew" },
      ).catch((err) => {
        console.error("[signing] customer-signed crew text failed", agreement.id, (err as Error).message);
        return false;
      });
    } else {
      console.warn("[signing] customer signed but no contractor phone to text", agreement.id, contractor ? "no phone on file" : "contractor not found");
    }
    // The owner too. An owner who is also the job's contractor got the crew text above, so their number is left out,
    // but only if that text went out: otherwise they'd hear nothing.
    await alertOwner(text([`AGREEMENT SIGNED`, "", `${q.name} signed the agreement.`, "", hubLink(q.id)]), crewTexted ? contractor?.phone : null, { quoteId: q.id, kind: "agreement_signed" }).catch((err) =>
      console.error("[signing] customer-signed owner alert failed", agreement.id, (err as Error).message),
    );
    return "signed";
  }

  // Declined or expired.
  const moved = await patchAgreement(
    agreement.id,
    t.kind === "declined" ? { status: "declined", decline_reason: t.reason } : { status: "expired" },
    ["sent", "contractor_signed"],
  );
  if (links && t.kind === "declined" && t.role) await patchSigning(agreement.id, { signers: mark(t.role, { declined_at: e.at }) });
  if (!moved) return "already moved";
  await addAdminEvent(q.id, `agreement_${t.kind}`, { agreement_id: agreement.id, ...(t.kind === "declined" ? { by: t.role, reason: t.reason } : {}) });
  const who = t.kind === "declined" ? (t.role === "Contractor" ? "The contractor declined" : `${q.name} declined`) : "Nobody signed in time; it expired:";
  await alertOwner(
    text([`AGREEMENT ${t.kind.toUpperCase()}`, "", `${who} the agreement for ${q.name}.`, t.kind === "declined" && t.reason ? `Reason: ${t.reason}` : null, "It can be edited and sent again.", "", hubLink(q.id)]),
    null,
    { quoteId: q.id, kind: `agreement_${t.kind}` },
  );
  return t.kind;
}

/**
 * Catch up with DocuSeal when a webhook went missing: a signed agreement whose PDF didn't reach storage, or one
 * that DocuSeal says the contractor (or customer) has signed while we still show it waiting. Called on page views;
 * does nothing when everything already agrees. Errors are logged, never shown.
 */
export async function reconcileWithDocuseal(agreement: Agreement): Promise<boolean> {
  try {
    if (!agreement.docuseal_submission_id) return false;
    const needsFile = agreement.status === "signed" && !agreement.signed_pdf_path;
    const waiting = agreement.status === "sent" || agreement.status === "contractor_signed";
    if (!needsFile && !waiting) return false;
    const sub = await getSubmission(agreement.docuseal_submission_id, 5_000);
    if (!sub.ok) return false;
    // Withdrawn in DocuSeal by hand: its links are dead, so nobody is texted one.
    if (waiting && sub.data.archived_at) return false;
    if (waiting) {
      const done = (sub.data.submitters ?? []).filter((s) => s.completed_at && (s.role === "Contractor" || s.role === "Customer"));
      const at = (role: string) => done.find((s) => s.role === role)?.completed_at ?? null;
      const fake = (type: string, role: "Contractor" | "Customer" | null, when: string): DocusealEvent => ({
        type, at: new Date(when).toISOString(), submissionId: agreement.docuseal_submission_id!, role, declineReason: null,
        auditLogUrl: sub.data.audit_log_url ?? null, combinedDocumentUrl: sub.data.combined_document_url ?? null,
        documentUrls: (sub.data.documents ?? []).map((d) => d.url).filter((u): u is string => Boolean(u)),
        sentForAgreement: agreement.id,
        // The payment boxes the customer ticked, for a signature this site missed.
        payMethods: methodsFromSignedValues((sub.data.submitters ?? []).find((s) => s.role === "Customer")?.values),
      });
      const c = at("Contractor");
      const k = at("Customer");
      if (sub.data.status === "completed" && k) return (await handleDocusealEvent(fake("submission.completed", null, k), { reconciled: true })) === "signed";
      if (agreement.status === "sent" && c) return (await handleDocusealEvent(fake("form.completed", "Contractor", c), { reconciled: true })) === "contractor signed";
      return false;
    }
    const base = `signed/${agreement.id}-${(agreement.completed_at ?? new Date().toISOString()).slice(0, 10)}`;
    const pdfUrl = sub.data.combined_document_url ?? sub.data.documents?.[0]?.url ?? null;
    const [pdf, audit] = await Promise.all([
      pdfUrl ? storeSignedFile(pdfUrl, `${base}.pdf`, "application/pdf") : Promise.resolve(null),
      sub.data.audit_log_url && !agreement.audit_log_path ? storeSignedFile(sub.data.audit_log_url, `${base}-audit.pdf`, "application/pdf") : Promise.resolve(null),
    ]);
    if (!pdf) return false;
    return await patchAgreement(agreement.id, { signed_pdf_path: pdf, file_path: pdf, ...(audit ? { audit_log_path: audit } : {}) }, ["signed"]);
  } catch (e) {
    console.error("[signing] reconcile failed", agreement.id, (e as Error).message);
    return false;
  }
}

/** At most one sweep per server instance this often: opening the CRM runs one, and pages are opened a lot. */
const SWEEP_EVERY_MS = 2 * 60_000;
let lastSweep = 0;

/**
 * The safety net under DocuSeal's webhooks: every agreement still out for signature (or signed without its PDF
 * stored) is checked against DocuSeal, so a signature whose webhook never arrived still moves the agreement on,
 * texts the customer their link, the contractor once the customer has signed, and the owner, without anyone
 * opening that agreement. Run by both daily
 * crons and, at most every couple of minutes, whenever staff open the CRM. Never throws. Returns how many moved.
 */
export async function reconcileOutstanding(opts?: { force?: boolean }): Promise<number> {
  if (!docusealConfigured()) return 0;
  if (!opts?.force && Date.now() - lastSweep < SWEEP_EVERY_MS) return 0;
  lastSweep = Date.now();
  try {
    // Expired ones are left alone after a day's grace: DocuSeal won't let anyone sign them. A signed PDF that
    // still hasn't been stored after a week stops being fetched (DocuSeal's links will have expired).
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const res = await pgAdmin(
      `agreements?docuseal_submission_id=not.is.null&or=(and(status.in.(sent,contractor_signed),or(expires_at.is.null,expires_at.gt.${since})),and(status.eq.signed,signed_pdf_path.is.null,completed_at.gt.${week}))&select=*&order=sent_at.desc&limit=25`,
    );
    if (!res.ok) throw new Error(`couldn't list agreements (${res.status})`);
    let moved = 0;
    // One at a time: a handful of DocuSeal reads, and each already guards itself against a racing webhook.
    for (const a of (await res.json()) as Agreement[]) if (await reconcileWithDocuseal(a)) moved += 1;
    if (moved) console.info("[signing] sweep caught up", moved, "agreement(s) DocuSeal's webhooks hadn't reported");
    return moved;
  } catch (e) {
    console.error("[signing] sweep failed", (e as Error).message);
    return 0;
  }
}

/** reconcileOutstanding after the response is sent, so opening the CRM never waits on DocuSeal. */
export async function reconcileOutstandingInBackground(): Promise<void> {
  try {
    const { after } = await import("next/server");
    after(() => reconcileOutstanding().catch(() => 0));
  } catch {
    await reconcileOutstanding().catch(() => 0);
  }
}
