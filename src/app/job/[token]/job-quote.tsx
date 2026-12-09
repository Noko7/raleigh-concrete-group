"use client";

import { startTransition, useActionState, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { BUSINESS_TZ } from "@/lib/crm/clock";
import { dollars, packageLetter, QUOTE_SECTION_FIELDS, type QuoteSectionField } from "@/lib/crm/constants";
import { dict, tr, fill, intlLocale, type Locale } from "@/lib/crm/i18n";
import { saveQuote } from "@/app/crm/quotes/[id]/save-actions";
import { autosaveQuoteDraft, reportOfflineSends } from "@/app/crm/quotes/[id]/draft-actions";
import {
  jobTitleGuess,
  keepFlatPrice,
  MoreWaysToPrice,
  OptionBuilder,
  previewOf,
  rowsFromOptions,
  rowsMatch,
  rowsToJson,
  rowsTotal,
  type OptionRow,
  type StoredOption,
} from "@/app/crm/quotes/[id]/option-builder";
import {
  PackageBuilder,
  packagesFromOptionRows,
  filledPackages,
  keepFlatPricePackage,
  leadPackageAmount,
  offersChoice,
  packageAmountOf,
  packagesMatch,
  packagesToJson,
  rowsFromPackages,
  type PackageRow,
  type StoredPackage,
} from "@/app/crm/quotes/[id]/package-builder";
import type { SaveState } from "@/app/crm/quotes/[id]/types";
import { EnglishReview, type EnglishField } from "@/components/english-review";
import { SpellTextarea } from "@/components/spell-field";
import { markEnglish, toCustomerEnglish } from "@/lib/crm/translate-client";
import type { TranslateField } from "@/lib/crm/translate-fields";
import {
  blankSections,
  CustomerPreview,
  emptySections,
  PickOneSuggestion,
  PriceCard,
  SectionsEditor,
  type Sections,
} from "@/components/quote-form-parts";
import {
  isBlankDraft,
  newerDraft,
  QUOTE_FORM_DRAFT_VERSION,
  sameDraftContent,
  type QuoteFormDraft,
} from "@/lib/crm/quote-form-draft";
import { EDIT_QUOTE_EVENT } from "./quote-edit-shortcut";
import { addLocalAttempt, readLocalDraft, writeLocalDraft } from "./quote-draft-store";

// Same server action as the CRM, so validation, customer text and log are identical.
// Collapsed by default: an open price form would push the day-confirming buttons off screen.
export function JobQuote({
  id,
  locale,
  amount,
  summary,
  options,
  packages,
  initialSections,
  alreadySent,
  awaitingReply,
  sentAt,
  customerFirstName,
  service,
  simple = false,
  serverDraft = null,
}: {
  id: string;
  locale: Locale;
  amount: number | null;
  summary: string | null;
  // Empty = an ordinary one-price quote.
  options: StoredOption[];
  // Empty on every ordinary quote.
  packages: StoredPackage[];
  initialSections?: Partial<Record<QuoteSectionField, string | null>>;
  alreadySent: boolean;
  awaitingReply: boolean;
  sentAt: string | null;
  customerFirstName: string;
  // The viewer's "simple quote form" setting: the breakdown is folded away with extras and A/B prices.
  simple?: boolean;
  // The job's service, to name the line the one price becomes.
  service: string | null;
  // This writer's copy of the quote they were typing, kept by the server (unsent quotes only).
  serverDraft?: QuoteFormDraft | null;
}) {
  const t = dict(locale);
  const router = useRouter();
  // A request that never gets an answer (no signal, the connection cut off) rejects. Left alone, that replaces the
  // page with an error screen and everything typed is gone; caught, it says "not sent", keeps the form, and notes
  // the press so the office can see it once the phone is back online.
  const [state, formAction, pending] = useActionState<SaveState, FormData>(async (prev, fd) => {
    try {
      return await saveQuote(prev, fd);
    } catch {
      const intent = String(fd.get("intent") ?? "");
      if (intent !== "send" && intent !== "resend") return { ok: false, offline: true, error: t.contractorJob.quoteSaveOffline };
      addLocalAttempt(id, Date.now());
      return { ok: false, offline: true, error: fill(t.contractorJob.quoteOffline, { name: customerFirstName }) };
    }
  }, { ok: false });

  const [open, setOpen] = useState(false);
  // "Editar esta cotización" near the top of the page (QuoteEditShortcut) opens this form and brings it into view.
  // The card stays put at the bottom, so its state (and a send's result line) survives the page refreshing.
  const [scrollToForm, setScrollToForm] = useState(false);
  useEffect(() => {
    const openForm = () => {
      setOpen(true);
      setScrollToForm(true);
    };
    window.addEventListener(EDIT_QUOTE_EVENT, openForm);
    return () => window.removeEventListener(EDIT_QUOTE_EVENT, openForm);
  }, []);
  useEffect(() => {
    if (!scrollToForm || !open) return;
    document.getElementById("job-quote")?.scrollIntoView({ behavior: "smooth", block: "start" });
    setScrollToForm(false);
  }, [scrollToForm, open]);
  const formRef = useRef<HTMLFormElement>(null);
  // Which button was pressed, for the pending label and the result line.
  const [lastIntent, setLastIntent] = useState<"send" | "save">("send");
  const [price, setPrice] = useState(amount != null ? String(amount) : "");
  const [what, setWhat] = useState(summary ?? "");
  const [sections, setSections] = useState<Sections>(() => ({
    ...emptySections(),
    ...Object.fromEntries(QUOTE_SECTION_FIELDS.map((f) => [f, initialSections?.[f] ?? ""])),
  }));
  const [rows, setRows] = useState<OptionRow[]>(() => rowsFromOptions(options));
  const [pkgRows, setPkgRows] = useState<PackageRow[]>(() => rowsFromPackages(packages));
  // Resync after a save, or rows without ids would be inserted again on the next save.
  const optionsSig = options
    .map((o) => `${o.id}|${o.title}|${o.description ?? ""}|${o.amount}|${o.required}`)
    .join("~");
  const storedRows = useMemo(() => rowsFromOptions(options), [optionsSig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setRows(rowsFromOptions(options));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [optionsSig]);

  const packagesSig = packages
    .map((p) => `${p.id}|${p.title}|${p.description ?? ""}|${p.amount}|${p.recommended}`)
    .join("~");
  const storedPkgRows = useMemo(() => rowsFromPackages(packages), [packagesSig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setPkgRows(rowsFromPackages(packages));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [packagesSig]);

  const setSection = (field: QuoteSectionField, value: string) =>
    setSections((s) => ({ ...s, [field]: value }));

  // Spanish mode: the writer works in Spanish, and Send becomes "translate and review". Their wording is
  // shown back in English, editable, and only that English is sent; the customer never sees Spanish.
  const spanish = locale === "es";
  const [english, setEnglish] = useState<Record<string, string> | null>(null);
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState<string | null>(null);
  // What's already on a sent quote is the customer's English: reviewing it again sends nothing. Not before
  // that: an unsent quote may hold the crew's own saved draft, in Spanish.
  useEffect(() => {
    if (!spanish || !alreadySent) return;
    markEnglish([
      summary,
      ...QUOTE_SECTION_FIELDS.map((f) => initialSections?.[f]),
      ...options.flatMap((o) => [o.title, o.description]),
      ...packages.flatMap((p) => [p.title, p.description]),
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spanish, alreadySent, optionsSig, packagesSig]);

  // Line items own the price when present, so the total always matches the lines.
  const itemised = rows.length > 0;
  // No single price: the row carries the lead option plus everything else, as in the CRM.
  const choice = offersChoice(pkgRows);
  const derived = itemised || choice;
  const derivedTotal = Math.round(((choice ? leadPackageAmount(pkgRows) : 0) + rowsTotal(rows)) * 100) / 100;
  const priceNum = derived ? derivedTotal : Number(price);
  // A one-price quote keeps that price when its first line or option goes on.
  const flatPrice = derived ? "" : price;
  const changeRows = (next: OptionRow[]) => setRows(keepFlatPrice(rows, next, flatPrice, jobTitleGuess(service)));
  const changePkgRows = (next: PackageRow[]) =>
    setPkgRows(keepFlatPricePackage(pkgRows, next, flatPrice, jobTitleGuess(service)));
  // Every option priced and more than one; the server refuses otherwise.
  const packagesReady =
    filledPackages(pkgRows).length === 0 ||
    (choice && filledPackages(pkgRows).every((r) => packageAmountOf(r) > 0));
  const hasLegacySummary = (summary ?? "").trim().length > 0;
  // Every section filled, or an older quote with free text.
  const sectionsReady = QUOTE_SECTION_FIELDS.every((f) => sections[f].trim()) || hasLegacySummary;

  // A correction must change something the customer read; the button waits for that.
  const changed =
    (derived ? derivedTotal !== Number(amount ?? 0) : price.trim() !== (amount != null ? String(amount) : "")) ||
    !rowsMatch(storedRows, rows) ||
    !packagesMatch(storedPkgRows, pkgRows) ||
    what.trim() !== (summary ?? "").trim() ||
    QUOTE_SECTION_FIELDS.some((f) => sections[f].trim() !== (initialSections?.[f] ?? "").trim());

  // Say what still blocks Send rather than showing an unexplained grey button.
  const sectionsLeft = hasLegacySummary ? 0 : blankSections(sections).length;
  const priceOk = (derived || price.trim() !== "") && Number.isFinite(priceNum) && priceNum > 0;

  const ready =
    (derived || price.trim() !== "") &&
    Number.isFinite(priceNum) &&
    priceNum > 0 &&
    packagesReady &&
    sectionsReady &&
    (!awaitingReply || changed);

  // Refresh so status and log match what just happened.
  useEffect(() => {
    if (state.ok || state.sent) router.refresh();
    // A successful send folds the form; a refusal keeps everything typed.
    if (state.sent && !state.error) {
      setOpen(false);
      setEnglish(null);
    }
  }, [state, router]);

  // ── Never lose a quote being typed ──────────────────────────────────────────────────────────────────────────
  // What's in the form is kept on this phone on every change (works with no signal, survives the tab reloading)
  // and, before the first send, with the office a couple of seconds after typing stops. Opening the job again
  // puts back whichever copy was typed last. A save or send that lands clears both. See lib/crm/quote-form-draft.ts.
  const typed = useMemo<QuoteFormDraft>(
    () => ({
      v: QUOTE_FORM_DRAFT_VERSION,
      editedAt: 0,
      price,
      what,
      sections,
      rows: rows.map((r) => ({ id: r.id, title: r.title, description: r.description, amount: r.amount, required: r.required })),
      pkgRows: pkgRows.map((r) => ({
        id: r.id,
        title: r.title,
        description: r.description,
        amount: r.amount,
        recommended: r.recommended,
      })),
    }),
    [price, what, sections, rows, pkgRows],
  );
  // The quote as saved on the job, in the same shape: a draft that matches it is nothing to keep.
  const savedForm = useMemo<QuoteFormDraft>(
    () => ({
      v: QUOTE_FORM_DRAFT_VERSION,
      editedAt: 0,
      price: amount != null ? String(amount) : "",
      what: summary ?? "",
      sections: Object.fromEntries(QUOTE_SECTION_FIELDS.map((f) => [f, initialSections?.[f] ?? ""])) as Sections,
      rows: storedRows.map((r) => ({ id: r.id, title: r.title, description: r.description, amount: r.amount, required: r.required })),
      pkgRows: storedPkgRows.map((r) => ({
        id: r.id,
        title: r.title,
        description: r.description,
        amount: r.amount,
        recommended: r.recommended,
      })),
    }),
    [amount, summary, initialSections, storedRows, storedPkgRows],
  );
  const unsent = !isBlankDraft(typed) && !sameDraftContent(typed, savedForm);

  // Corrections to a quote the customer holds stay on the phone: a server copy could be mistaken for what they hold.
  const [officeOff, setOfficeOff] = useState(alreadySent);
  useEffect(() => {
    if (alreadySent) setOfficeOff(true);
  }, [alreadySent]);
  const [hydrated, setHydrated] = useState(false);
  const [restoredAt, setRestoredAt] = useState<number | null>(null);
  const [phoneSavedAt, setPhoneSavedAt] = useState<number | null>(null);
  // What the office holds (null: nothing), as a ref for the sync and as state for the "Saved" line.
  const officeCopy = useRef<QuoteFormDraft | null>(null);
  const [officeSaved, setOfficeSaved] = useState<QuoteFormDraft | null>(null);
  const wanted = useRef<QuoteFormDraft | null>(null);
  const syncing = useRef(false);
  const syncAgain = useRef(false);

  const applyDraft = (d: QuoteFormDraft) => {
    setPrice(d.price);
    setWhat(d.what);
    setSections({ ...emptySections(), ...d.sections });
    setRows(d.rows.map((r, i) => ({ ...r, key: `draft-${d.editedAt}-r${i}` })));
    setPkgRows(d.pkgRows.map((r, i) => ({ ...r, key: `draft-${d.editedAt}-p${i}` })));
  };

  // Once, on opening the page: put back the newest copy. After the row resync effects above, so it wins.
  useEffect(() => {
    const local = readLocalDraft(id);
    // Typed before the quote last went out (here, on another phone, or by the office): about a quote that's gone.
    const mine = local.draft && local.base === (sentAt ?? null) ? local.draft : null;
    const office = alreadySent ? null : serverDraft;
    officeCopy.current = office;
    setOfficeSaved(office);
    const best = newerDraft(mine, office);
    if (best && !isBlankDraft(best) && !sameDraftContent(best, savedForm)) {
      applyDraft(best);
      setRestoredAt(best.editedAt);
    } else if (local.draft) {
      writeLocalDraft(id, { draft: null });
    }
    setHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The phone's copy, on every change while the form is open. Not while closed: after a send the form folds
  // away still holding what was typed (Spanish, before translation), which is not a draft of anything.
  useEffect(() => {
    if (!hydrated || !open) return;
    const kept = readLocalDraft(id).draft;
    if (!unsent) {
      if (kept) writeLocalDraft(id, { draft: null });
      setPhoneSavedAt(null);
      return;
    }
    if (kept && sameDraftContent(kept, typed)) return;
    const at = Date.now();
    writeLocalDraft(id, { draft: { ...typed, editedAt: at }, base: sentAt ?? null });
    setPhoneSavedAt(at);
  }, [hydrated, open, typed, unsent, id, sentAt]);

  // The office's copy: brought in line with what's typed (or deleted, when there's nothing to keep). One request
  // at a time, so an older copy can never land after a newer one.
  const syncOffice = useCallback(async () => {
    if (officeOff) return;
    if (syncing.current) {
      syncAgain.current = true;
      return;
    }
    const want = wanted.current;
    const have = officeCopy.current;
    if (want ? have && sameDraftContent(have, want) : !have) return;
    syncing.current = true;
    const payload = want ? { ...want, editedAt: Date.now() } : null;
    const res = await autosaveQuoteDraft(id, payload).catch(() => null);
    syncing.current = false;
    if (res?.sent) {
      // It went out (from here or elsewhere): nothing more to keep on the server.
      setOfficeOff(true);
      officeCopy.current = null;
      setOfficeSaved(null);
      return;
    }
    if (res?.ok) {
      officeCopy.current = payload;
      setOfficeSaved(payload);
    }
    if (syncAgain.current) {
      syncAgain.current = false;
      void syncOffice();
    }
  }, [id, officeOff]);

  useEffect(() => {
    if (!hydrated || officeOff) return;
    wanted.current = unsent ? typed : null;
    const timer = window.setTimeout(() => void syncOffice(), 2000);
    return () => window.clearTimeout(timer);
  }, [hydrated, officeOff, typed, unsent, syncOffice]);

  // Send presses that never reached us, reported once we can.
  const flushAttempts = useCallback(async () => {
    const { attempts } = readLocalDraft(id);
    if (attempts.length === 0) return;
    const res = await reportOfflineSends(id, attempts).catch(() => null);
    if (res?.ok) writeLocalDraft(id, { attempts: readLocalDraft(id).attempts.filter((a) => !attempts.includes(a)) });
  }, [id]);

  // Back in signal, or back to this tab: catch up on anything that couldn't go.
  useEffect(() => {
    if (!hydrated) return;
    const retry = () => {
      if (document.visibilityState !== "visible") return;
      void syncOffice();
      void flushAttempts();
    };
    retry();
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", retry);
    return () => {
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", retry);
    };
  }, [hydrated, syncOffice, flushAttempts]);

  // A save or send that landed: the job holds it now. A refusal or no signal keeps everything.
  useEffect(() => {
    if (state.offline) return;
    if (state.error === undefined && (state.sent || state.ok)) {
      writeLocalDraft(id, { draft: null });
      officeCopy.current = null;
      wanted.current = null;
      setOfficeSaved(null);
      setRestoredAt(null);
      setPhoneSavedAt(null);
    }
    // The server answered, so anything that couldn't reach it earlier can now.
    if (state.ok || state.error) void flushAttempts();
  }, [state, id, flushAttempts]);

  // Back to the quote as saved on the job, dropping what was put back.
  const discardDraft = () => {
    applyDraft(savedForm);
    writeLocalDraft(id, { draft: null });
    setRestoredAt(null);
  };

  const clock = (ms: number) =>
    new Date(ms).toLocaleString(intlLocale(locale), {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: BUSINESS_TZ,
    });
  const savedLine =
    open && unsent
      ? officeSaved && sameDraftContent(officeSaved, typed)
        ? `${t.contractorJob.draftSaved} ${clock(officeSaved.editedAt)}`
        : phoneSavedAt
          ? `${t.contractorJob.draftSavedPhone} ${clock(phoneSavedAt)}`
          : null
      : null;

  // Every field the customer reads, in page order; only the filled ones are translated.
  const sectionLabel: Record<QuoteSectionField, string> = {
    quote_scope: t.quoteForm.labelScope,
    quote_permits: t.quoteForm.labelPermits,
    quote_prep: t.quoteForm.labelPrep,
    quote_pour: t.quoteForm.labelPour,
    quote_cleanup: t.quoteForm.labelCleanup,
    estimated_duration: t.quoteForm.labelDuration,
  };
  const sectionKind: Record<QuoteSectionField, TranslateField> = {
    quote_scope: "Quote section: Scope",
    quote_permits: "Quote section: Permits",
    quote_prep: "Quote section: Demolition and prep",
    quote_pour: "Quote section: Pour and finish",
    quote_cleanup: "Quote section: Clean up",
    estimated_duration: "Quote section: Estimated duration",
  };
  const sources: { field: EnglishField; kind: TranslateField; text: string }[] = [
    ...QUOTE_SECTION_FIELDS.map((f) => ({
      field: { key: `s:${f}`, label: sectionLabel[f] },
      kind: sectionKind[f],
      text: sections[f],
    })),
    ...(hasLegacySummary
      ? [{ field: { key: "what", label: t.english.summary }, kind: "Quote summary" as const, text: what }]
      : []),
    ...rows.flatMap((r, i) => [
      {
        field: { key: `r:${i}:t`, label: fill(t.english.line, { n: i + 1 }), short: true },
        kind: "Line item title" as const,
        text: r.title,
      },
      {
        field: { key: `r:${i}:d`, label: fill(t.english.lineDesc, { n: i + 1 }) },
        kind: "Line item description" as const,
        text: r.description,
      },
    ]),
    ...pkgRows.flatMap((r, i) => [
      {
        field: { key: `p:${i}:t`, label: fill(t.english.option, { n: packageLetter(i) }), short: true },
        kind: "Option title" as const,
        text: r.title,
      },
      {
        field: { key: `p:${i}:d`, label: fill(t.english.optionDesc, { n: packageLetter(i) }) },
        kind: "Option description" as const,
        text: r.description,
      },
    ]),
  ].filter((x) => x.text.trim() !== "");

  async function reviewInEnglish() {
    setTranslating(true);
    setTranslateError(null);
    const res = await toCustomerEnglish(sources.map((x) => ({ field: x.kind, text: x.text })));
    setTranslating(false);
    if (!res.ok) {
      setTranslateError(res.error);
      return;
    }
    setEnglish(Object.fromEntries(sources.map((x, i) => [x.field.key, res.texts[i]])));
  }

  // What Send submits: the reviewed English when there is one, else what was typed.
  const en = english ?? {};
  const outSections = english
    ? (Object.fromEntries(QUOTE_SECTION_FIELDS.map((f) => [f, en[`s:${f}`] ?? sections[f]])) as Sections)
    : sections;
  const outWhat = english ? (en.what ?? what) : what;
  const outRows = english
    ? rows.map((r, i) => ({ ...r, title: en[`r:${i}:t`] ?? r.title, description: en[`r:${i}:d`] ?? r.description }))
    : rows;
  const outPkgRows = english
    ? pkgRows.map((r, i) => ({ ...r, title: en[`p:${i}:t`] ?? r.title, description: en[`p:${i}:d`] ?? r.description }))
    : pkgRows;

  // Save and finish later: the same form, posted as a draft. Not once sent, when a save would change the
  // quote the customer holds without telling them.
  const canSave = !alreadySent;
  function saveDraft() {
    if (!formRef.current) return;
    const fd = new FormData(formRef.current);
    fd.set("intent", "save");
    setLastIntent("save");
    startTransition(() => formAction(fd));
  }
  // Started but not sent: the closed card offers to finish it rather than start over.
  const hasDraft =
    canSave &&
    (amount != null ||
      options.length > 0 ||
      packages.length > 0 ||
      QUOTE_SECTION_FIELDS.some((f) => (initialSections?.[f] ?? "").trim() !== ""));
  const saved =
    lastIntent === "save" && state.ok && !state.sent && !state.error && !pending ? (
      <p className="js-ok">{fill(t.contractorJob.quoteSaved, { name: customerFirstName })}</p>
    ) : null;

  // Rendered in all three states because a send folds the form away. Three outcomes: a 9pm quote's text is
  // held until 8am, which is neither sent nor failed.
  const result =
    state.sent && !pending && !state.error ? (
      <p className={state.smsDelivered ? "js-ok" : state.smsHeldUntil ? "js-hint" : "js-err"}>
        {state.smsDelivered
          ? state.revised
            ? t.contractorJob.quoteFixOk
            : t.contractorJob.quoteOk
          : state.smsHeldUntil
            ? fill(t.contractorJob.quoteQueued, { when: state.smsHeldUntil })
            : t.contractorJob.quoteFailed}
      </p>
    ) : null;

  // Waiting on the customer, so no Send button (repeating the quote frustrates both sides). Editing is a real
  // button: a customer's questions are a common reason to change a sent quote, and a faint link went unfound.
  const breakdown = (
    <OptionBuilder
      rows={rows}
      onChange={changeRows}
      labels={t.quoteOptions}
      mode="breakdown"
      target={alreadySent ? amount : null}
      choiceActive={choice}
    />
  );

  if (awaitingReply && !open) {
    const when = sentAt
      ? new Date(sentAt).toLocaleString(intlLocale(locale), {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: BUSINESS_TZ,
        })
      : null;
    return (
      <section id="job-quote" className="js-card jq-card jq-waiting">
        <h2 className="js-title">{t.contractorJob.quoteWaitingTitle}</h2>
        <p className="js-lead">
          {fill(t.contractorJob.quoteWaitingLead, { name: customerFirstName })}
          {amount != null ? ` - ${dollars(amount)}` : ""}
        </p>
        {when && <p className="js-hint">{fill(t.contractorJob.quoteWaitingSent, { when })}</p>}
        <p className="js-hint">{t.contractorJob.quoteWaitingHint}</p>
        {unsent && <p className="jq-todo">{t.contractorJob.quoteUnsentFix}</p>}
        <button type="button" className="js-confirm jq-fix-open" onClick={() => setOpen(true)}>
          {t.contractorJob.quoteFixOpen}
        </button>
        {result}
      </section>
    );
  }

  if (!open) {
    return (
      <section id="job-quote" className="js-card jq-card">
        <h2 className="js-title">{alreadySent ? t.contractorJob.quoteResend : t.contractorJob.quoteTitle}</h2>
        <p className="js-lead">
          {alreadySent
            ? `${t.contractorJob.quoteSentAlready}${amount != null ? ` ${dollars(amount)}` : ""}`
            : unsent
              ? fill(t.contractorJob.quoteUnsentLead, { name: customerFirstName })
              : hasDraft
                ? t.contractorJob.quoteDraftLead
                : t.contractorJob.quoteLead}
        </p>
        {alreadySent && unsent && <p className="jq-todo">{t.contractorJob.quoteUnsentFix}</p>}
        <button type="button" className="js-confirm" onClick={() => setOpen(true)}>
          {alreadySent
            ? t.contractorJob.quoteResend
            : hasDraft || unsent
              ? t.contractorJob.quoteResume
              : t.contractorJob.quoteOpen}
        </button>
        {result}
      </section>
    );
  }

  return (
    <section id="job-quote" className="js-card jq-card">
      <h2 className="js-title">{awaitingReply ? t.contractorJob.quoteFixTitle : t.contractorJob.quoteTitle}</h2>
      <p className="js-lead">
        {awaitingReply ? fill(t.contractorJob.quoteFixLead, { name: customerFirstName }) : t.contractorJob.quoteLead}
      </p>

      {restoredAt != null && unsent && (
        <div className="jq-restored">
          <p className="js-hint">
            {alreadySent
              ? t.contractorJob.quoteUnsentFix
              : fill(t.contractorJob.quoteRestored, { when: clock(restoredAt), name: customerFirstName })}
          </p>
          <button type="button" className="jq-cancel" onClick={discardDraft} disabled={pending}>
            {t.contractorJob.quoteRestoredDiscard}
          </button>
        </div>
      )}

      <form ref={formRef} action={formAction} onSubmit={() => setLastIntent("send")} className="jq-form">
        <input type="hidden" name="id" value={id} />
        {/*
          Intent rides on a hidden field, not the submit button, so it can't fall through to "save" and report
          success without texting.
        */}
        <input type="hidden" name="intent" value="send" />
        {/* JSON: a variable number of rows can't ride on named form fields. */}
        <input type="hidden" name="options_json" value={rowsToJson(outRows)} />
        <input type="hidden" name="packages_json" value={packagesToJson(outPkgRows)} />

        {english ? (
          <>
            {/* The fields' English replaces the editors, so what's reviewed is what's posted. */}
            <input type="hidden" name="quote_amount" value={derived ? String(derivedTotal) : price} />
            {QUOTE_SECTION_FIELDS.map((f) => (
              <input key={f} type="hidden" name={f} value={outSections[f]} />
            ))}
            {hasLegacySummary && <input type="hidden" name="quote_summary" value={outWhat} />}
            <EnglishReview
              fields={sources.map((x) => x.field)}
              values={english}
              onChange={(key, value) => setEnglish((e) => ({ ...(e ?? {}), [key]: value }))}
              customerFirstName={customerFirstName}
              locale={locale}
            />
          </>
        ) : (
          <>
            {/*
              Shared with the owner's editor and the customer page (components/quote-form-parts), so the crew fill in
              the page the customer gets.
            */}
            <PriceCard
              value={derived ? String(derivedTotal) : price}
              onChange={setPrice}
              derived={derived}
              derivedLabel={choice ? t.quoteForm.headlineDerived : undefined}
              locale={locale}
            />
            <SectionsEditor sections={sections} onChange={setSection} locale={locale} />

            {/*
              Regular form: the breakdown is open ("what am I paying for" wins jobs), extras and A/B prices folded.
              Simple form (a per-contractor setting): one price and the sections; the breakdown joins the fold. The fold
              opens itself when the quote already uses anything in it. Adding a line makes the price card their sum; on
              a quote already sent, the gap to that price shows while typing.
            */}
            {!simple && breakdown}
            <MoreWaysToPrice
              labels={t.quoteOptions}
              simple={simple}
              startOpen={(simple && rows.length > 0) || rows.some((r) => !r.required) || filledPackages(pkgRows).length > 0}
            >
              {simple && breakdown}
              <OptionBuilder rows={rows} onChange={changeRows} labels={t.quoteOptions} mode="extras" />
              {/* Extras meant to be pick-one add up to every price at once; offered here, where the mistake is made. */}
              <PickOneSuggestion
                rows={rows}
                hasChoice={filledPackages(pkgRows).length > 0}
                locale={locale}
                onConvert={() => {
                  setPkgRows(packagesFromOptionRows(rows));
                  setRows([]);
                }}
              />
              <PackageBuilder rows={pkgRows} onChange={changePkgRows} labels={t.quotePackages} />
            </MoreWaysToPrice>

            {/* Only for quotes written before the sections existed. */}
            {hasLegacySummary && (
              <label className="jq-field">
                <span>{t.contractorJob.quoteSummary}</span>
                <SpellTextarea name="quote_summary" rows={3} value={what} onChange={(e) => setWhat(e.target.value)} />
              </label>
            )}
          </>
        )}

        <CustomerPreview
          key={english ? "en" : "edit"}
          firstName={customerFirstName}
          price={priceOk ? priceNum : null}
          derived={derived}
          sections={outSections}
          {...previewOf(outRows)}
          choice={choice}
          locale={locale}
          startOpen={Boolean(english)}
        />

        <p className="js-hint">
          {awaitingReply
            ? fill(t.contractorJob.quoteFixWho, { name: customerFirstName })
            : t.contractorJob.quoteWho.replace("{name}", customerFirstName)}
        </p>

        {/* A correction that changes nothing is the duplicate text the rule exists to stop. */}
        {awaitingReply && !changed && <p className="js-hint">{t.contractorJob.quoteFixUnchanged}</p>}
        {!priceOk ? (
          <p className="jq-todo">{t.contractorJob.quoteNeedPrice}</p>
        ) : (
          sectionsLeft > 0 && (
            <p className="jq-todo">{fill(t.contractorJob.quoteNeedSections, { n: String(sectionsLeft) })}</p>
          )
        )}

        {spanish && !english ? (
          <button type="button" className="js-confirm jq-send" disabled={!ready || translating} onClick={reviewInEnglish}>
            {translating ? t.english.translating : t.english.translate}
          </button>
        ) : (
          <button type="submit" className="js-confirm jq-send" disabled={!ready || pending}>
            {pending && lastIntent === "send"
              ? t.contractorJob.quoteSending
              : awaitingReply
                ? t.contractorJob.quoteFixSend
                : t.contractorJob.quoteSend}
          </button>
        )}
        {/* No readiness check: half-written is the point. Typed as-is, Spanish included; it's translated at Send. */}
        {canSave && !english && (
          <button type="button" className="jq-save" onClick={saveDraft} disabled={pending || translating}>
            {pending && lastIntent === "save" ? t.contractorJob.quoteSaving : t.contractorJob.quoteSave}
          </button>
        )}
        {saved}
        {savedLine && <p className="js-hint jq-autosaved">{savedLine}</p>}
        {english ? (
          <button type="button" className="jq-cancel" onClick={() => setEnglish(null)} disabled={pending}>
            {t.english.back}
          </button>
        ) : (
          <button type="button" className="jq-cancel" onClick={() => setOpen(false)} disabled={pending || translating}>
            {t.common.cancel}
          </button>
        )}
      </form>

      {translateError && <p className="js-err">{tr(locale, translateError)}</p>}

      {/* A refused duplicate isn't an error, so it reads as a note. */}
      {/* No signal: already in the reader's language, and not a refusal, so it says to press Send again. */}
      {state.error && !pending && (
        <p className={state.alreadySent ? "js-hint" : "js-err"}>{state.offline ? state.error : tr(locale, state.error)}</p>
      )}
      {result}
    </section>
  );
}
