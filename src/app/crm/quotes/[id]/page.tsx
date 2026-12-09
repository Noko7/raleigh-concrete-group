import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { requireSession } from "@/lib/crm/auth";
import { approvalCreditCents, firstNameOf, boughtLines, changeStartLines, QUOTE_TTL_DAYS, requestedVisitOf, visitDateOf } from "@/lib/crm/constants";
import { BUSINESS_TZ, todayYmd } from "@/lib/crm/clock";
import { depositDueNowCents, toCents } from "@/lib/crm/fees";
import { SITE_ORIGIN } from "@/lib/crm/env";
import { dict, fill, isLocale } from "@/lib/crm/i18n";
import { crmBase } from "@/lib/crm/nav";
import { eventActor, eventText, quoteSends } from "@/lib/crm/events";
import { signMediaPath } from "@/lib/crm/media-token";
import { correctableReason, jobLedger, payeeState } from "@/lib/crm/payments";
import { agreementHeadline, docsLine, shownStatus } from "@/lib/crm/documents";
import { listReceiptsForJob } from "@/lib/crm/receipts";
import { listCrewViews } from "@/lib/crm/crew-views";
import { usd } from "@/lib/crm/fees";
import {
  getQuote,
  isQuoteExpired,
  listAgreementsForQuote,
  listContractors,
  listEvents,
  listMessages,
  listQuoteOptions,
  listQuoteFormDrafts,
  listQuotePackages,
  listStaff,
} from "@/lib/crm/queries";
import { draftSummary } from "@/lib/crm/quote-form-draft";
import { lastUnsentPress, latestQuoteText } from "@/lib/crm/quote-status";
import { CopyField } from "../../copy-field";
import { PhotoGrid } from "../../photo-grid";
import { PhotoUpload } from "../../photo-upload";
import { AcceptOffline } from "./accept-offline";
import { ChangeOrder } from "./change-order";
import { CompleteCard } from "./complete-card";
import { MessageLog } from "./message-log";
import { JobSettings } from "./job-settings";
import { CustomerView } from "./customer-view";
import { QuoteEditor } from "./quote-editor";
import { JobDocsLine } from "./job-docs-line";
import { QuoteSends } from "./quote-sends";
import { CancelAppointment } from "./cancel-appointment";
import { QuotePayments } from "./quote-payments";
import { ScheduleCard } from "./schedule-card";
import { EstimateCard } from "./estimate-card";
import { preferredSlots } from "./types";
import { rotateTokens, setTestFlag } from "./status-actions";
import { methodList, PAYMENT_METHODS } from "@/lib/crm/pay-methods";

export const dynamic = "force-dynamic";

function fmt(iso: string) {
  return new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: BUSINESS_TZ });
}

// The six stages, left to right. "Lost" is an exit shown in place of the line.
const STAGES = [
  { key: "new", label: "Lead" },
  { key: "quoted", label: "Quoted" },
  { key: "approved", label: "Approved" },
  { key: "scheduled", label: "Scheduled" },
  { key: "completed", label: "Done" },
  { key: "paid", label: "Paid" },
] as const;

function shortDay(s: string) {
  return new Date(`${s}T00:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

function prettyDate(s: string) {
  return new Date(`${s}T00:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "long", day: "numeric", year: "numeric" });
}

export default async function QuoteDetail({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const base = await crmBase();
  const { id } = await params;

  const quote = await getQuote(session, id);
  if (!quote) notFound();

  const isOwner = session.staff.role === "owner";
  // Contractors have one job page, /job/<token> (the URL in their texts); this
  // is the owner's view, so anyone else is redirected there.
  if (!isOwner && quote.job_token) redirect(`/job/${quote.job_token}`);
  const locale = isLocale(session.staff.locale) ? session.staff.locale : "en";
  const t = dict(locale);
  // Independent queries, run in parallel.
  const [allStaff, events, messages, agreements, options, packages, crewViews, drafts] = await Promise.all([
    listStaff(session),
    listEvents(session, id),
    listMessages(session, id),
    listAgreementsForQuote(session, id),
    listQuoteOptions(session, id),
    listQuotePackages(session, id),
    // Owner only - an empty list for anybody else.
    listCrewViews(session, id),
    // Quotes typed and not sent yet; owner only, and only until one goes out.
    quote.quote_sent_at ? Promise.resolve([]) : listQuoteFormDrafts(session, id),
  ]);
  // Only for a contractor on a job with no crew link (the redirect catches the
  // rest), so it stays out of the batch.
  const contractors = (isOwner ? allStaff : await listContractors(session)).filter((s) => s.role === "contractor");
  const nameMap = new Map(allStaff.map((s) => [s.id, s.full_name || s.email || "Staff"]));
  // Another option may go out only while the quote is live and unanswered;
  // other states have their own controls on this page.
  // Not when it would turn the flat price of a quote with a breakdown into Option A: the lines would count twice
  // (addQuoteOption refuses too). Adding to existing options is fine.
  const canAddOption =
    (options.length === 0 || packages.length > 0) &&
    Boolean(quote.quote_sent_at) &&
    !quote.customer_response &&
    quote.status !== "lost" &&
    quote.status !== "completed" &&
    quote.status !== "paid";

  // Photos go through the authenticated proxy, signed for whoever is viewing:
  // getQuote already passed RLS as them, and the signature carries that
  // decision so the proxy needn't re-check per thumbnail.
  const viaProxy = (paths: string[] | null) =>
    (paths ?? []).map((p) => `${base}/api/file?${signMediaPath(p, session.staff.id)}`);
  const photoUrls = viaProxy(quote.file_urls);
  const internalUrls = viaProxy(quote.internal_urls);
  const beforeUrls = viaProxy(quote.before_urls);
  const afterUrls = viaProxy(quote.after_urls);
  // Either a booked in-person visit or an online customer's offered slot; only
  // one is ever set, and they're labelled differently.
  const visitDate = visitDateOf(quote);
  const offeredVisit = requestedVisitOf(quote);

  // The lead time limits customers, not the business: any day from today.
  const minJobDate = todayYmd();
  // Book or move the estimate visit, until a work day is booked. Plans jobs are priced from the drawings.
  const showEstimate =
    !quote.scheduled_date &&
    quote.quote_type !== "plans" &&
    quote.status !== "lost" &&
    quote.status !== "completed" &&
    quote.status !== "paid";
  // Scheduling only once the customer has said yes.
  const showSchedule = quote.customer_response === "accepted" && quote.status !== "lost";
  // ...and until then, a way to record a verbal yes. Only on a sent, priced
  // quote, so they're approving something they have in front of them.
  const showOfflineAccept =
    !quote.customer_response &&
    quote.status !== "lost" &&
    quote.status !== "completed" &&
    quote.status !== "paid" &&
    Boolean(quote.quote_sent_at) &&
    quote.quote_amount != null;

  // Money only once a price is agreed. Both reads in parallel.
  const [money, payee, receipts] = await Promise.all([
    showSchedule ? jobLedger(quote) : Promise.resolve(null),
    showSchedule ? payeeState(quote) : Promise.resolve(null),
    // Every receipt, whatever the job's state now: a receipt outlives a job moving to Lost.
    listReceiptsForJob(session, quote.id),
  ]);
  // Paid payments with no live receipt: before receipts started, or one that failed to issue. Owner only.
  const liveReceiptFor = new Set(receipts.filter((r) => !r.voided_at).map((r) => r.payment_id));
  const missingReceipts =
    isOwner && money
      ? money.rows
          .filter((r) => r.status === "paid" && !liveReceiptFor.has(r.id))
          .map((r) => ({ paymentId: r.id, amount_cents: r.amount_cents, method: r.method, paid_at: r.paid_at ?? r.created_at }))
      : [];
  const cardReady = money ? (payee?.ok ?? false) : false;

  // Change orders: on both pages, since office and crew both take these calls.
  // Not on closed-out work (an invoice dispute).
  const showChange = showSchedule && quote.status !== "completed" && quote.status !== "paid";
  const pendingChange =
    quote.change_requested_at && quote.change_amount != null
      ? {
          note: quote.change_note ?? "",
          amountCents: toCents(quote.change_amount),
          lines: quote.change_lines,
          depositCents: quote.change_deposit_cents,
        }
      : null;

  const customerLink = `${SITE_ORIGIN}/q/${quote.public_token}`;
  const jobLink = `${SITE_ORIGIN}/job/${quote.job_token}`;
  // Their page in preview mode (not counted as them opening it; buttons inert). Relative, so it is framed
  // from the same origin, and a Vercel preview frames its own deployment rather than production.
  const previewLink = `/q/${quote.public_token}?preview=1`;
  const mapsLink = quote.address
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(quote.address)}`
    : null;

  // ── What to do next ──
  // One card, one sentence, one button, from where the job is.
  const firstName = firstNameOf(quote.name, quote.name);
  // How the customer said they'll pay the contractor (ticked when they signed the agreement).
  const payPlan = PAYMENT_METHODS.filter((m) => (quote.customer_pay_methods ?? []).includes(m));
  const payPlanNote = payPlan.length ? ` Plans to pay by ${methodList(payPlan)}.` : "";
  const stageIndex = Math.max(0, STAGES.findIndex((st) => st.key === quote.status));
  const dueCents = money?.ledger.dueCents ?? 0;
  // Did the quote reach them? From the record, not anyone's memory: the quote text's own log row, any Send
  // press that didn't go, and the quote someone is typing and hasn't sent.
  const quoteText = latestQuoteText(messages, quote.phone);
  const writer = (staffId: string | null) => (staffId ? (nameMap.get(staffId) ?? "Someone") : "Someone");
  const unsentPress = lastUnsentPress(events, quote.quote_sent_at);
  const unsentPressLine = unsentPress
    ? unsentPress.kind === "unreached"
      ? `${writer(unsentPress.actor)} pressed Send ${fmt(unsentPress.at)} with no connection: it never reached us, so nothing went.`
      : unsentPress.kind === "error"
        ? `${writer(unsentPress.actor)} pressed Send ${fmt(unsentPress.at)} and the server hit an error. Check Texts sent below.`
        : `${writer(unsentPress.actor)} pressed Send ${fmt(unsentPress.at)} and it was refused: ${unsentPress.reason ?? "no reason recorded"}`
    : "";
  const draft = drafts[0] ?? null;
  const draftLine = draft
    ? (() => {
        const d = draftSummary(draft.draft);
        return `${writer(draft.staff_id)} started this quote (last typed ${fmt(draft.updated_at)}): ${
          d.price != null ? usd(Math.round(d.price * 100)) : "no price yet"
        }, ${d.sectionsDone} of ${d.sectionsTotal} sections written. ${firstName} hasn't been sent anything.`;
      })()
    : "";
  const textLine =
    quoteText.state === "texted"
      ? `Text accepted for delivery to ${quote.phone} ${fmt(quoteText.at)}.`
      : quoteText.state === "queued"
        ? `Text NOT sent yet: queued until ${fmt(quoteText.until)}.`
        : quoteText.state === "failed"
          ? `Text FAILED ${fmt(quoteText.at)}${quoteText.detail ? ` (${quoteText.detail.split("\n")[0].slice(0, 160)})` : ""}. Retry it under Texts sent, or call them.`
          : quoteText.state === "cancelled"
            ? "The quote text was cancelled before it went."
            : "No quote text on record.";

  const next: { tone: "go" | "wait" | "done" | "lost"; title: string; body: string; href?: string; cta?: string } =
    quote.status === "lost"
      ? isQuoteExpired(quote)
        ? {
            // Moved by the expiry sweep (or lost by hand after it ran out): sending again is the way back.
            tone: "lost",
            title: "Quote expired",
            body: `${firstName} didn't answer within ${QUOTE_TTL_DAYS} days of the last send, so it moved to Lost. Send it again to give them a fresh ${QUOTE_TTL_DAYS} days.`,
            href: "#quote",
            cta: "Send it again",
          }
        : { tone: "lost", title: "Marked lost", body: "Change the status under Job if it comes back." }
      : quote.status === "paid"
        ? { tone: "done", title: "All done", body: "The work is finished and the job is paid in full." }
        : quote.status === "completed"
          ? dueCents > 0
            ? { tone: "go", title: `Collect ${usd(dueCents)}`, body: "The work is done. Take the balance or record a payment.", href: "#payments", cta: "Take payment" }
            : { tone: "done", title: "Done and paid up", body: "Nothing is owed on this job." }
          : quote.status === "scheduled"
            ? {
                tone: "go",
                title: "Mark it done after the work",
                body: quote.scheduled_date
                  ? `Booked for ${prettyDate(quote.scheduled_date)}${quote.scheduled_time ? ` at ${quote.scheduled_time}` : ""}.`
                  : "It's on the calendar.",
                href: "#finish",
                cta: "Mark done",
              }
            : quote.customer_response === "accepted"
              ? {
                  tone: "go",
                  title: "Pick the work day",
                  body:
                    (quote.preferred_dates ?? []).filter(Boolean).length > 0
                      ? `${firstName} approved and suggested ${(quote.preferred_dates ?? []).filter(Boolean).map(shortDay).join(", ")}.${payPlanNote}`
                      : `${firstName} approved the quote.${payPlanNote}`,
                  href: "#schedule",
                  cta: "Schedule it",
                }
              : quote.customer_response === "declined"
                ? {
                    tone: "wait",
                    title: `${firstName} declined, now reopened`,
                    body: "Their link shows the quote again. Change the price or split it into a pick-one choice, then send it.",
                    href: "#quote",
                    cta: "Edit and send",
                  }
                : quote.quote_sent_at
                  ? {
                      tone: "wait",
                      // A text that failed or never went is the next thing to fix, not something to wait on.
                      title:
                        quote.view_count === 0 && (quoteText.state === "failed" || quoteText.state === "cancelled")
                          ? `${firstName} may not have the quote`
                          : `Waiting on ${firstName}`,
                      // Opened is the proof they have it; the text line says how it got (or didn't get) to them.
                      body: [
                        `Sent ${fmt(quote.quote_sent_at)}.`,
                        textLine,
                        quote.view_count > 0
                          ? `They opened it ${quote.view_count} time${quote.view_count === 1 ? "" : "s"}${quote.viewed_at ? `, last ${fmt(quote.viewed_at)}` : ""}, so they have it.`
                          : "Not opened yet.",
                        unsentPressLine,
                      ]
                        .filter(Boolean)
                        .join(" "),
                      href: showOfflineAccept ? "#accept" : undefined,
                      cta: showOfflineAccept ? "They said yes by phone" : undefined,
                    }
                  : {
                      tone: "go",
                      title: draft || unsentPress ? "Quote started, NOT sent" : "Send the quote",
                      body: [
                        draftLine,
                        unsentPressLine,
                        visitDate
                          ? `Visit ${prettyDate(visitDate)}${quote.visit_time ? ` at ${quote.visit_time}` : ""}. Price it after.`
                          : photoUrls.length
                            ? `${firstName} sent ${photoUrls.length} photo${photoUrls.length === 1 ? "" : "s"}. Price it from those.`
                            : `No photos yet. Call ${firstName} or book a visit.`,
                      ]
                        .filter(Boolean)
                        .join(" "),
                      href: "#quote",
                      cta: "Write the quote",
                    };

  const phoneDigits = quote.phone.replace(/[^0-9+]/g, "");
  const photoCount = internalUrls.length + beforeUrls.length + afterUrls.length;

  return (
    <main className="crm-page jb">
      <div className="crm-breadcrumb">
        <Link href={`${base}/`}>{t.job.backToAll}</Link>
      </div>

      {/* ── Who, and the three ways to reach them ── */}
      <header className="jb-head">
        <div className="jb-id">
          <div className="jb-name">
            <h1>{quote.name}</h1>
            <span className={`crm-badge crm-badge-${quote.status}`}>{t.status[quote.status] ?? quote.status}</span>
            {quote.is_test && <span className="test-pill">Practice</span>}
          </div>
          <p className="jb-what">
            {[quote.service, quote.address].filter(Boolean).join(" · ") || t.job.na}
          </p>
        </div>
        <nav className="jb-actions" aria-label="Contact">
          <a href={`tel:${phoneDigits}`} className="crm-btn crm-btn-primary">Call</a>
          <a href={`sms:${phoneDigits}`} className="crm-btn crm-btn-ghost">Text</a>
          {mapsLink && (
            <a href={mapsLink} target="_blank" rel="noreferrer" className="crm-btn crm-btn-ghost">Map</a>
          )}
          {/* Opening the real link from here would count as them viewing it, and its buttons work. */}
          <CustomerView url={previewLink} customerName={quote.name} label="Their quote page" />
          <a href={jobLink} target="_blank" rel="noreferrer" className="crm-btn crm-btn-ghost">Crew job page</a>
          {/* Any priced quote, whatever its stage: the staff copy has no expiry. */}
          {quote.quote_amount != null && (
            <a href={`/crm/api/quote-pdf?id=${quote.id}`} className="crm-btn crm-btn-ghost">Download PDF</a>
          )}
        </nav>
      </header>

      {/* ── Where it is ── */}
      {quote.status === "lost" ? null : (
        <ol className="jb-stages" aria-label="Job stage">
          {STAGES.map((st, i) => (
            <li
              key={st.key}
              className={i < stageIndex ? "jb-stage jb-stage-past" : i === stageIndex ? "jb-stage jb-stage-now" : "jb-stage"}
              aria-current={i === stageIndex ? "step" : undefined}
            >
              {st.label}
            </li>
          ))}
        </ol>
      )}

      {/* ── What to do about it ── */}
      <section className={`jb-next jb-next-${next.tone}`} aria-label="Next up">
        <div>
          <p className="jb-next-title">{next.title}</p>
          <p className="jb-next-body">{next.body}</p>
        </div>
        {next.href && next.cta && (
          <a href={next.href} className="crm-btn crm-btn-primary jb-next-btn">
            {next.cta}
          </a>
        )}
      </section>

      <div className="jb-grid">
        {/* ── The work: whichever step is live, then the quote ── */}
        <div className="jb-main">
          {showEstimate && (
            <div className="jb-o-step" id="estimate">
              <EstimateCard
                id={quote.id}
                date={visitDate ?? offeredVisit}
                time={quote.visit_time}
                booked={Boolean(visitDate)}
                minDate={minJobDate}
                locale={locale}
              />
            </div>
          )}

          {showOfflineAccept && (
            <div className="jb-o-step" id="accept">
              <AcceptOffline
                id={quote.id}
                customerName={quote.name}
                amount={quote.quote_amount}
                options={options.map((o) => ({
                  id: o.id,
                  title: o.title,
                  description: o.description,
                  amount: Number(o.amount),
                  required: o.required,
                }))}
                packages={packages.map((p) => ({
                  id: p.id,
                  title: p.title,
                  amount: Number(p.amount),
                  recommended: p.recommended,
                }))}
                minDate={minJobDate}
                locale={locale}
              />
            </div>
          )}

          {showSchedule && (
            <div className="jb-o-step" id="schedule">
              <ScheduleCard
                id={quote.id}
                scheduledDate={quote.scheduled_date}
                scheduledTime={quote.scheduled_time}
                preferred={preferredSlots(quote.preferred_dates, quote.preferred_times)}
                minDate={minJobDate}
                locale={locale}
              />
            </div>
          )}

          {/* Change to an agreed job, right after the day it would change. */}
          {showChange && money && (
            <div className="jb-o-step" id="change">
              <ChangeOrder
                id={quote.id}
                customerName={quote.name}
                totalCents={money.ledger.totalCents}
                paidCents={money.ledger.paidCents}
                // Shown on the review step so nobody has to trust the total.
                payments={money.rows.map((r) => ({
                  id: r.id,
                  method: r.method,
                  amountCents: r.amount_cents,
                  netCents: r.amount_cents - r.refunded_cents,
                  status: r.status,
                  when: r.paid_at ?? r.created_at,
                  note: r.note,
                }))}
                bookedFor={
                  quote.scheduled_date
                    ? `${prettyDate(quote.scheduled_date)}${quote.scheduled_time ? ` at ${quote.scheduled_time}` : ""}`
                    : null
                }
                workCompleted={Boolean(quote.completed_at)}
                pending={pendingChange}
                lines={changeStartLines(boughtLines(options), quote.quote_amount, quote.service, approvalCreditCents(quote))}
                creditCents={approvalCreditCents(quote)}
                jobHasLines={boughtLines(options).length > 0}
                canBreakDown={packages.length === 0}
                canApplyAgreed={isOwner}
                locale={locale}
              />
            </div>
          )}

          {quote.status === "scheduled" && (
            <div className="jb-o-step" id="finish">
              <CompleteCard
                id={quote.id}
                title={t.finish.title}
                hint={t.finish.hint}
                // Not a warning: the two-day reminder is a courtesy check-in.
                statusNote={quote.confirmed_at ? t.finish.confirmed : t.finish.scheduledNote}
                statusIsWarning={false}
                buttonLabel={t.finish.markCompleted}
                beforeCount={quote.before_urls?.length ?? 0}
                afterCount={quote.after_urls?.length ?? 0}
              />
            </div>
          )}

          {/* From approval on: deposits come long before the work is done. */}
          {money && (
            <div className="jb-o-step" id="payments">
              {approvalCreditCents(quote) > 0 && (
                <p className="crm-sm jb-credit" role="note">
                  {fill(t.job.approvalCredit, { name: firstName, amount: usd(approvalCreditCents(quote)) })}
                </p>
              )}
              {payPlan.length > 0 && (
                <p className="crm-muted crm-sm jb-payplan">
                  {firstName} plans to pay the contractor by <strong>{methodList(payPlan)}</strong>.
                </p>
              )}
              <QuotePayments
                id={quote.id}
                locale={locale}
                isOwner={isOwner}
                cardReady={cardReady}
                onlineCard={!(payee && !payee.ok && payee.reason === "turned_off")}
                totalCents={money.ledger.totalCents}
                paidCents={money.ledger.paidCents}
                dueCents={money.ledger.dueCents}
                dueNowCents={depositDueNowCents(quote.deposit_target_cents, money.ledger.paidCents, money.ledger.dueCents)}
                feeTotalCents={money.ledger.feeTotalCents}
                feeRate={money.rate}
                feeCollectedCents={money.ledger.feeCollectedCents}
                feeDueCents={money.ledger.feeDueNowCents}
                feeWaivedCents={money.ledger.feeWaivedCents}
                feeWaivedNote={quote.fee_waived_note ?? null}
                feeSettledCents={money.ledger.feeSettledCents}
                rows={money.rows.map((r) => ({
                  id: r.id,
                  method: r.method,
                  amount_cents: r.amount_cents,
                  refunded_cents: r.refunded_cents,
                  status: r.status,
                  paid_at: r.paid_at,
                  created_at: r.created_at,
                  // Only a settled card payment has anything on Stripe to reverse.
                  refundable:
                    r.method === "card" && r.status !== "pending" && Boolean(r.payment_intent_id && r.stripe_account_id),
                  // Only hand-recorded rows; same check as the action, so the
                  // button never offers what the server would refuse.
                  correctable: correctableReason(r) === null,
                  note: r.note,
                  fee_cents: r.fee_cents,
                }))}
              />
            </div>
          )}

          <div className="jb-o-step" id="documents">
            <JobDocsLine
              href={`${base}/documents/${quote.id}`}
              line={docsLine({
                agreement: agreementHeadline(agreements.map(shownStatus)),
                receipts: receipts.filter((r) => !r.voided_at).length,
              })}
              warning={
                missingReceipts.length > 0
                  ? `${missingReceipts.length} ${missingReceipts.length === 1 ? "payment needs" : "payments need"} a receipt`
                  : null
              }
            />
          </div>

          <QuoteEditor
            id={quote.id}
            simple={session.staff.simple_quote_form === true}
            options={options.map((o) => ({
              id: o.id,
              title: o.title,
              description: o.description,
              // numeric(10,2) arrives as a string from PostgREST.
              amount: Number(o.amount),
              required: o.required,
              customer_response: o.customer_response,
            }))}
            packages={packages.map((p) => ({
              id: p.id,
              title: p.title,
              description: p.description,
              amount: Number(p.amount),
              recommended: p.recommended,
              customer_response: p.customer_response,
            }))}
            customerName={quote.name}
            service={quote.service}
            previewUrl={previewLink}
            awaitingReply={Boolean(quote.quote_sent_at) && !quote.customer_response}
            initial={{
              quote_amount: quote.quote_amount,
              quote_summary: quote.quote_summary,
              customer_response: quote.customer_response,
              status: quote.status,
              quote_scope: quote.quote_scope,
              quote_permits: quote.quote_permits,
              quote_prep: quote.quote_prep,
              quote_pour: quote.quote_pour,
              quote_cleanup: quote.quote_cleanup,
              estimated_duration: quote.estimated_duration,
            }}
          />

          {/* Every price this customer has been given; where a quote is
              retracted or another option goes out. */}
          <QuoteSends
              quoteId={quote.id}
              customerName={quote.name}
              sends={quoteSends(events, quote.quote_amount)}
              canRetract={isOwner}
              canAddOption={canAddOption}
              currentAmount={quote.quote_amount}
              service={quote.service}
              options={packages.map((p) => ({ id: p.id, title: p.title, amount: Number(p.amount), recommended: p.recommended }))}
              locale={locale}
            />
        </div>

        {/* ── The facts: who, what they asked for, the job's settings ── */}
        <aside className="jb-side">
          <div className="crm-card jb-o-customer">
            <h2 className="crm-card-title">{t.job.customer}</h2>
            <dl className="crm-dl jb-dl">
              <div>
                <dt>{t.job.phone}</dt>
                <dd>
                  <a href={`tel:${phoneDigits}`}>{quote.phone}</a>
                </dd>
              </div>
              {quote.cc_phone && (
                <div>
                  <dt>{t.job.ccPhone}</dt>
                  <dd>
                    <a href={`tel:${quote.cc_phone}`}>{quote.cc_phone}</a>
                    <span className="crm-muted crm-sm"> ({t.job.ccPhoneHint})</span>
                  </dd>
                </div>
              )}
              {quote.email && (
                <div>
                  <dt>{t.job.email}</dt>
                  <dd>
                    <a href={`mailto:${quote.email}`}>{quote.email}</a>
                  </dd>
                </div>
              )}
              <div>
                <dt>{t.job.type}</dt>
                <dd>
                  {quote.quote_type === "online"
                    ? t.job.typeOnline
                    : quote.quote_type === "plans"
                      ? t.job.typePlans
                      : quote.quote_type === "inperson"
                        ? t.job.typeInPerson
                        : t.job.na}
                </dd>
              </div>
              {visitDate && (
                <div>
                  <dt>{t.job.requestedVisit}</dt>
                  <dd>
                    <strong className="crm-link-strong">{prettyDate(visitDate)}</strong>
                    {quote.visit_time ? ` ${t.contractorJob.at} ${quote.visit_time}` : ""}
                  </dd>
                </div>
              )}
              {offeredVisit && (
                <div>
                  <dt>{t.job.offeredVisit}</dt>
                  <dd>
                    {prettyDate(offeredVisit)}
                    {quote.visit_time ? ` ${t.contractorJob.at} ${quote.visit_time}` : ""}
                    <span className="crm-muted crm-sm"> ({t.job.offeredVisitHint})</span>
                  </dd>
                </div>
              )}
              {!visitDate && !offeredVisit && quote.preferred_time && (
                <div>
                  <dt>{t.job.preferredTime}</dt>
                  <dd>{quote.preferred_time}</dd>
                </div>
              )}
              <div>
                <dt>{t.job.received}</dt>
                <dd>{fmt(quote.created_at)}</dd>
              </div>
              <div>
                <dt>{t.job.customerViews}</dt>
                <dd>
                  {quote.view_count} {quote.viewed_at ? `· ${t.job.firstViewed} ${fmt(quote.viewed_at)}` : `· ${t.job.notOpened}`}
                </dd>
              </div>
              {/* Owner only: how often the crew opened this job. */}
              {isOwner && (quote.assigned_to || crewViews.length > 0) && (
                <div>
                  <dt>{t.job.crewViews}</dt>
                  <dd>
                    {crewViews.length === 0
                      ? t.job.crewNotOpened
                      : crewViews.map((v) => (
                          <span key={v.staff_id} className="crm-crew-view">
                            {nameMap.get(v.staff_id) ?? "Staff"} · {v.view_count}{" "}
                            {v.view_count === 1 ? t.job.time : t.job.times} · {t.job.lastViewed} {fmt(v.last_viewed_at)}
                            {/* Trying to get back into a job after it was marked Lost. */}
                            {v.closed_view_count > 0 && (
                              <strong className="crm-crew-view-closed">
                                {" "}· {v.closed_view_count} {v.closed_view_count === 1 ? t.job.tryAfterLost : t.job.triesAfterLost}
                                {v.last_closed_view_at ? ` (${t.job.lastViewed} ${fmt(v.last_closed_view_at)})` : ""}
                              </strong>
                            )}
                          </span>
                        ))}
                  </dd>
                </div>
              )}
            </dl>
            {quote.details && (
              <div className="crm-details-block">
                <h3>{t.job.projectDetails}</h3>
                <p>{quote.details}</p>
              </div>
            )}
          </div>

          <JobSettings
            id={quote.id}
            isOwner={isOwner}
            contractors={contractors.map((c) => ({ id: c.id, label: c.full_name || c.email || "Contractor" }))}
            initial={{
              name: quote.name,
              status: quote.status,
              assigned_to: quote.assigned_to,
              internal_notes: quote.internal_notes,
              cc_phone: quote.cc_phone ?? null,
            }}
          />

          <div className="crm-card jb-o-photos">
            <h2 className="crm-card-title">
              {t.job.photos} ({photoUrls.length})
            </h2>
            {photoUrls.length === 0 ? (
              <p className="crm-muted">{quote.quote_type === "online" ? t.job.noFiles : t.job.noFilesInPerson}</p>
            ) : (
              <PhotoGrid urls={photoUrls} />
            )}
          </div>

          {/* Occasionally used things, closed by default; each count says
              whether anything's inside. */}
          <div className="jb-more">
            {/* Ours, apart from the customer's uploads: before/after is the
                record of the work. */}
            <details className="jb-fold">
              <summary>
                Our photos <span className="jb-count">{photoCount}</span>
              </summary>
              <div className="jb-fold-body">
                <p className="crm-muted crm-sm">Only staff see these. The customer&apos;s quote page never shows photos.</p>
                <h3 className="crm-photo-head">Site notes ({internalUrls.length})</h3>
                {internalUrls.length > 0 && <PhotoGrid urls={internalUrls} />}
                <PhotoUpload quoteId={quote.id} kind="internal" label="Add site photos" />
                <h3 className="crm-photo-head">Before ({beforeUrls.length})</h3>
                {beforeUrls.length > 0 && <PhotoGrid urls={beforeUrls} />}
                <PhotoUpload quoteId={quote.id} kind="before" label="Add before photos" />
                <h3 className="crm-photo-head">After ({afterUrls.length})</h3>
                {afterUrls.length > 0 && <PhotoGrid urls={afterUrls} />}
                <PhotoUpload quoteId={quote.id} kind="after" label="Add after photos" />
              </div>
            </details>

            {/* Whether anyone was told, then the job's full history. */}
            <details className="jb-fold">
              <summary>
                Texts sent <span className="jb-count">{messages.length}</span>
              </summary>
              <div className="jb-fold-body jb-fold-flat">
                <MessageLog messages={messages} isOwner={isOwner} />
              </div>
            </details>

            <details className="jb-fold">
              <summary>
                {t.job.activity} <span className="jb-count">{events.length}</span>
              </summary>
              <div className="jb-fold-body">
                {events.length === 0 ? (
                  <p className="crm-muted crm-sm">Nothing yet.</p>
                ) : (
                  <ul className="crm-timeline">
                    {events.map((e) => (
                      <li key={e.id}>
                        <span className="crm-timeline-dot" />
                        <div>
                          <strong>{eventText(e, nameMap)}</strong>
                          <div className="crm-muted crm-sm">
                            {eventActor(e, nameMap)} · {fmt(e.created_at)}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </details>


            {(quote.scheduled_date || visitDate) && quote.status !== "completed" && quote.status !== "paid" && (
              <details className="jb-fold">
                <summary>{t.calendar.cancelAppt}</summary>
                {/* One control per appointment: work day and visit are
                    different days and different texts. */}
                <div className="jb-fold-body">
                  {quote.scheduled_date && (
                    <CancelAppointment id={quote.id} kind="job" customerName={quote.name} locale={locale} />
                  )}
                  {visitDate && <CancelAppointment id={quote.id} kind="visit" customerName={quote.name} locale={locale} />}
                </div>
              </details>
            )}

            <details className="jb-fold">
              <summary>{t.links.title}</summary>
              <div className="jb-fold-body">
                <p className="crm-muted crm-sm">{t.links.hint}</p>
                <CopyField label={t.links.customerLink} value={customerLink} openHref={previewLink} />
                <CopyField label={t.links.jobLink} value={jobLink} openHref={jobLink} />
                <div className="crm-editor-foot">
                  <form action={rotateTokens}>
                    <input type="hidden" name="id" value={quote.id} />
                    <button type="submit" className="crm-btn crm-btn-ghost">
                      {t.links.regenerate}
                    </button>
                  </form>
                  <span className="crm-muted crm-sm">{t.links.regenerateHint}</span>
                </div>
              </div>
            </details>

            {/* Rarely used, and the only control that changes what the business
                thinks it earned: practice leads stay out of every Money figure. */}
            {isOwner && (
              <details className="jb-fold">
                <summary>
                  Test lead {quote.is_test && <span className="test-pill">Practice</span>}
                </summary>
                <div className="jb-fold-body">
                  <p className="crm-muted crm-sm">
                    {quote.is_test
                      ? "This lead is practice. Payments on it are real rows written by the real code, and none of them count on the Money page."
                      : "Use this on a lead you are testing a feature or a payment with. Nothing about how it behaves changes; it just stops counting as money."}
                  </p>
                  <div className="crm-editor-foot">
                    <form action={setTestFlag}>
                      <input type="hidden" name="id" value={quote.id} />
                      <input type="hidden" name="isTest" value={quote.is_test ? "0" : "1"} />
                      <button type="submit" className="crm-btn crm-btn-ghost">
                        {quote.is_test ? "This is a real job" : "Mark as a test lead"}
                      </button>
                    </form>
                  </div>
                </div>
              </details>
            )}
          </div>
        </aside>
      </div>
    </main>
  );
}
