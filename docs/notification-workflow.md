# Notification workflow

Who gets told what, and when. Every message in the system is listed here.

**Design rules**

1. The customer hears from us only when something *they* care about changes.
   Internal work — assigning a contractor, editing a price, adding notes,
   dragging a card — never reaches them.
2. Nobody is texted about an action they performed themselves.
3. One message per real state change. No "just checking in" texts.
4. Texting is best-effort: an SMS outage never blocks a save, a booking, or a
   customer's approval.
5. **Every message is written as lines, not sentences.** Dates, times, phone
   numbers and addresses each get their own line, and the thing the reader has
   to act on is never buried mid-paragraph. See "Message formatting" below.

The one exception to rule 3 is the crew, who are reminded three times before a
job (see ⑥). Customers are not reminded more than once.

---

## The flow

```
┌─────────────────────────────────────────────────────────────────────┐
│ ① LEAD ARRIVES                                        status: New   │
│    Customer submits the quote form                                  │
├─────────────────────────────────────────────────────────────────────┤
│ CUSTOMER  "Thanks for reaching out — we got your request and we're  │
│            looking over the details. We'll follow up soon."         │
│            + "if we need to see it in person you asked for <slot>,  │
│              nothing is booked yet, we'll text to confirm"          │
│            (in-person requests instead confirm the visit day/time)  │
│ OWNER     Labelled block: name, job type, phone, address,           │
│            details, job link (see "Owner: new lead format" below)   │
│ CREW      Full brief — customer, phone, service, address, timing    │
│            (only if auto-assigned to your primary contractor)       │
└─────────────────────────────────────────────────────────────────────┘
                                 │
                 ── silence until you send a price, unless ──
                                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│ ①b ONLINE REQUEST NEEDS A LOOK                     status: unchanged│
│    Crew taps "Confirm this visit" on their job page. Optional —     │
│    most online jobs are priced from the photos and skip this.       │
├─────────────────────────────────────────────────────────────────────┤
│ CUSTOMER  "Your free in-person quote is confirmed: <day> at <time>" │
│ OWNER     "QUOTE VISIT CONFIRMED" + who confirmed it + the brief    │
│ CREW      "QUOTE VISIT CONFIRMED" + when + brief + call-us-if-stuck │
│ The request becomes in-person, so it joins the calendar, gets a     │
│ Google invite, and starts consuming that day's visit capacity.      │
└─────────────────────────────────────────────────────────────────────┘
                                 │
                                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│ ② YOU SEND THE QUOTE                               status: Quoted   │
│    "Send Quote" on the job page (needs a price + description)       │
├─────────────────────────────────────────────────────────────────────┤
│ CUSTOMER  "Your quote is ready: <link>"                             │
│ OWNER     "QUOTE SENT" — who sent it, customer, amount, now         │
│            waiting on them. Skipped if you sent it yourself.        │
│ CREW      "Your quote for <customer> has been sent" + wait for      │
│            them to answer. Only whoever pressed send.               │
│                                                                     │
│ If the customer's text FAILED, both messages say so instead —       │
│ "QUOTE TEXT FAILED … give them a call". A confident "sent" over a   │
│ text that bounced stops everyone chasing a customer who never       │
│ heard from us.                                                      │
│                                                                     │
│ It only sends once. A second Send is refused while the quote is     │
│ out and unanswered — unless they've replied, the last text failed,  │
│ or an owner deliberately resends.                                   │
│                                                                     │
│ ONE follow-up, in working hours: 12h after they opened it, or 48h   │
│ after it was sent if they never did. A new price restarts the wait  │
│ but never sends a second one.                                       │
│                                                                     │
│ If they TEXT BACK with an answer: no follow-up, and if it needs a   │
│ reply you and the contractor get "🔔 REPLY". See "When a customer   │
│ texts back" below.                                                  │
└─────────────────────────────────────────────────────────────────────┘
                                 │
                    ── waiting on the customer ──
                                 ▼
                 ┌───────────────┴───────────────┐
                 ▼                               ▼
┌──────────────────────────────────┐  ┌──────────────────────────────┐
│ ③ APPROVES              approved │  │ ③b DECLINES        status:   │
│   Picks up to 3 days that suit   │  │    (offered a $150 credit    │
│   them. NOTHING IS BOOKED YET.   │  │     first)             Lost  │
├──────────────────────────────────┤  ├──────────────────────────────┤
│ CUSTOMER "Thanks for approving.  │  │ CUSTOMER  nothing — they saw │
│    We're checking the crew's     │  │            the confirmation  │
│    schedule and will text to     │  │ OWNER     declined           │
│    confirm your date."           │  │ CREW      declined           │
│ OWNER   "APPROVED: $4,200.       │  └──────────────────────────────┘
│    Prefers Mon 17, Wed 19.       │
│    Needs a confirmed date."      │
│ CREW    Full brief + their       │
│    preferred days + job link     │
└──────────────────────────────────┘
                 │
   ── or they never touch the link and say yes on the phone ──
                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│ ③c APPROVED ON A CALL                            status: approved   │
│    "Approved over the phone?" on either job page. Staff record a    │
│    yes that happened out loud, tick off which optional lines they   │
│    took, and — usually — set the day agreed on the same call.       │
│                                                                     │
│    The customer's own picker will not offer a day inside a week     │
│    (that floor stops a customer committing an unchecked crew). This │
│    form has no floor: any day from today, because the person        │
│    filling it in IS the crew, and they have just checked.           │
├─────────────────────────────────────────────────────────────────────┤
│ CUSTOMER  With a day agreed → the ④ confirmation below, which says  │
│            the day and time. Without one → "thanks for approving    │
│            over the phone", what they're down for, and that we'll   │
│            text to confirm the date. Can be turned off on the form  │
│            when they're still on the phone.                         │
│ OWNER     "APPROVED BY PHONE" + amount + what they took + the day   │
│            + "Recorded by <name>, not by the customer's own link."  │
│ CREW      Same, unless they were the one who recorded it.           │
│ CALENDAR  Booked in the same submit when a day was agreed.          │
│                                                                     │
│ The activity log never calls this a customer click: it reads        │
│ "Approval recorded over the phone by <name>" for the office and     │
│ "Approval recorded from a phone call" for the crew.                 │
└─────────────────────────────────────────────────────────────────────┘
                 │
                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│ ④ CREW CONFIRMS THE DAY + START TIME            status: Scheduled   │
│    Pick a start time, then one tap on the customer's days — from    │
│    the CRM job page OR the contractor's own /job/<token> page (in   │
│    their language). THIS IS WHAT BOOKS THE JOB.                     │
├─────────────────────────────────────────────────────────────────────┤
│ CUSTOMER  "Your project date and time are confirmed by our team:    │
│            Monday, August 17 at 9:00 AM. We look forward to it!     │
│            We'll text a reminder before we arrive."                 │
│ OWNER     JOB BOOKED + full brief                                   │
│ CREW      JOB BOOKED + full brief                                   │
│ CALENDAR  Event created, assigned contractor invited                │
└─────────────────────────────────────────────────────────────────────┘
                                 │
                                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│ ⑤ DATE MOVES (any time after ④)                                     │
│    Same card, "Change date"                                         │
├─────────────────────────────────────────────────────────────────────┤
│ CUSTOMER  "your project with Raleigh Concrete Group has been moved  │
│            from: / Friday, August 29th at 1:30 PM / to: /           │
│            Saturday, August 30th at 2:30 PM" (each on its own line) │
│            (time-only changes on the same day notify too)           │
│ OWNER     DATE CHANGED + From/To blocks + brief                     │
│ CREW      DATE CHANGED + brief                                      │
│ CALENDAR  Updated                                                   │
│ ALSO      The 2-day reminder resets, the crew countdown resets, and │
│           any confirmation the customer gave is cleared.            │
└─────────────────────────────────────────────────────────────────────┘
                                 │
                                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│ ⑤b THE JOB CHANGES (any time after ③, before it's closed out)       │
│    "Customer wants a change?" on either job page. They rang about    │
│    something different - usually days before the pour, with a        │
│    deposit already in. The crew write what's changing and the new    │
│    total; the price does NOT move until the customer approves.       │
├─────────────────────────────────────────────────────────────────────┤
│    Sending is TWO steps. The second shows the change as the customer  │
│    will read it, every payment recorded on the job, and a tick -      │
│    "I've checked the payments above are right" - that the server      │
│    requires. A deposit entered as the whole job makes the balance     │
│    the customer approves wrong while the total looks fine, and this   │
│    is the last moment to catch it.                                   │
├─────────────────────────────────────────────────────────────────────┤
│ CUSTOMER  What's changing, in the crew's words, that their date      │
│            hasn't moved, and their quote link to answer on. NO       │
│            figures - the rule above holds hardest here, so the       │
│            totals live on the page beside the words.                 │
│ OWNER     nothing yet - they're the one who sent it, or the crew are │
│ CREW      nothing yet - same                                        │
│ CALENDAR  untouched. A change order never moves the day.            │
│                                                                      │
│ Then the customer answers, on the same link they approved the job on:│
│                                                                      │
│ APPROVED   quote_amount becomes the new total, and that's the whole  │
│            money change. The balance is total-minus-collected, so    │
│            the deposit keeps counting on its own.                    │
│   OWNER    "CHANGE APPROVED" + new total, was, difference,           │
│             already collected, still to collect                      │
│   CREW     same                                                      │
│                                                                      │
│ TURNED DOWN  price stays exactly as approved                         │
│   OWNER/CREW  "CHANGE TURNED DOWN" + the price it stays at           │
│                                                                      │
│ WITHDRAWN by the crew before they answer → no customer text at all.  │
│   They were asked a question and it's been taken away; a second text │
│   about a change that isn't happening is noise, and whoever pulled   │
│   it is the person who just spoke to them.                           │
└─────────────────────────────────────────────────────────────────────┘
                                 │
                                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│ ⑥ THE RUN-UP (daily cron, ~10am ET)                                 │
├─────────────────────────────────────────────────────────────────────┤
│ CREW  3 days out │ full brief + "call Noah ASAP if you can't make   │
│       1 day out  │ it, or if anything about the schedule changes"   │
│       morning of │ Each stage is recorded so a re-run can't double  │
│                  │ text. Moving the date starts the run again.      │
│ ─────────────────┴───────────────────────────────────────────────── │
│ CUSTOMER  2 days out: "Please confirm your job on <day>: <link>"    │
│    ├─ confirms      → confirmed_at set. Nobody is texted.           │
│    └─ can't make it → OWNER + CREW: "couldn't confirm, reach out"   │
└─────────────────────────────────────────────────────────────────────┘
                                 │
                                 ▼
┌─────────────────────────────────────────────────────────────────────┐
│ ⑦ WORK DONE → ⑧ PAID                                                │
├─────────────────────────────────────────────────────────────────────┤
│ Mark completed   CUSTOMER "Thanks for your business" + review link  │
│                  OWNER    "Job completed by <crew>"                 │
│ Request payment  CUSTOMER payment instructions                      │
│ Mark paid        OWNER    "Paid: <name> ($4,200)"                   │
└─────────────────────────────────────────────────────────────────────┘
```

---

## Why approval and scheduling are split

Previously, approving the quote also booked the day: the customer picked a date
on the quote page and it went straight onto the calendar. That committed the
crew to days nobody had checked, and the only way to fix a clash was a phone
call — which is where scheduling used to stall.

Now the customer **proposes** (up to 3 days, earliest 7 days out, each checked
against the one-job-per-day rule as they pick) and the crew **disposes**. The
contractor sees those days on their own job page — in their language — and
confirms one with a single tap; owners can do the same from the CRM.

Net effect: one text each way instead of a phone-tag loop, and the crew is never
committed to a day they haven't agreed to.

### Every text is logged against the job

Sends are best-effort on purpose — a texting outage must never fail a customer's
quote submission — but "best-effort" used to mean "silent". A lead could land
with nobody notified, and the only trace was a line in the Vercel logs.

Every attempt now writes a row to `quote_messages` (`supabase/archive/message-log.sql`),
including the ones that never reach the provider: an unparseable number, an
empty message, or an owner alert with no owner phone configured. Those are the
failures worth catching, because from the outside they look exactly like
success. The log appears on the job page above the activity log — the activity
log says what happened, the message log says whether anyone was told.

`Accepted` means your SMS provider took the message. Carrier delivery is a
separate step nobody tells us about, so that badge is the line between "our
problem" and "not our problem", which is the question actually being asked. A
failed row carries the provider's own error text rather than a generic
"couldn't send".

Sends carry their context through `SmsLog { quoteId, kind, role }`, so adding a
notification means passing that object to `sendSms` and adding a label to
`MESSAGE_LABELS` in `src/lib/crm/messages.ts`. A kind with no label falls back
to its raw key rather than rendering blank.

### What drains the held-text queue

A text held by quiet hours (a customer, 7pm-8am), by a no-text day (a customer,
Christmas Eve, Christmas and New Year's Day) or by spacing (anyone, a few
minutes) is a row in `quote_messages` with a `send_after` on it. Nothing in a
serverless app sits around waiting for 8am, so the row leaves on the next thing
that happens to drain the queue:

| Drain | When |
|-------|------|
| `/api/cron/reminders` | 13:00 UTC - 8am EST, **9am EDT** |
| `/api/cron/visit-reminders` | 22:00 UTC - 5pm EST, **6pm EDT** |
| Any outbound text, on its way past | Whenever one is sent |
| Opening the CRM | Whenever staff use the app |
| `/api/cron/drain` | Only if wired up in `vercel.json` - see that file |

Two consequences worth knowing. First, **8am is a floor, not a promise**: in
summer the earliest scheduled drain is 9am, so a text raised at 6:30am says "goes
out at 8:00 AM" and actually leaves when something drains next. Second, the crons
are not a safety net on their own - a wrong or missing `CRON_SECRET` answers them
with a 401, which looks exactly like nothing happening. That is why the CRM
itself drains, and why the queue is now reported rather than assumed.

**When a held text does not arrive**, in order:

1. **CRM → Settings → Time & quiet hours → Held texts.** `Empty` means the queue
   is doing its job and the problem is elsewhere. `N overdue` means the drain is
   not running or the sending is failing. `Can't read the queue` means the
   database is rejecting the query, which is almost always a migration.
2. **The job page's message log** has the provider's own error on the row.
3. **`supabase/queries/audit.sql`** lists any migration that has not been run. A missing
   column on `quote_messages` stops the queue outright. Its X1 section lists
   texts that are due and still sitting there.

A stalled queue does not lose texts, it **accumulates** them - so before fixing
the cause, run `supabase/queries/queue-backlog.sql` and see what is about to go out.
This morning's quote should fly; last Tuesday's should not, and the ordinary
Cancel button will not touch it because that only offers itself on a text whose
hour has not come yet. Part 2 of that file retires the stale ones.

What happens to a failed send depends on what we actually know about it:

| What happened | What the queue does |
|---------------|---------------------|
| The provider **refused** it (an HTTP status came back) | Retried, up to three attempts |
| We **never made the request** (a missing API key, an unset from-number) | Always retried, and it costs no attempt - the text waits until the setting is fixed, then sends |
| The call **threw** (timeout, dropped connection) | Left alone. We cannot tell whether it arrived, and a text nobody got beats one sent twice |

The middle row is the one that matters most. A misconfigured deploy must never
eat the queue: nothing was sent, we know nothing was sent, and the fix is an
environment variable rather than anything about that message. Those rows sit
visibly in Settings until somebody fixes it. The decision lives in
`planRetry` (`src/lib/crm/send-retry.ts`), which is pure and has tests.

### Send now

Any queued text can be sent immediately, by the owner from the job page's
**Texts sent** log or by the assigned contractor from **Waiting to send** on
their own `/job/<token>` page. It overrides quiet hours, deliberately. It does not
override Christmas Eve, Christmas or New Year's Day, when no customer is texted.

The rule is a courtesy and the person whose money is on the other end of it has
to be able to step over it: a contractor correcting a price at 6:30am is racing
the customer's decision, not their bedtime, and ninety minutes of a wrong figure
sitting in a thread is how a job gets accepted at the old number. Inside quiet
hours the button says what it is about to do rather than hiding it, and the job's
activity log records that somebody chose not to wait.

It is offered on **any** held text, including one already past its hour - unlike
Cancel, which hides itself at that point. The asymmetry is about what losing a
race to the drain costs: a late cancel marks a text cancelled that is already on
somebody's phone, so the log ends up lying, while a late send just finds the row
already claimed and says so. Both go through the same claim the drain uses, so
the customer gets exactly one text either way.

### Lead times, and who they apply to

| Date | Earliest | Who it binds |
|------|----------|--------------|
| Quote **visit** (either type) | 4 days out (`VISIT_LEAD_DAYS`) | The customer, on the request form |
| Preferred **install** days | 7 days out (`LEAD_TIME_DAYS`) | The customer, on the approval page |
| Confirming the **work day** | today | Nobody — you and the crew can book any day |
| Confirming a **quote visit** | today | Nobody — the crew can confirm any open day |

Both customer-facing limits are enforced on the server as well as in the date
picker, because `min` on an input is a convenience, not a rule. The crew's
picker deliberately has no floor: the lead time exists to stop a customer
booking something you can't staff, not to stop you agreeing to a rush job.

### One contractor, one place at a time

The per-day caps (`MAX_JOBS_PER_DAY`, `MAX_VISITS_PER_DAY`) are about the
business. They say nothing about whether the *person* is free, and five visits
a day is plenty of room to book the same crew twice in one slot.

Every path that commits a date now checks the assigned contractor first:

| Booking | Blocked by |
|---------|-----------|
| A work day | **Anything** else that contractor has that date — another job, or a quote visit |
| A quote visit | A job that day (they're on site all day), or another visit **at the same time** |

A work day blocks the whole date because a pour is a full day on site; a visit
is about an hour, so visits only clash with each other at the same slot. An
online request's `visit_date` never blocks anything — it's a slot the customer
offered, not an appointment anyone agreed to.

Enforced in `confirmSchedule`, `rescheduleVisit`, `confirmVisit` and the public
form, so it holds whether the date comes from a customer, the crew's job page,
the CRM, or a drag on the calendar. The public quote form also greys out slots
the crew already has, but that is a courtesy, not the guard: two people can be
on the form at once, so the server re-checks on submit.

Staff-facing screens name the customer already in that slot (`conflictMessage`),
because that is what makes the clash resolvable. The public endpoint deliberately
does not — "already with Jane Smith at 10am" would hand a stranger a customer's
name and schedule.

With no primary contractor set, there is nobody to double-book and only the
per-day caps apply.

### The date on an online request means something different

Both quote types ask for a day and a time, and `quote_type` is the only thing
that says which of two meanings `visit_date` carries:

| `quote_type` | What `visit_date` is | Who is expected to be there |
|--------------|----------------------|-----------------------------|
| `inperson` | A booked visit, confirmed the moment it's submitted | The crew |
| `online` | A slot the customer offered in case photos aren't enough | Nobody, yet |

Reading the column without checking the type is what once texted the owner and
the crew an appointment for a customer who had only been told "we'll be in
touch". Nothing reads it raw now: `visitDateOf()` returns a booked appointment
and `requestedVisitOf()` returns an unconfirmed offer, both in
`src/lib/crm/constants.ts`, and the calendar, Google invites, crew reminders and
the job-page headline are all built on the first of those.

An online request that turns out to be too big to price from photos gets
confirmed by the crew on their job page (**Need to see it in person?**). That
runs `confirmVisit`, which flips `quote_type` to `inperson` — one column change
that switches on every downstream surface at once — and texts the customer, the
assigned contractor and the owner the same day, time and address. An online
request's slot never consumes in-person visit capacity until it's confirmed
(`countVisitsOn` excludes online rows).

---

## Message formatting

Every message is built from lines. On a phone, a 300-character paragraph is a
grey block nobody reads to the end of, and the part that matters — a date, a
phone number, an address — is exactly the part that gets lost in it.

Two shapes are used:

**Labelled blocks**, where the data *is* the message (owner alerts, the crew's
reminders, the date-moved text):

```
Hi James,
your project with Raleigh Concrete Group has been moved from:

Friday, August 29th at 1:30 PM
to:
Saturday, August 30th at 2:30 PM

Sorry for the change, call or text us if that day doesn't work.
```

**One field per line**, for the customer brief embedded inside a longer crew
message. Full blocks there would push a reminder past four SMS segments without
making it any easier to read:

```
Customer: Jane Doe
Phone: (919) 555-1234
Service: Driveway replacement
Address: 123 Main St, Raleigh, NC
Scheduled: Monday, August 17th at 9:00 AM
```

Dates are always spelled out with the weekday and an ordinal ("Friday, August
29th"), and always carry the time when there is one. Every customer-facing
mention of an appointment goes through a single `dayAndTime()` helper, so the
time cannot silently drop out of one message but not another.

---

## Customer message count

At most **six** texts across an entire job:

| # | When | Message |
|---|------|---------|
| 1 | Request received | Acknowledgement |
| 2 | Quote sent | Their quote link |
| 3 | They approve | "We'll confirm your date shortly" |
| 4 | Crew confirms | "Booked for <day>" |
| 5 | 2 days before | Confirm link |
| 6 | Work done | Thanks + review link |

Plus one follow-up on a quote they haven't answered: 12 hours after they opened
it, or 48 hours after it was sent if they never did (never a second, however often
the price changes), payment instructions if you request payment, and one "date
moved" message per reschedule.

---

## Owner: new lead format

A new lead is usually read on a phone mid-task, so it's laid out in labelled
blocks rather than one run-on line:

```
New Quote Request for:
Jane Doe

Job Type:
Driveway replacement

Customer Phone:
(919) 555-1234

Address:
123 Main St, Raleigh NC

Details:
Cracked driveway, about 600 sq ft, would like it
replaced before the fall.

https://raleighconcrete.net/job/abc123
```

Address and Details are only included when the customer gave them. Details is
free text, so it's capped at 400 characters — an essay shouldn't turn one alert
into a ten-part text.

---

## When a customer texts back

For a job that is **Quoted** and unanswered, or **booked** (Approved or Scheduled).
Any other text to your Quo numbers changes nothing here. Claude reads the text and
decides which of these it is:

| They said | Example | OWNER and CREW | 12h/48h follow-up |
|---|---|---|---|
| Something that needs an answer | "Can you break down the price?" | the alert below, at any hour, at most one per customer every 2 hours | stops |
| No to the quote | "I'm good. No thank you" | nothing | stops |
| Nothing much | "Ok thanks" | nothing | still goes |

```
🔔 REPLY: Josh Joyner
"Can you break down the price?"
https://raleighconcrete.net/job/abc123
```

The quoted text is cut at 100 characters. A text with no words says `(photo)`. If
Claude can't tell, or can't be reached, you get the alert. The log never keeps what
the customer said.

**Nobody answered.** 48 hours after a text that needed an answer, if nobody has
called or texted them from Quo, the OWNER gets one reminder at the next daily run:

```
⏰ NO REPLY YET: Josh Joyner
"Can you break down the price?"
https://raleighconcrete.net/job/abc123
```

Called them from your own phone? Quo can't see that: tap **Handled** on the job page.

Quo reports each text by webhook. In case one is missed, the site also asks Quo, just
before sending a follow-up, whether that customer has texted since the quote was sent.
If Quo doesn't answer, the follow-up waits for the next run.

**Pausing follow-ups.** Settings → **Quote follow-ups** stops the follow-up text until
you turn it back on. Reply alerts and the 48-hour reminder keep going. When you turn it
back on, unanswered quotes sent or opened in the last two weeks get their one follow-up at the
next run.

---

## Correcting a payment the crew recorded wrong

Owner only, from the job's money card. A contractor took a 50% deposit and
recorded the whole job; the figure is wrong, but no money moved wrongly, so this
is **not** a refund — a refund would put an imaginary outgoing on a ledger that
gets reconciled against a bank statement.

| | What happens |
|---|---|
| CUSTOMER | nothing. They were never told the payment was recorded, so there is nothing to correct with them. |
| CREW | "PAYMENT CORRECTED" + what it was, what it is now, what's still to collect, what they now owe the office, and who corrected it. Not sent to whoever did it. |
| OWNER | the same text, minus whoever clicked. |
| LOG | both figures on the row, so the first one is still on the record. |

A **voided** payment is the other shape: the row should never have existed at
all. It needs a reason, keeps its place in the ledger marked voided, and counts
toward nothing — every total in the business sums `paid` and `refunded` only.

Correcting or voiding re-syncs whether the job counts as paid, **in both
directions**. The wrong figure had stamped the job paid; leaving that stamp on
would keep it out of "customers still owe" on the Money page for good.

---

## Owner alerts

**You are texted for:** new lead · customer approved · **approval recorded from a
phone call** · customer declined · **customer texted back about a quote** · date confirmed · date moved · **change
approved or turned down** · **a recorded payment corrected or voided** ·
customer couldn't confirm · job completed · paid.

The phone-call one is its own alert rather than a copy of "customer approved",
and it names whoever wrote it down. An approval nobody watched the customer give
is the one the office may want to ask about, so it must never arrive looking
like a click.

**You are not texted for:** assigning a contractor · sending a quote · editing a
price, summary or notes · dragging a card between early pipeline columns ·
rotating links · requesting payment.

Owner alerts go to every active owner's saved number **plus** `OWNER_PHONE`,
minus whoever performed the action.

---

## Contractor messages

| Trigger | What they get |
|---------|---------------|
| Invited to the crew | One-time `/join/<token>` link to set up their own login. Single-use, expires in 7 days |
| Account created manually | Sign-in URL, username, temporary password |
| Password reset by owner | Same format, new temporary password |
| Assigned a job | Full brief: customer, phone, service, address, timing, job link, "sign in to open" |
| Customer approves | Same brief + the customer's preferred days + "confirm the day that works" |
| Approval recorded on a call | APPROVED BY PHONE + amount + what they took + the day agreed, and who recorded it. Not sent to the person who recorded it |
| Customer answers a change order | CHANGE APPROVED or CHANGE TURNED DOWN + the new total, what was already collected and what's left |
| The office corrects a payment they recorded | PAYMENT CORRECTED + the old and new figure, what's left to collect, what they now owe the office, and who corrected it |
| Date confirmed / moved | JOB BOOKED or DATE CHANGED + brief |
| **3 days / 1 day / morning of** | **JOB REMINDER + brief + "call Noah right away if you can't make it"** |
| Customer declines | Declined |
| Customer can't confirm | Reach out |

Every crew text carries the customer's phone and address inline, so they can act
on it without opening anything. The job link needs a CRM sign-in, and the text
says so up front.

The escalation number in the reminders comes from `OWNER_CALL_NUMBER`, falling
back to the main business line.

---

## One job page for the crew

A contractor has exactly one screen per job: **`/job/<token>`**, the same URL
their texts link to. It carries everything they can do — quote it, record an
approval the customer gave on the phone, confirm the day and time, send a change
for the customer to re-approve, mark it done — in their own language, built for a
phone.

A contractor who lands on `/crm/quotes/<id>` is redirected there, and pipeline
cards link there for them. `/crm/quotes/<id>` is the owner's view. Previously
the same job looked like two different screens depending on how you reached it,
which is what made the job link and the pipeline feel like separate systems.

---

## Where this lives in the code

| Piece | File |
|-------|------|
| All message copy | `src/lib/crm/notify.ts` |
| Customer approves + picks days | `src/app/q/[token]/quote-actions.tsx` → `src/app/api/quote-response/route.ts` |
| Approval recorded, dates validated | `recordCustomerResponse` in `src/lib/crm/queries.ts` |
| Crew confirms / moves the day | `setJobDate` in `src/app/crm/quotes/[id]/schedule-actions.ts` → `confirmSchedule` in `queries.ts` |
| Scheduling UI (owner) | `src/app/crm/quotes/[id]/schedule-card.tsx` |
| Scheduling UI (crew) | `src/app/job/[token]/job-schedule.tsx` |
| Crew quotes a job | `src/app/job/[token]/job-quote.tsx` → the same `saveQuote` action |
| Customer + crew reminders | `src/app/api/cron/reminders/route.ts` |
| Customer texts back | `src/app/api/quo/webhook/route.ts` → `src/lib/crm/quo-replies.ts`, rules (+ tests) in `src/lib/crm/quo-core.ts` |
| The held-text queue | `flushHeldMessages` in `src/lib/crm/notify.ts` |
| Queue health readout | `queueHealth` in `src/lib/crm/queries.ts` |
| Retry decision (+ tests) | `planRetry` in `src/lib/crm/send-retry.ts` |
| Send a queued text now | `sendHeldMessageNow` in `notify.ts`, `sendHeldTextNow` in `crm/quotes/[id]/send-actions.ts` |
| Address rule (form + API) | `src/lib/address.ts` |
| Owner recipient list | `ownerRecipients` in `notify.ts` |
| Test a real send | CRM → Settings → Text notifications |

Pipeline stages, lead times and the reminder schedule are constants in
`src/lib/crm/constants.ts` (`STATUSES`, `LEAD_TIME_DAYS`, `VISIT_LEAD_DAYS`,
`MAX_PREFERRED_DATES`, `CREW_REMINDER_DAYS`, `VISIT_TIME_SLOTS`).

Crew reminder tracking uses the columns from `supabase/archive/crew-reminders.sql` (live).
