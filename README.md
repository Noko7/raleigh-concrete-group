# Raleigh Concrete Group - Website

Multi-city local services site in the **exact format of mammothcoat.com** (Next.js App Router +
Tailwind v4), rebranded for Raleigh Concrete Group: homepage location picker → per-city pages with
**draggable before/after sliders**, an **auto-rotating gallery carousel**, services, process,
reviews, and a quote form.

## Structure (mirrors the mammoth repo)

```
src/
  app/
    layout.tsx          # fonts (Bebas Neue + Sora), site metadata
    globals.css         # brand theme + all component styles (amber recolor)
    page.tsx            # homepage: hero + "Select Your Location"
    [location]/page.tsx # static per-city route (generateStaticParams)
  components/
    site-header.tsx        # sticky header, location pills, mobile drawer
    before-after-slider.tsx# draggable before/after comparison
    gallery-carousel.tsx   # auto-rotating photo carousel
    location-page.tsx      # the per-city page template
    quote-form.tsx         # quote form → saves to Supabase
  lib/
    site-data.ts        # ALL content: services, locations, gallery, reviews
public/images/          # real project photos + logos
supabase/               # database: migrations/, schema.sql (reference), archive/ - see Database below
```

## Edit content
Everything lives in `src/lib/site-data.ts`:
- **`businessName`, `phoneDisplay`, `phoneHref`, `textHref`** - your NAP.
- **`services`** - the service catalog. Each entry has a `slug`, `name`, `navLabel`,
  `group` (`core` shows in the nav + homepage; `concrete`/`hardscaping` show in the full menu),
  `blurb`, `intro`, `bullets`, `image`, and optional `beforeAfter`. Adding one auto-creates a
  page at `/services/<slug>`.
- **`locations`** - city pages live at `/<city>` (linked from the footer, not the main nav).
- **`galleryImages`**, **`sharedBeforeAfter`**, **`testimonials`**.

Shared page pieces live in `src/components/site-chrome.tsx` (quote/call/text buttons, the closing quote block,
service cards, footer, mobile bar), so a label or link changes in one place. Customer pages (quote, pay, confirm)
share `src/components/contact-buttons.tsx`.

**Copy rule:** no taglines, helper text or secondary labels (eyebrows over headings, "Drag to compare",
"View details →", "No spam"). If a screen needs one to make sense, fix the layout instead. Validation messages,
legal/SMS consent text and anything that explains a disabled button stay. Kept on purpose: "Step 2 of 3" in the
quote form (tells a hesitant customer how much is left) and "Approving doesn't book a date…" under Approve.

## Before launch - final touches
1. **Phone** - set to `(919) 873-3919` in `site-data.ts`. ✅
2. **Photos** - real project photos + logos are in `public/images/`. ✅ (They're large PNGs;
   Vercel's image optimization handles resizing automatically, but you can compress them for
   faster builds.)
3. **Domain** - `https://www.raleighconcrete.net` in `src/app/layout.tsx` (`metadataBase`).
4. **Reviews** - swap the testimonials for real Google reviews (never fabricate).

## Quote funnel → Supabase
Clicking any **Get Free Quote** button opens a multi-step modal (`src/components/quote-modal.tsx`):

1. **Choose a path** - Online quote (fastest) or In-person visit.
2. **Address** - with free autocomplete (Photon/OpenStreetMap, no API key needed), biased to Raleigh.
3a. **Online:** upload photos/video (saved to Supabase Storage) so we can quote from satellite + pics.
3b. **In-person:** pick a day and an hourly slot from the crew's own working hours.
4. **Contact** - name, phone, email → saved as a lead.

Everything is captured early and the form is split into small steps, which converts far better than a
single long form. Submissions save to Supabase via its REST API (no SDK installed). Runs in
**demo mode** (shows success, saves nothing) until the keys below are set.

**One-time setup:**
1. The database is already set up (see **Database** below). `quote_requests`, the
   `quote-uploads` storage bucket and their access rules came from `supabase/archive/schema.sql`:
   the public site cannot read leads, and uploads go through signed URLs.
2. In Supabase → **Project Settings → API**, copy the **Project URL** and **anon public** key.
3. In Vercel → **Settings → Environment Variables**, make sure these two exist (the Supabase
   integration may have added them already - confirm the `NEXT_PUBLIC_` prefix, the browser needs it):
   - `NEXT_PUBLIC_SUPABASE_URL` = your Project URL
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = your anon public key
4. Redeploy. Leads land in **Table Editor → quote_requests**; uploaded photos in
   **Storage → quote-uploads** (their URLs are saved in the lead's `file_urls`).

**"You're all set!" means saved, and nothing else.** The form shows it only when `/api/quote`
answers `{ ok: true, saved: true, lead_id }` for a row it actually wrote (`src/lib/quote-submit.ts`,
with tests). Every other outcome - a database error, a timeout, no network, a response nobody planned
for - shows an error with the phone number, and the form keeps what they typed. Pressing the button
again is always safe: each filled-in form carries a submission id, and a unique index
(`supabase/archive/lead-idempotency.sql`, already applied) turns a repeat into the lead already saved. Photos
upload once per form, however many times it's sent. Texts go out after the response, so a slow SMS
provider can't turn a saved lead into an error. A request that fills the hidden spam-trap field is
still saved, into **Archived**, and the owner is texted to check it. The standalone `/estimate`
page was retired on 23 Sep 2026 and redirects to the home page.

**A request with a name and a phone number is always saved** (24 Sep 2026). Nothing else stops it:

- **Address:** anything 5+ characters gets through. The field still asks for the full address and
  shows a green light when it has one. A partial one is noted on the lead ("confirm it").
- **Email:** optional. A mistyped one is kept in a note, not refused.
- **Visit time:** optional for both types. "Skip this" (online) and "None of these work? Send it and
  we'll call you" (in person) send the request without a time. If an in-person slot goes between
  picking and sending, or the calendar can't be read, the lead is saved without the slot.
  The success screen says we'll call to set a time, and the note says what they asked for.
- **Photos:** each one gets a retry and is only given up on if it stalls for 45s. A failed photo is
  skipped, the request goes anyway, and the success screen asks them to text it.
- **Database blip:** retried once. If it still fails, the owner is texted the whole lead ("NEW LEAD -
  NOT SAVED"), and the customer gets a **Text us this request** button that opens their messages
  with their details already filled in.

The notes go at the top of the lead's details, where the pipeline card and the owner's text show them.

**Started but not sent.** Once someone has typed a name and phone number, the form saves it to
`quote_drafts` (`supabase/archive/quote-drafts.sql`, already applied) and keeps saving as they go. If they
close the form or the tab without sending, the owner gets one text ("QUOTE STARTED, NOT SENT") and
they're listed at the top of **CRM → Funnel** with tap-to-call and a Dismiss button. They haven't
agreed to texts at that point, so call, don't text. The form also remembers what they typed for the
rest of the tab: closing it by accident and opening it again picks up where they were, as the same
request.

To swap the address autocomplete to Google Places later, replace `AddressAutocomplete` in
`quote-modal.tsx` (needs a Google Maps API key + billing). Photon is free and zero-config.

## Where people drop off (all free on the Vercel Hobby plan)
Vercel's Web Analytics (already on) counts page views, but custom events are
Pro-only and there are no heatmaps on any plan. So there are two other pieces:

**1. Quote funnel → CRM → Quote funnel** (`/crm/funnel`, owners only). The quote
form records each step as it happens: opened, reached Contact / Service / Date,
how long each step took, and when someone closes it part-way, *which step they
were on and what was still unfinished* ("Contact - missing phone, address"). It
also counts every time the form said no (day fully booked, upload failed, server
rejected the phone number) and splits conversion by online vs in-person, phone
vs computer, and the page it was opened from. Nothing personal is stored: no
names, numbers or addresses, and nothing links an attempt to the lead it became.

Setup: none. The table came from `supabase/archive/funnel.sql` and is live.

**2. Microsoft Clarity** for heatmaps, scroll depth, rage clicks and session
recordings on the marketing pages. Free, no traffic cap. Already on: the
project ID (`ymldax22ww`) is set in `src/lib/clarity-id.ts`. Setting
`NEXT_PUBLIC_CLARITY_PROJECT_ID` in Vercel overrides it.

It never loads on the CRM or on the customer token pages (`/q/`, `/pay/`,
`/confirm/`, `/join/`, `/job/`), and the quote form is masked in recordings. The
funnel steps are also sent to Clarity as custom events (`quote_close_contact`,
`quote_submit_schedule`, ...), so you can filter recordings to people who gave
up on a given step and watch what happened.

## CRM (crm.raleighconcrete.net)
A login-protected back office for managing quotes, plus two public token links you text out.
All of it runs over Supabase's REST/Auth APIs (no extra packages).

**What's included**
- **Login + roles** (`/crm/login`): owners see everything; contractors see only jobs assigned to them (enforced by Postgres Row-Level Security).
- **Quotes dashboard** (`/crm`): filter by status / assignee / search; pipeline `New → Quoted → Booked → Confirmed → Complete` (plus `Lost`).
- **Quote detail** (`/crm/quotes/[id]`): customer info, **private photos, signed to whoever is looking** (the URL carries an HMAC over the path, the viewer's staff id and an expiry, so a link copied out of one person's page is refused on anybody else's), status + contractor assignment, quote amount + customer-facing summary, internal notes, activity log, copyable share links, **record an approval the customer gave on the phone** (and book the day agreed on that call), **send a change order on an agreed job** for the customer to re-approve, **correct or void a payment the crew recorded wrong**, and a **Mark complete + paid** button.
- **Contractors** (`/crm/contractors`, owner only): **text an invite** and let them set up their own login, edit their details, reset a password, deactivate/reactivate, or delete.
- **Settings** (`/crm/settings`): your name + alert number; owners also pick the **primary contractor** that new quotes auto-assign to.
- **Customers** (`/crm/customers`): quotes auto-grouped by phone/email with won-value totals.
- **Calendar** (`/crm/calendar`): a month view of booked jobs (`scheduled_date`) and in-person quote visits (`visit_date`). Click any item to open the deal. Owners can connect Google Calendar here.
- **Customer quote link** (`https://raleighconcrete.net/q/<public_token>`): branded, no-login page showing the price + summary; the customer accepts (and schedules) or declines right there.
- **Job confirmation link** (`https://raleighconcrete.net/confirm/<public_token>`): sent in the 2-day reminder so the customer can confirm or ask to reschedule.
- **Contractor job link** (`https://raleighconcrete.net/job/<job_token>`): the photos, address (Maps link) and customer contact. Requires a CRM sign-in, and a contractor only sees jobs assigned to them.

**Deal lifecycle + automatic texts**
The customer hears from us at most six times, and only when something they care
about actually changes. Nothing internal - assignments, price edits, notes,
status drags - ever texts the customer.

1. **New** - quote arrives, auto-assigned to your primary contractor. Owner + contractor get the full brief; the customer gets an acknowledgement (in-person includes their visit date/time).
2. You set a price + description and hit **Send Quote** → customer gets their quote link (**Quoted**).
3. Customer approves and picks **up to 3 days that suit them, each with a start time** → they're told we'll confirm shortly; owner + contractor are told it **needs a date**, with the hours they asked for (**Needs scheduling**). Declining notifies owner + contractor (**Lost**).
   - **Or they say yes on the phone and never open the link.** "Approved over the phone?" on either job page records it: which optional lines they took, and the day agreed on that same call. Owner + crew get an **APPROVED BY PHONE** alert naming whoever wrote it down, and the customer gets the written version unless you turn that off. See "Approved on a call" below.
4. The assigned contractor (or an owner) confirms one of those days on the job page → **this is what books it**: the customer is texted their date, the crew gets the brief, and it lands on Google Calendar (**Scheduled**).
5. Changing that date later texts the customer that it moved, re-notifies the crew, and updates the calendar. The 2-day reminder resets so they still get one.
   - **If the job itself changes** - they want the patio two feet wider, a week before the pour - that's a **change order**: the crew describe it, set the new total, and the customer approves it on the same link. The deposit keeps counting. See "Changes after a job is agreed" below.
6. Two days before, a daily cron texts the customer a confirm link. "Need to reschedule" pings owner + contractor.
7. **Mark completed** → customer gets a thank-you + Google review link. **Request payment** → payment instructions. **Mark paid** closes it out.

Why the split at step 3/4: letting the customer book a day outright committed
the crew to dates nobody had checked. They now propose, the crew disposes - so
scheduling is settled in one text each way instead of a phone-tag loop.

**Approved on a call**
Most customers say yes out loud. Until this existed, the only hand that could
mark a quote approved was the customer's own, through their link - so a verbal
yes left the crew sending a *second* quote purely to get a button pressed, and
that second quote puts the **customer's** date picker in front of them. That
picker will not offer a day inside a week, so a customer who agreed to Thursday
is shown a calendar starting the following Tuesday, and whatever comes back is
not the day anyone agreed to.

**CRM → job page → "Approved over the phone?"** (and the same card on the crew's
own `/job/<token>`) is the other way in:
- Say which option they went with, on a quote that offered a choice of ways to
  do the job, and tick off which optional line items they took. The agreed price
  follows the answers, exactly as it does when they answer on their own page.
- Set the day and start time you agreed on. **Any day from today** - the
  seven-day floor governs what a *customer* may request unprompted, and the
  person filling this in is the crew, who have just checked their own week.
  It books the job in the same submit: customer text, crew brief, Google
  Calendar, reminder countdown.
- Leave the day off if it's still open, and the ordinary schedule card takes
  over.
- The customer is texted a written record of the call by default. Turn it off if
  you're still on the phone to them.

It is never dressed up as a customer click. The activity log reads "Approval
recorded over the phone by <name>" in the office's audit trail and "Approval
recorded from a phone call" on the crew's, the owner alert says who recorded it,
and a quote that has already been answered - either way - is refused rather than
overwritten.

**Changes after a job is agreed**
A customer rings a week before the pour: can the patio be two feet wider? The
job is approved, the day is booked and half the money is in the bank, so there
was nowhere good to put that. The only lever was an owner editing the price in
the quote editor, which changes what the customer owes without the customer
agreeing to it and leaves nothing on the job saying they did.

**"Customer wants a change?"** on either job page is a small quote of its own:

- **What's changing** - free text, and it goes to the customer word for word.
- **The new total for the whole job** - not the difference. The box opens on
  today's figure so it is an edit, not a number typed from scratch, and the card
  works out the difference, the new balance and anything owed back as you type.
- **Review it before sending.** Sending is two steps, not one. The second shows
  the change exactly as the customer will read it *and* every payment recorded on
  the job, with a tick - "I've checked the payments above are right" - that has
  to be ticked before it will send. See "Why the review step exists" below.
- Then the customer gets a text with the change and their usual quote link. **The
  price does not move until they approve it.** One change at a time, and it can
  be withdrawn while it's out.

The customer sees it at the top of their own quote page, above the booking
confirmation: what's changing, that **their date hasn't moved**, then the sums -
price they approved, what this adds or takes off, the new total, what they have
already paid, and what's left. Approve, or keep it as it was. Either answer texts
the office and the crew.

**The deposit needs no special handling, and that is by design.** A job's balance
has always been *what the job is worth now, minus what has been collected* (see
`readLedger` in `src/lib/crm/fees.ts`), and the office's cut is re-derived from
the **frozen rate** against the current total. So on an $8,250 job with a $4,125
deposit paid, approving a change to $9,400 leaves $5,275 to collect and the
deposit sits exactly where it was - the only thing the change order writes is
`quote_amount`. A change that drops the total *below* what has been paid reads as
a refund owed, on both the crew's card and the customer's panel, rather than a
negative balance.

Not offered on a completed or paid job: re-opening the price on finished,
settled work is an invoice dispute, and that belongs on the phone. Every change -
sent, approved, turned down, withdrawn - is a row in the activity log with both
figures on it, so "how did this job get to $9,400" is answerable from the log.

**Why the review step exists**
A change order is not really about a total, it is about a **balance**: what the
customer reads is *new total, less what you've paid, leaves this*. The second
half of that comes from whatever the crew recorded as paid - so if a 50% deposit
went in as the whole job, every figure the customer is about to approve is wrong
while the total itself looks perfectly fine.

So the step before sending shows:
- the change as the customer will read it, with their date confirmed as unmoved;
- the same five lines they will see (price approved → what this adds → new total →
  already paid → left to pay);
- **every payment recorded on the job**, with voided and incomplete ones struck
  through so it is obvious which figures the balance was actually built from;
- a warning when the job already reads as paid in full and the work isn't
  finished - the exact shape of a deposit entered as the whole job;
- a tick confirming the payments are right, which the **server** requires, not
  just a disabled button. Whoever ticked it is recorded on the activity log row.
  On a job with **no deposit** the tick says the opposite thing - *they haven't
  paid anything yet* - because the risk turns round: a deposit that was taken
  but never recorded means the customer gets asked for the whole new total.

It also refuses to send if the job was repriced in another tab while the change
was being written, rather than sending a difference nobody reviewed.

**Fixing a payment the crew recorded wrong** (owner only)
A contractor takes a 50% deposit and records the whole job as paid. Nothing
stopped them: the amount box on "Record a payment" is pre-filled with the
outstanding balance, and on an untouched job that is the full total, so the
mistake is one tap. Both the app check and the database trigger only guard
against recording *more* than is owed.

**CRM → job page → Money on this job → Correct** (on the row itself) fixes it:
- **Correct** changes the amount, the method and the note. It changes the
  **record only** - no money moves in either direction. If money actually needs
  to go *back* to the customer, that is the Refund button instead, and the card
  says so before you type a figure.
- **Take this off the books** voids a row that should never have existed - a
  duplicate, or a payment recorded against the wrong job. It needs a reason,
  which is written onto the row. The row is **not deleted**: it stays visible as
  voided so "what happened to that $8,250" is still answerable six months later,
  and every total in the business ignores it because they all sum `paid` and
  `refunded` only.
- **No deposit at all?** If the crew recorded a payment and *nothing* was
  actually handed over, don't correct it to $0 - a payment can't be zero, and the
  form says so before you try. Take it off the books instead: the job goes back
  to owing its whole total, and the crew stop owing the office a cut of money
  they never took.
- **Card payments are read-only here.** A card row is Stripe's word for money
  that really moved; editing our copy would leave the two disagreeing with no way
  to tell which is right. Refund it instead.
- Correcting a payment **re-syncs whether the job counts as paid**, in both
  directions. This is the part that matters: the wrong figure had stamped the job
  `paid_at`, which would have kept it out of "customers still owe" on the Money
  page forever. Lowering the figure takes that stamp off and drops the status
  back to whatever stage the *work* is at; a correction upward can finish paying
  a job off.
- The crew get a text, because two numbers they act on have just moved: what is
  left to collect, and what they owe the office. Whoever made the correction
  isn't texted their own click. Both figures land on the activity log.

Owner only, enforced on the server. `supabase/archive/least-privilege.sql` revokes `UPDATE` on
`quote_payments` from every signed-in user precisely so a contractor cannot
restate their own entry - the cash board is settled from these rows - so
corrections go through the service role after the role check. Needs
`supabase/archive/payment-corrections.sql`, which only widens one check constraint to
allow the `voided` status.

**Owner alerts** are limited to the moments worth interrupting you: new lead,
approved, declined, date confirmed or moved, can't-confirm, completed, and paid.

**Nobody is texted about something they just did.** This is the one rule the
staff-facing texts run on, and it is enforced at the send, not per message: the
acting person's number is passed to every internal notification and dropped from
its recipients. It matters most for the crew, because the actions that generate
the most internal texts - sending a quote, confirming a work day, confirming or
moving a visit, cancelling one - are exactly the ones a contractor performs
themselves on their own job page. Before this, each of those texted them back a
summary of the button they had just pressed, on top of the screen already
telling them, and an owner doing the same thing from the CRM got their own alert
returned to them.

The screen is the receipt for your own action; a text is for people who weren't
there. So:
- **Sending a quote** texts the office and nobody else. Whoever pressed Send
  sees the result where they pressed it - the CRM banner and the crew's job card
  both name the number it went to, and say when a text held by quiet hours goes
  out.
- **Confirming or moving a work day or a visit** texts the customer, the office,
  and the assigned contractor *if they weren't the one who did it*. When the
  office books it, the crew still hear. When the crew book it themselves, they
  don't get told what they just booked.
- **Cancelling** is the same, and the crew still hear on every path regardless of
  whether the customer is texted - that checkbox was only ever about the customer.
- An unassigned job tells no contractor rather than falling back to whoever is
  clicking, which used to mean the office texting itself.

**One-time setup**
1. The database is already set up; every file it was built from is live. See
   **Database** below for where its state is written down and how to change it.
2. Confirm Vercel env vars exist: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (the CRM needs the service-role key).
3. Create your owner login: Supabase → **Authentication → Users → Add user** (email + password), then run only the promote snippet at the bottom of `supabase/archive/crm.sql` (never the whole file).
4. **Subdomain:** in Vercel → Project → **Domains**, add `crm.raleighconcrete.net`; in your DNS registrar add the **CNAME** Vercel shows (typically `crm` → `cname.vercel-dns.com`). Routing to the CRM is already wired in `src/middleware.ts`. (Until DNS is live you can also reach it at `raleighconcrete.net/crm`.)

**Hook your text automation up to the links**
Your Supabase automation already fires on new `quote_requests` rows. Each row now also has
`public_token` and `job_token` columns - build the URLs in your message template:
- Contractor text (with photos): `https://raleighconcrete.net/job/{{ job_token }}`
- Customer text (their quote): `https://raleighconcrete.net/q/{{ public_token }}`

**English / Spanish**
Every CRM screen a contractor can reach renders in **English or Spanish**, per person. They choose
on the onboarding form before their account exists, and can change it any time under **Settings →
Language**. The choice lives on their staff row, so it follows them to any device.
- The **login screen** has English/Español links, since there's no account to read a preference from
  yet (`/crm/login?lang=es`).
- Translations live in `src/lib/crm/i18n.ts`. There's no i18n package - the Spanish dictionary is
  typed as `typeof en`, so **a missing translation fails the build** rather than silently showing
  English to a Spanish speaker.
- Owner-only admin screens (Contractors, Security, Archived) are English only - no contractor sees
  them. Customer-facing pages are unchanged.

**Adding a contractor**
Preferred way: **CRM → Contractors → Invite a contractor**. Enter their phone number and they get a
one-time link to `/join/<token>` where they fill in their own name and email and choose their own
password. Nothing is created until they finish, so a mistyped number just expires.
- The link is **single-use**, expires in **7 days**, and can be cancelled from the Signups list.
- The **Signups** table tracks how far each invite got: *Sent, not opened* → *Opened, not finished* →
  *Account created*. "Opened, not finished" is the one worth chasing - they tapped the link and got
  stuck. Repeat opens are counted, so `·3×` means they've tried three times.
- Their alert number comes from the invite you sent, not the form, so it can't be pointed elsewhere.
- The invite is valid even if the text fails - the link is always shown in the CRM so you can pass it
  on another way.
- Manual creation (you set a temp password) is still there under "Or add a contractor manually".

**Contractors sign in with their own email** - gmail, icloud, whatever they already use. No
allowlist applies to them. What authorises a contractor is having an **active contractor staff row**,
which only an owner can produce: the signup trigger creates staff rows *inactive*, so a stray
Supabase signup still can't get in on its own.

`CRM_ALLOWED_EMAILS` / `CRM_ALLOWED_DOMAINS` still gate the **owner** role, which is the one that can
manage staff and see every customer. With neither set, the fallback for owners is your own site
domain.

**Deleting** is permanent and asks you to type the contractor's name. Their agreements go with them
and any assigned jobs become unassigned. **Deactivate** is the reversible option and is usually what
you want.

**Agreements (DocuSeal)**
Signing itself happens in **DocuSeal**, which you manage separately: you build the template there,
send it, and DocuSeal emails the signer and hosts the signing page. The CRM is the *record* of it -
**CRM → Documents** (`/crm/documents`) tracks status, and stores the signed file.
- **Contractor agreements** - one onboarding doc per crew member, under **Documents → Contractor agreements**.
- **Customer agreements** - one per job, on that job's page in Documents.
- Statuses: Not sent → Awaiting signature → Signed (or Declined / Void). You set these yourself,
  since DocuSeal isn't wired into the app.
- Files live in a **private** `agreements` storage bucket and are only ever served through
  `/crm/api/agreement`, which scopes access with RLS: an owner sees everything, a contractor sees
  only their own agreement and jobs assigned to them.
- Uses the `agreements` table and bucket (`supabase/archive/agreements.sql`, live). No new env vars, no npm packages.
- Note: a customer with no email on file can't be emailed by DocuSeal - the quote form makes email
  optional, so check the job page before sending.

**Built-in SMS alerts (owner + contractor)**
The app texts you and your crew automatically: a **new lead** texts the owner; **assigning** a job
texts that contractor their job link; and when a contractor advances a job the owner gets a heads-up.
Add these Vercel env vars (no SQL needed):
- `OWNER_PHONE` - your number for owner alerts (e.g. `+19198733919`).
- **Quo (OpenPhone)** - the default when `QUO_API_KEY` is set:
  - `QUO_API_KEY` - from Quo → Settings → API (used as the `Authorization` header).
  - `QUO_FROM` - your Quo number in E.164 (e.g. `+19198733919`).
  - `QUO_USER_ID` *(optional)* - send as a specific workspace member.
  - `QUO_WEBHOOK_SECRET` - the `whsec_...` signing secret of the Quo webhook that reports customer replies (see
    **When a customer texts back**). Without it every webhook is refused and only the daily check catches replies.
  - Note: Quo requires completed **US carrier (A2P) registration** to text US numbers.
- `SMS_PROVIDER` *(optional override)* - `quo`, `twilio`, or `custom`.
- Twilio: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`.
- Custom provider: `SMS_API_URL`, `SMS_API_KEY`, `SMS_FROM` (POSTs `{ to, from, message }` with a `Bearer` key).

Each person sets their own alert number under **CRM → Settings** (`/crm/settings`). Owner alerts go to every active owner's number **plus** `OWNER_PHONE`; contractor alerts use that contractor's saved number. The person who performs an action isn't texted about their own click. SMS is best-effort - a texting outage never blocks a quote from saving.

**Testing texts (owner only)**
**CRM → Settings** has a **Text notifications** panel that shows the active provider, the sending
number, any missing env vars, and exactly which numbers an owner alert would reach. The **Send test
text** button sends one real message and prints the provider's raw response, which is how you tell
these apart:
- `401` - bad or missing `QUO_API_KEY`.
- `400` with *A2P Registration Not Approved* - the key is fine, but the carrier hasn't approved the
  brand/campaign yet. Nothing in the app can work around this.
- `403` *Not Phone Number User* - `QUO_FROM` isn't a number your `QUO_USER_ID` can send from. Clear
  `QUO_USER_ID` to default to the number's owner.
- **Accepted** but no text arrives - the provider took it; the hold-up is carrier delivery.

`QUO_FROM` must be E.164 (`+19198733919`) or a Quo phone ID (`PN…`). Leave the number blank in the
test panel to text every owner number at once.

Customer-facing text settings:
- `OWNER_NAME` *(optional)* - first name used to introduce the business in the **first** text a customer gets (default `Noah`), e.g. "this is Noah with Raleigh Concrete Group". Every later message speaks as the business, so a name here doesn't tie the whole thread to one person.
- `GOOGLE_REVIEW_URL` *(optional)* - overrides the Google review link in the post-job thank-you text. Defaults to https://g.page/r/Cf1V-s7AJLEaEAI/review.

**Daily reminders (Vercel Cron)**
Two daily crons, both declared in `vercel.json` and both free on the Hobby plan (it allows up to two cron jobs, each once a day). Both share the same `CRON_SECRET` env var in Vercel - sent as a Bearer token, and the endpoints reject anything else.

- `/api/cron/reminders` (13:00 UTC, 9am EDT / 8am EST) - flushes anything quiet hours held overnight, then five jobs: the 2-day customer confirmation text for a booked job; the crew countdown (3 days out, day before, morning of); one text to each assigned contractor listing **all** of their leads nobody has quoted 12+ hours after they came in (and one to the owner spanning everybody, including the unassigned pile); one follow-up text, ever, on a sent quote the customer hasn't answered; and one reminder to the owner about a customer's text nobody has answered in 48 hours (both below). Confirming a job flips it to **Confirmed**; "need to reschedule" texts the owner + contractor.
- `/api/cron/visit-reminders` (22:00 UTC, ~6pm ET) - kept separate because it needs an evening run time; also flushes the held queue on its way past: texts both the customer and the assigned contractor (with the address) about tomorrow's in-person quote visit.

Since both crons only run once a day, a threshold only one of them checks can be noticed up to ~24h late (the last two jobs above run in both, so up to ~15h) - an acceptable tradeoff for staying on the free plan.

**Reminders arrive one at a time, not all at once**
A daily cron does all of its thinking in one second, so everything it worked out
about one contractor used to land on their phone in that same second. A crew
member with two jobs starting this week and three untouched leads got five texts
at 10:00:03, which is read as one interruption and answered like one: they skim
the last and lose the other four.

Each person's texts from a single run now get slots, 15 minutes apart. **The
first is never delayed** - whatever a run has to tell somebody, the most urgent
thing reaches them exactly as fast as it always did, and only the pile behind it
is spread out. Slots are per person, so two contractors never wait on each
other. Set `REMINDER_SPACING_MINUTES` (default `15`) to change the gap, or `0`
to go back to sending everything at once.

Which reminder gets the un-delayed slot is decided by how soon it matters. The
crew countdown is sent **soonest job first** - the morning-of text goes now, the
day-before queues behind it, the 3-days-out behind that - and the stale-lead
nudge queues last, because "five leads are going cold" is the least
time-critical thing in the run.

Spacing reuses the quiet-hours queue: a spaced text is a `quote_messages` row
with a `send_after` on it, and it shows in the job's **Texts sent** log as
"Queued for 10:15 AM" rather than as a failure. The activity log says the same.
Quiet hours is now checked per row rather than being a reason to abandon the
whole flush, since it is a rule about customers and the crew get everything at
any hour.

**The catch, and the fix.** Nothing in a serverless app sits around waiting to
send the 10:15 text. The queue drains on the way past: both daily crons on their
way in, and every text sent during business hours. So on a busy day a spaced
reminder goes out close to its slot, and on a quiet morning it can wait for the
6pm cron. That is fine for a 3-days-out notice and poor for anything sharper,
which is exactly why the first text is never spaced.

To make the spacing exact, add a third cron that drains the queue - the route
already exists at `/api/cron/drain` (same `CRON_SECRET`, inert until it is
scheduled):

```json
{ "path": "/api/cron/drain", "schedule": "*/15 * * * *" }
```

Vercel's Hobby plan allows **two** cron jobs, each once a day, and both slots
are taken, so this needs a plan that allows a third and a schedule more often
than daily. Without it, everything above still works - the spacing just resolves
against the coarser drain the two daily crons already provide.

**One text, not six.** The stale-lead nudge used to send one text per lead, so a contractor who was off yesterday came back to six near-identical alerts and read none of them. It is now a single message per person per run listing every lead of theirs that has gone quiet - the first six spelled out, the rest as a count pointing at the CRM. A single stale lead still gets the fuller one-lead text it always had. The owner's copy spans every contractor and labels each entry with whose it is, so the unassigned pile finally has somewhere to be reported. Each job still records its own `stale_lead_reminded` event, so the per-job trace survives the batching.

The two nudges only chase work from the last **14 days** (`REMINDER_MAX_AGE_DAYS` in `src/lib/crm/queries.ts`). That keeps them off stale pipeline nobody intends to work, and - because every existing row counts as un-reminded the first time this runs - stops the first cron after deploy texting every historical lead and old unanswered quote at once.

`supabase/archive/hourly-reminders.sql` (live) added the tracking columns (`stale_lead_reminded_at`, `visit_reminder_sent_at`, `visit_crew_reminded_at`, `quote_followup_sent_at`) each new job uses to avoid sending the same reminder twice. Moving or cancelling a visit clears its two markers, so the new day gets its own reminders.

**One follow-up per quote request.** Both daily crons send it (`src/lib/crm/quote-followups.ts`), so it always lands in working hours:

- **Opened:** 12 hours after they first opened the version they have now. "Did you have any questions about the quote?"
- **Never opened:** 48 hours after it was sent. "Did the quote come through okay?"

A corrected price or an added option restarts the wait and the expiry, but never `quote_followup_sent_at`: a customer who already got the follow-up doesn't get another. Only retracting the quote starts over. The wording of every quote text is in `src/lib/crm/quote-texts.ts`.

The owner can pause them in Settings → **Quote follow-ups** (`quote_followups` in the `settings` row of `app_integrations`; on unless it's `false`). While paused nothing is sent or marked, but the check for missed replies, the reply alerts and the 48-hour reminder still run. Turned back on, unanswered quotes sent or opened in the last 14 days get theirs at the next run. If the setting can't be read, nothing goes out until the next run.

**When a customer texts back**
A text from a customer with an open quote (Quoted, unanswered) or a booked job (Approved or Scheduled) is sorted by Claude Haiku 5.5 (`src/lib/crm/reply-triage.ts`, same `ANTHROPIC_API_KEY` as translation) into one of three:

| Verdict | Example | Alert | Follow-up |
|---|---|---|---|
| `reply` | "Can you break down the price?" | owner and the job's contractor | stops |
| `no` | "I'm good. No thank you" | none | stops |
| `none` | "Ok thanks" | none | still goes |

A photo with no words, an outage or an unclear answer counts as `reply`, and so does a "no" on a booked job (a cancellation). The alert, at any hour:

```
🔔 REPLY: Josh Joyner
"Can you break down the price?"
https://raleighconcrete.net/job/abc123
```

- **How it arrives.** Quo calls `/api/quo/webhook` for `message.received`. The signature (`webhook-id`, `webhook-timestamp`, `webhook-signature`; API version 2026-03-30, 5-minute window) is checked against `QUO_WEBHOOK_SECRET` before the body is read. A failure to save answers 5xx so Quo sends it again; a repeat of a saved message is ignored.
- **Which job.** The sender is matched to the customer's number or their second number: open quotes first, then booked jobs, the most recently sent first.
- **What Claude sees.** The message, the last few texts before it (up to 30 days, on any of our Quo numbers) and whether it's an open quote or a booked job. No name, number or address. If there are no earlier texts, or they can't be loaded, a bare "Yes" or "No" counts as `reply`: it could be answering "Did the quote come through okay?".
- **What's kept.** A `customer_replied` event with the Quo message id, when it was sent and the verdict. Never the words, in events or in the logged copy of an alert.
- **How often.** At most one alert per customer every 2 hours. Every text is still recorded.
- **Nobody got back to them.** A text that needed an answer 48 hours ago and got none brings the owner one `⏰ NO REPLY YET` text (checked by both daily crons, so up to about 15 hours late). A text somebody typed or a call on any Quo number counts as an answer; the site's own texts don't. Quo can't see calls and texts from a personal phone, so both job pages have a **Handled** button while a text is waiting. Sending or changing the quote, or the customer's own answer on it, clears it too. If Quo can't be reached it waits, up to 96 hours, then reminds anyway. The 48 hours start at the alert.
- **Backup.** Just before a follow-up goes, the cron asks Quo for that customer's texts since the quote was last sent, on every number in the workspace, and treats any it finds the same way. If Quo can't be reached the follow-up isn't sent or marked, and the next run tries again (`followups.deferred` in the cron's response). Booked jobs have no such backup.

The rules are in `src/lib/crm/quo-core.ts` (tested), the database and Quo calls in `src/lib/crm/quo-replies.ts`.

**Quiet hours: no CUSTOMER texts 7pm-8am**
Quiet hours are a courtesy to customers, not a shift pattern. A text to a customer raised between 7pm and 8am Eastern is not sent and not dropped - it is written to the message log with a `send_after` on it and delivered the next morning, so an 11pm booking still texts them, at 8am. The two columns this needs (`send_after`, `sent_at`) came from `supabase/archive/quiet-hours.sql` (live).

**No customer texts at all on Christmas Eve, Christmas and New Year's Day**, every year (`NO_TEXT_DAYS` in `src/lib/crm/clock.ts`, Raleigh days). Nothing overrides these: the quote-request receipt waits too, and Send now is refused. Everything raised on them is queued and goes out at 8am on December 26 or January 2. A visit reminder that would arrive on the day says "today", and one that would arrive after the visit isn't sent. Owner and crew texts are unaffected.

**You and the crew get everything, any hour.** Lead alerts, crew reminders, assignment texts and contractor logins are never held - you are on the job and the news is the point. The gate keys off the send's `role`: `customer` waits, `owner` and `crew` don't, and a send with no message-log entry at all (a contractor's login text, the Settings test) is staff-facing by definition and goes straight out.

The queue drains from three places, because a serverless app has nothing sitting around to wake up at 8am: both daily crons flush it first thing, and so does any text sent during business hours. In practice a held message goes out on the first activity after 8am, and the morning cron is the floor if nobody touches the app.

**If held texts are landing later than 8am, this is why - it is not a timezone bug.** The hold itself is correct (`send_after` is 8:00 Eastern, checked across both DST changes); what is late is whatever comes along to deliver it. The morning cron is the backstop and a cron schedule is UTC, so it cannot sit on 8am Eastern all year: `0 13 * * *` is 8am in winter and 9am in summer, and an hour earlier would be 7am in winter, inside quiet hours, where the flush rightly refuses to send and leaves them until evening.

Landing on 8am year-round needs a drain that runs more than once a day, which is what `/api/cron/drain` is for. It is written and inert. On a plan that allows a third cron, add it to `vercel.json` and held texts leave within fifteen minutes of 8am whatever the season:

```json
{ "path": "/api/cron/drain", "schedule": "*/15 * * * *" }
```

Vercel's Hobby plan allows two cron jobs, each once a day (and fires them within the hour rather than on the minute), so on Hobby the 13:00 run is the best available and the opportunistic flush covers the rest - any text the office or crew sends after 8am takes the overnight queue out with it.

One customer text ignores quiet hours (not the no-text days): **the quote-request receipt**. They pressed the button seconds ago and are looking at a page that says we'll text them; holding that until 8am reads as the form having failed, which is how somebody at 10pm fills it in twice or calls the next contractor. Nothing that arrives out of the blue belongs in that category. The exception is `{ force: true }` on `sendSms`/`sendSmsResult`, so grepping for it shows the whole list - one call site.

A held message shows in the job's **Texts sent** log as "Waiting until 8:00 AM" rather than as a failure, and every screen that reports a send says so in its own words: the CRM quote banner, the contractor invite and password notes, and the crew's own job card after they send a quote ("Saved. Their text is scheduled for 8:00 AM"). A contractor quoting a job at 9pm is told the quote is saved and when it goes out - being told it failed is how somebody sends it twice, or spends the evening believing the job is stalled. The owner's copy says the same: `QUOTE SENT, QUEUED`, not `QUOTE TEXT FAILED`.

**Time is Eastern, everywhere**
`src/lib/crm/clock.ts` owns every reading of the clock: `now()`, today's date, day arithmetic, quiet hours. Vercel runs in UTC and phones are set to whatever their owners set them to, so anything asking "what day is it" or printing a timestamp goes through there and comes back in `America/New_York` - Eastern, which is EST in winter and EDT in summer, not a pinned -05:00 that would be an hour out all summer.

Time itself is the host clock, not an NTP query: serverless functions get outbound TCP only (NTP is UDP/123), and Vercel's AWS instances are already disciplined by Amazon's own time service, which is steadier than a public pool server reached over the internet. Settings → **Time & quiet hours** shows the current Raleigh time, whether texts are sending right now, and a drift check against a public HTTPS host's `Date` header as a second opinion.

> If you also send texts from a Make.com scenario, disable that scenario (or the SMS step) to avoid sending duplicate messages, since the app now texts directly through Quo.

**What a customer text never contains**
The price. A figure in a text has no scope beside it, gets forwarded and shopped around on its own, and the customer already has a quote page built to explain it - so every customer-facing message carries the link instead. `usd()` in `src/lib/crm/notify.ts` is for `role: "owner"` and `role: "crew"` messages only; check the role on the send before using it. Em dashes are stripped from every outbound text by `noEmDash()` (`src/lib/crm/constants.ts`), applied centrally in `sendSmsResult` so copy assembled from owner-typed content is covered too.

**Quotes: five sections, thirty days**
Every quote answers Scope, Permits, Demolition and prep, Pour and finish, and Clean up. All five must say something before it can be sent, but "Not applicable" is a valid answer and each field has a one-tap button for it. Quotes written before this change fall back to their old free-text summary.

A sent quote link is good for `QUOTE_TTL_DAYS` (30) days from the last send. Re-sending re-stamps the clock, which is how an expired quote is revived. Expiry only applies while the customer still has a decision to make - once they've accepted, the page is their record of the job and the payment text links back to it.

It was 7, then 10, and customers were going off to collect two or three other quotes and coming back to a dead link. Every place the number appears reads `QUOTE_TTL_DAYS`, including the customer's quote page and both outbound texts.

**An unanswered quote moves to Lost when it expires.** `public.expire_unanswered_quotes()` runs every 5 minutes on pg_cron (job `expire-unanswered-quotes`, in the database, because Vercel's two daily crons are taken) and moves every job still in **Quoted**, with no answer from the customer, whose `quote_expires_at` has passed, to **Lost**. The job log says "Quote expired with no answer" (actor: Automatic) and the job page says "Quote expired" with a Send it again button. Approved and every later stage are never moved, whatever their date. **The customer is never told**: moving to Lost (by the sweep, the board or the job's status) sends them nothing, and cancels any customer text still queued for the job (a quiet-hours hold), so nothing goes out after it either. Crew and owner texts are left alone. Sending the quote again sets it back to Quoted with a fresh 30 days. Quotes sent before expiry existed have no `quote_expires_at` and never expire.

**The owner can extend one quote.** "Extend quote" on the job page (+7, +14, +30 days from the current expiration, or a picked date) moves that job's `quote_expires_at` to the end of the chosen Raleigh day and logs `quote_extended` with the old and new dates and who did it. Nothing is re-sent and the customer isn't texted. Only while the quote is in Quoted and unanswered; once it has expired to Lost, sending it again is the way back.

**Changing the number does not move the quotes already sent.** `quote_expires_at` is a real timestamp written once at send time. Migration `20261030221241_quote_ttl_30_days_and_expire_to_lost` moved the unanswered ones from the 10-day to the 30-day clock (+20 days, logged on each job as `expiry_extended`), then ran the sweep once. Earlier, `supabase/archive/quote-ttl-10-days.sql` did the same for 7 to 10. Both are history: do not run them again.

**Quotes with options: one quote, several answers**
A quote can be a single price, or a list of **line items** the customer answers one at a time. The
customer who wants a patio and asks "what would the sidewalk cost while you're here?" gets both
prices on one page and takes either, both, or neither - and the total is whatever they picked.
Nothing changes for a quote with no line items: it stays exactly the single-price quote it was.

- **Two kinds of item.** *Part of the job* is shown with its price but can't be dropped, and *their
  choice* is an extra the customer says yes or no to. Without that split a customer could decline
  the driveway and accept the $800 apron extension that only exists because of it.
- **Nothing is pre-ticked.** Each optional item starts unanswered and **Approve** stays disabled
  until every one has a yes or no against it. An untouched box is somebody who scrolled past it, not
  a decision, and billing either way from silence is where a dispute starts. Saying no to everything
  points them at Decline rather than approving a $0 job.
- **The price follows the answers.** While the quote is out, `quote_amount` is the all-in figure. The
  moment they answer it becomes what they actually bought, so the owner's texts, the payment request
  and the customer's own page all keep reading the one column they always read. The $150 save credit
  comes off the selected total, not the all-in one.
- **Each item keeps its own answer.** `quote_options.customer_response` is stamped per row, so
  "what did they agree to" survives any later edit to the quote, and the crew reads it off their job
  page as **What they approved** before they load the truck.
- **Built in both places.** The builder is on the CRM quote editor and on the crew's own
  `/job/<token>` page, in English and Spanish - so the crew standing in the back yard being asked
  about the sidewalk can answer it there instead of over the phone the next day.
- **Locked once answered.** After the customer responds the items become a read-only record with
  each answer beside it. The server refuses to rewrite them even if a stale form posts them.
- Up to **12** line items per quote. The five sections (Scope, Permits, Demolition and prep, Pour and
  finish, Clean up) still cover the job as a whole and are still required to send; each item's own
  description covers what is specific to it.

`supabase/archive/quote-options.sql` (live) added the `quote_options` table and its RLS, scoped exactly like
the job itself: owners see everything, a contractor sees the jobs assigned to them.
Until it is run, quoting still works - the app treats a missing table as "this quote has no line
items" - and the builder says which file to run if a save is attempted.

**Two ways to do the same job: a choice of options**
Line items answer *"and also"* - a patio, and maybe the sidewalk too. They cannot answer the other
question customers ask, which is *"or instead"*:

> "What would it cost in concrete, and what would it cost in asphalt?"

Those are not two line items. Put both on one list and the customer buys a concrete driveway **and**
an asphalt one on the same patch of ground, for the sum of two jobs only one of which is happening.
So a quote can now carry **options**: complete, mutually exclusive ways of doing the job. The
customer picks exactly one.

- **Two clicks to offer one.** The quote editor's *Give them a choice* box is one sentence and a
  button until somebody uses it. Pressing it lays out **two** cards at once, because a choice needs
  two sides and starting with one is starting with half the thing you came to write. Each card takes
  a name, a price and a line on why they'd pick it.
- **They compose, they don't compete.** Line items still work and apply to **whichever option the
  customer picks** - the tear-out, the extra sidewalk. The customer's total is *the option they
  chose + every required item + the extras they said yes to*.
- **One recommendation, or none.** Tick *This is the one I'd recommend* on a card and the customer
  sees **What we'd pick** on it. Only one card can carry it - two recommendations is no
  recommendation - and the database enforces that with a partial unique index, not just the UI.
- **Nothing is preselected.** Not even the recommended one. **Approve** stays disabled until they
  have picked, and the page says which answer is still outstanding rather than greying out a button
  for reasons it keeps to itself.
- **The headline figure is the lead option.** A quote offering a choice has no single price, so
  `quote_amount` carries the recommended option (else the first) plus everything else while the
  quote is out - a figure for the board, never shown to the customer as *the* price. The moment they
  pick, it becomes what they actually bought, exactly as it does with line items.
- **A choice of one is refused.** A lone card is *saved* - it's somebody halfway through writing the
  second one, and losing that work to a rule nobody explained is worse than the rule - but it prices
  nothing, the customer is never shown it, and **Send** is refused until there's a second option.
  So is a card with no price: a $0 option beside a priced one reads as an unfinished quote, and it's
  the cheapest thing on the page.
- **Every card keeps its own answer.** The one they took is stamped `accepted` and every other one
  `declined`, so the record shows the *choice* and not just the winner. The crew's job page leads
  with it under **What they approved** - on a driveway quoted two ways, "approved, $8,500" doesn't
  say whether to bring concrete or asphalt - and so do the owner and crew texts.
- **Both places, both languages, and the phone.** The builder is on the CRM editor and the crew's
  `/job/<token>` page in English and Spanish, and *Approved over the phone?* asks **which option
  they went with** before it will record anything.
- Up to **4** options per quote. Locked to a read-only record once the customer has answered.

`supabase/archive/quote-packages.sql` (live) added the `quote_packages` table, its RLS scoped exactly like
`quote_options`, and the one-recommendation index. Without the table, quoting works
exactly as before - a missing table reads as "this quote offers no choice".

**"They said it's too much. Send them the asphalt price too."**
The choice above is written before the quote goes out. This is the same thing an hour later, when
the customer has rung back about a price they already have, and it needs to take about thirty
seconds on a phone in a driveway.

**Quotes sent → "Send them another option"** opens one modal that does the whole job:
- **The flat price becomes Option A**, pre-filled from the row with a name guessed off the job's
  service. It is guessed into an editable box, never written on the customer's behalf, because
  "Concrete Driveways" straight off a database column is not what anybody should be reading.
- **The new option** takes a name, its own price and a line on why they'd pick it. Its own price,
  not a discount off the first.
- **A preview of exactly what lands on their phone**, priced and lettered, which is the last moment
  anybody can notice that Option B has last week's number on it.
- **Sends it**, restamps the expiry (and the follow-up's wait, if the follow-up hasn't gone yet) so the
  customer's clock runs from the quote they are actually holding, and drops a new line in **Quotes sent** tagged with the
  option that was added rather than as a *Correction*. It was not a correction: nothing they were
  shown was wrong.
- The customer gets **its own text** - "we've added another option to your quote" - and not the
  correction wording, which would answer a complaint they never made. No price in it, same as every
  other customer message.

It is on the crew's `/job/<token>` and the office's CRM page, in both languages, and only while the
quote is live and unanswered. Approved, declined or closed out are different conversations and the
button stays off the card rather than failing when it is pressed. A quote that already offers a
choice skips the Option A step and simply gains another card, up to the same cap of 4.

**Every multi-line box on both job pages grows as you type.** The five quote sections, what an
option covers, internal notes, the finish note. `rows` is a minimum now rather than a fixed height,
so nothing is typed into a two-line slot that scrolls away from you on a phone - which was the
single most-used control in the app behaving like the least-used one.

**Quote visits: back to back, an hour apart, per contractor**
A visit used to be one of **five fixed slots** two hours apart, capped at **five
a day for the whole business**, and the cap was checked against whoever happened
to be the primary contractor. That is three separate ways of losing work: a crew
member with a free afternoon could not be booked into it, a busy one could be
booked on top of, and a day looked full to a customer while a second contractor
sat idle.

A visit is now **an hourly slot on one named contractor's day**. They run back to
back with **one hour between them**, and the only limits are that person's own
working window and the hour of clearance either side.

- **Whose calendar** is decided by the same routing that assigns the lead
  (`staff.service_types` → the primary contractor as a fallback), so the day the
  customer is shown is the day of the person who will actually drive out. The
  public form now passes its service to `/api/availability` for exactly this.
- **The hour of clearance is a distance, not a slot width.** A contractor who
  books an odd time from their job page - a 9:30 visit - blocks both the 9:00
  and the 10:00 slot, which a list of fixed slots could not express.
- **A booked work day still takes the whole day.** A pour is a crew, a truck and
  a day, so nothing else goes on that contractor's calendar that day.
- **Installs are unchanged: one per calendar day for the whole business.** Only
  visits stack.
- **The crew are not held to their own window** when they book a visit from the
  job page. The window decides what a *customer* is offered; fitting a visit
  around a real day is the thing a fixed window can't do.

**Working hours (CRM → Settings)**
Every person sets when they take visits: the **first** and **last** slot of the
day (default 8:00 AM to 4:00 PM, which is nine slots) and **which days of the
week** they take them. The panel shows the resulting slot list as you change it,
because two hour pickers and seven checkboxes don't tell anybody how many
appointments a day that adds up to.

Days default to **all seven**, not Monday-Friday. Customers could already book a
Saturday visit, and a migration that quietly cancels weekend availability for
every contractor at once is a policy change nobody asked for - so the preference
starts as "no restriction" and only narrows when somebody sets it.

**Scheduling conflict protection**
Every path that commits a date runs the same check before it writes:

| Path | Checked |
| --- | --- |
| Public quote form (`/api/quote`) | working day, slot exists, one hour clear |
| `confirmVisit` (job page + CRM) | one hour clear |
| `rescheduleVisit` (job page, CRM, calendar drag) | one hour clear |
| `setJobDate` → `confirmSchedule` | one install that day, contractor free |
| Reassigning a **dated** job (owner) | the new assignee is free that day/slot |

Staff screens name the customer already in the slot, which is what makes a clash
resolvable. The public form deliberately does not: that endpoint answers to
anyone, and "already with Jane Smith at 10am" hands a stranger a customer's name
and schedule.

There is **no unique index** behind the one-hour gap. It is a distance between
start times rather than a repeated value, so it isn't expressible as uniqueness,
and a 9:30 visit has to block two slots - which an index on
`(assigned_to, visit_date, visit_time)` would let straight through. Two things
narrow the race instead: the public form now writes `assigned_to` **with** the
row rather than patching it in a moment later, and every check above runs
server-side against live data rather than the browser's copy of it.

**Three bugs found auditing the accept-to-booked path**
1. **A duplicate approval put the price back up by $150.** Nothing stopped
   `recordCustomerResponse` running twice - a double tap, a retried request, a
   link open in two tabs. The second pass recomputed `quote_amount` from the
   line items while the $150 save credit was correctly guarded against being
   applied twice, so the customer's total went *up*, and the office got a second
   "QUOTE APPROVED" text about a job it already knew about. The same answer is
   now reported as the success it is with nothing written; a *different* answer
   is refused rather than quietly applied, because flipping an accepted quote to
   declined from a stale tab would strand a booked day and a crew already told
   to turn up.
2. **A lost job held its calendar day forever.** `qr_one_job_per_day` and
   `countJobsOn` both matched on `customer_response = 'accepted'` without
   excluding lost jobs, so a customer who accepted, got a date and then pulled
   out kept that day locked if the lead was dragged to Lost rather than having
   its appointment cancelled - with nothing on any screen explaining why the day
   was full. Both now exclude lost.
3. **Reassigning a dated job skipped every conflict check.** Every other path
   picks a date for a known person; this one picks a person for a known date,
   and nothing looked at the new assignee's calendar. It now runs the same
   checks a booking does, for the work day and the quote visit both.

**"Confirmed" now means what it says**
An accepted quote whose day the crew has confirmed reads as **Installation
scheduled**, in green, on the contractor's job page. It used to read "Customer
hasn't confirmed yet" in red until they answered the reminder link that goes out
*two days before the pour* - so a job both sides had agreed spent a fortnight
looking like it was falling through.

`confirmed_at` is still recorded when the customer answers that reminder; it just
isn't a warning any more. The pipeline card's **Confirmed / Not confirmed** pill
pair is gone with it: the column heading already says Scheduled, and worse,
"Not confirmed" meant something completely different on the crew's own job page,
where it sat on a slot a customer had merely *offered*. That one now reads **Not
booked yet**.

**Pipeline card pills**
A card that wears five pills is read as decoration and skimmed past. Three rules
keep the count down:
1. The date pill already says which kind of appointment it is (`Job Sep 12` /
   `Visit Sep 12`), so the **type** pill is dropped whenever a date is showing
   and the type is the in-person default. Online and From-plans stay - those
   change what you'd do next.
2. **Confirmed / Not confirmed** is gone (above).
3. **Viewed** and the **assignee** stay: nothing else on screen carries them.

A null `quote_type` is also labelled "In-person quote" rather than a vague
"Lead". Everything else in the system - `visitDateOf`, the calendar, the crew
reminders - reads null as in-person, because that is what every row predating the
column actually was. The card was the only place that disagreed, and it made a
row occupying a visit slot look like it wasn't one.

**Routing leads to contractors**
Each contractor has the job types they take (CRM → Crew → Edit details), keyed to the services in `quoteServiceOptions`. A new lead goes to the first active contractor who takes that service, falling back to the primary contractor in Settings when nothing claims it. Nothing ticked means no restriction, so routing is inert until an owner sets a rule.

**Job photos**
Customer uploads stay in `file_urls`. Staff photos are separate: `internal_urls` (site notes), `before_urls` and `after_urls`. A job cannot be marked complete without at least one before and one after photo - enforced in the `completeJob` server action, so it holds for the owner's CRM button as well as the crew's job page.

`supabase/archive/quote-detail.sql` (live) added all of the above (quote sections, `quote_expires_at`, the three photo columns, and `staff.service_types`).

**Google Calendar invites (optional)**
When a job is booked (customer accepts) or you assign a contractor to a dated job/visit, the app
creates an event on your Google Calendar and **invites the assigned contractor** (using the email
they were created with) and the customer (if we have their email). Re-running keeps the same event,
so assigning a contractor later still sends them the invite.

Setup (one-time):
1. `quote_requests.gcal_event_id` and the `app_integrations` table for the OAuth token are already live (from `supabase/archive/crm.sql`; do not re-run it).
2. In **Google Cloud Console** → create a project → **APIs & Services**:
   - Enable the **Google Calendar API**.
   - **OAuth consent screen**: External, add yourself as a test user (or publish).
   - **Credentials → Create OAuth client ID → Web application**. Add an **Authorized redirect URI** that matches `GOOGLE_REDIRECT_URI` below exactly.
3. Add these Vercel env vars:
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` - from the OAuth client.
   - `GOOGLE_REDIRECT_URI` - e.g. `https://crm.raleighconcrete.net/api/google/callback` (must be registered in step 2, exactly).
   - `GOOGLE_CALENDAR_TZ` *(optional)* - IANA zone for timed visit events (default `America/New_York`).
4. Redeploy, then go to **CRM → Calendar** and click **Connect Google Calendar** (owner only). The contractor's login email is the address that receives invites.

## Getting paid (Stripe Connect + cash)

`supabase/archive/payments.sql` (live) added the Stripe columns on `staff`, the fee
columns on `quote_requests`, the `quote_payments` ledger and `fee_settlements`.

**The one rule everything else follows:** money moves in one direction. The
customer pays the **contractor**, and the contractor pays the office its
percentage out of that. The office never holds a customer's money and never owes
a contractor anything, so every balance in the system is something owed *to* the
office and never the other way round.

**Direct charges.** Every card payment is created on the contractor's own
connected account (`Stripe-Account: acct_…`), so they are the merchant of record:
their balance, their card fees, their 1099-K. Only the office's cut moves, as a
Stripe `application_fee_amount`. Leave that header off and the money lands in the
platform account instead, which is the exact thing this design exists to avoid.

**The fee.** 15% of the job total for a contractor's first three *paid* jobs,
10% after. The rate is frozen onto the job the first time money actually moves
(`ensureFeeOnJob`) and never recalculated, so crossing the threshold mid-job
can't reprice work that was already agreed. The **total** is re-derived against
the job's current price, so a job that grows tops the office up.

Card payments carry as much of the fee as they can (`applicationFeeFor`), capped
one cent below the charge because Stripe rejects a fee equal to the payment. On a
normal job the whole fee comes out of the deposit and the final payment is
entirely the contractor's. Cash collects nothing, so the fee stays owed and shows
up on the cash board until they Zelle or Venmo it over.

What a contractor owes *today* is bounded by what the customer has actually
handed them (`feeDueNowCents`): a $500 cash deposit on a $10,000 job makes $500
due, not $1,500. The rest becomes due as the balance comes in.

**Quotes sent, all time.** The one figure on the cash board that is a count
rather than a sum, and the only one immune to the row ceilings the page warns
about: it is a `count=exact` in the database, so "all time" means all time
rather than "as much of it as this page loads".

It counts **one per customer, not one per text**. A correction and an added
option both re-send the same row rather than making a second one, so a customer
who was quoted three times counts once. That is deliberately not what the job
pages' own **Quotes sent** list shows, which counts versions - two numbers with
the same name that disagree is how somebody stops trusting both, so the card
says which it is underneath. A retracted quote drops back out, because
`wipeQuote` clears `quote_sent_at` and the customer is no longer holding a
price. Test leads are excluded, and follow the page's own show/hide switch like
every other figure on it. A failed read shows a dash, never a zero.

**Where each person meets it**

| Who | Where | What they can do |
| --- | --- | --- |
| Customer | `/q/<token>` at the moment they approve | Pay the 50% deposit by card, or approve and pay the crew directly |
| Customer | `/pay/<token>` | Deposit, balance, or part of it. Same link for the life of the job |
| Crew | `/job/<token>` → Money on this job | Text a card link, or record cash / check / Zelle / Venmo |
| Office | `/crm/quotes/<id>` → Money on this job | Same two, plus refunds |
| Owner | `/crm/money` | Everything collected, what each contractor owes, who still owes you |

The card-or-cash choice is put to the customer at the point of highest intent -
the approval itself - and never as a separate step later. Both answers approve
the quote; only the route afterwards differs.

**Cash counts immediately.** No approval queue: the crew records what they were
handed and you get a text within seconds saying how much, from whom, what is left
to collect and what they now owe you. A queue would only mean the balance on
screen is wrong for a day.

**Setup**

1. Vercel env: `STRIPE_PRIV_KEY` (secret key), `STRIPE_WEBHOOK_SEC` (signing
   secret). `STRIPE_PUB_KEY` is not used - checkout is a server-side redirect to
   Stripe's hosted page, so no publishable key ever reaches the browser.
2. Stripe → **Developers → Event destinations** → endpoint
   `https://www.raleighconcrete.net/api/stripe/webhook`, with **Events from:
   Connected accounts**. This is not optional: direct charges belong to the
   connected account, so with the default "Your account" scope you receive
   **zero** `checkout.session.completed` events and every payment silently stays
   unpaid. Subscribe to `checkout.session.completed`, `charge.refunded` and
   `account.updated`.
3. Per contractor: create an **Express** account in the Stripe Dashboard, send
   them the onboarding link, then paste the `acct_…` into CRM → Crew → Gets paid.
   Account settings: country **United States**, Stripe fees paid by **the
   connected account**, negative balance liability **your platform**,
   capabilities **card_payments** + **transfers**, MCC **1771 (Concrete Work
   Services)**, payouts **daily automatic**.

The endpoint lives at `/api/stripe/webhook`, not under `/crm`, because the CRM
middleware redirects any cookie-less request to the login page - Stripe sends no
cookies, so an endpoint under `/crm` would answer every delivery with a 307.

**Belt and braces.** The webhook is the primary path, but the customer lands back
on `/pay/<token>?done=cs_…` within a second of paying and the two race, so that
page asks Stripe directly (`reconcileCheckout`) and settles up if the webhook
hasn't yet. Both paths use the same conditional update, so whichever arrives
second finds nothing to do. It also means a misconfigured endpoint degrades to
"a beat slower" rather than "nothing is ever marked paid".

**Affirm** is not hard-coded anywhere: `payment_method_types` is deliberately
left off the Checkout Session, so each contractor's checkout offers whatever
their own account has enabled. Apply for it on one account and it appears with no
deploy. Worth knowing first - Affirm's prohibited list names "home improvement
services, including contractors and special trade contractors", MCC 1771 is
*Restricted*, it costs 6% + 30¢ (which the contractor bears under direct
charges), and platforms don't qualify for the 0% APR plans.

**Refunds** always pass `refund_application_fee`. Without it Stripe returns the
customer's money out of the contractor's balance while the platform keeps its
cut, so a refunded job would cost the crew the full amount *plus* the fee.

**The ledger is append-only.** `supabase/archive/payments.sql` grants no `delete` on
`quote_payments`. A payment that turns out to be wrong is refunded or corrected,
never erased - it is the record the office and the contractor settle up from.

**And the ledger is not writable after the fact** (`supabase/archive/least-privilege.sql`).
A contractor does not only reach the database through the CRM: the project URL
and the anon key both ship in the browser, and they know their own password, so
they can get an access token and talk to PostgREST directly. Whatever RLS allows
is what they can do, whatever the screens offer. Read that way, two grants were
doing far more than the app ever asked of them - a table-wide `update` on
`quote_requests` reaches `fee_rate`, and `quote_payments` granted an `update` the
app never uses - and either one is a contractor setting what they owe the office
to zero. So:

- **The fee columns are the office's.** A trigger refuses a non-owner write to
  `fee_rate`, `fee_total_cents`, `is_test` or `archived_at`. The service role is
  exempt, because that is the key the server's own code holds and it has already
  decided who is asking.
- **A staff insert on the ledger can only say one thing:** money the crew were
  handed. Never `card`, no fee attached, already paid, and `recorded_by` is you.
  Card payments are Stripe's word and are written by the webhook with the
  service role, which does not consult that policy at all.
- **Two people cannot collect the same balance twice.** `recordManualPayment`
  reads the ledger, checks the amount, then inserts - three steps a second
  person can slip between. The same check now exists as one statement in the
  database, where it cannot be raced. Insert-only and signed-in-only: a webhook
  recording money that has *already* moved is never refused, because refusing it
  would not un-charge the customer, only lose the record of it.

Tokens are deliberately left writable (whoever holds a job may rotate its links)
and so are `status` and `paid_at` (the crew move their own cards, and a job
marked paid with no payment behind it already shows up on the cash board's
"check these rows").

## Documents

**Writing a customer agreement.** On a job's documents page, **Write the agreement** drafts it from the job:
customer, contractor (name, license #, phone, how they take payment), the five quote sections plus the lines
the customer bought, and the price, deposit and balance (Estimated Duration is written in the editor). Every section is a box you can
edit; optional terms (repair limitations with initials, insurance, limitation of liability) are switches; any
section edited away from the quote or the standard wording is flagged, with a button to put it back. Money comes
from the job only, and the server re-applies the job's figures on every save; change it with the quote or a
change order, then **Refresh from the job** (typed names and numbers and edited sections are kept; blanks are
filled). Saving is refused while a change order is waiting, or if someone saved a newer version meanwhile.
On a wide screen a live preview sits beside the form.
**Save version** keeps an exact, numbered copy (who, when, an optional note, and a SHA-256 fingerprint of the
document) that can never be changed; **Versions** lists them all, opens any one, compares any two word by word,
or restores an old one as the newest. The owner and the job's contractor can edit; the template's standard
wording lives in `src/lib/crm/agreement-doc.ts` (`AGREEMENT_TEMPLATE_VERSION`).

**CRM → Documents** (`/crm/documents`) is the one place for a job's paperwork. **By job** lists every job
with an agreement or a receipt, newest activity first, with the agreement's status and the receipts
received; each opens the job's documents page, where the agreement and receipts are managed. **Receipts**
is the year's book with the CSV. **Contractor agreements** holds onboarding agreements. Job pages show a
single **Documents** line linking there instead of their own sections. The old `/crm/agreements` and
`/crm/money/receipts` links redirect here. RLS scopes everything: a contractor sees their own jobs and
their own agreement.

**Signing (DocuSeal).** On a saved agreement with nothing missing, **Send vN for signing** sends that exact
saved version to DocuSeal (its stored HTML, never re-rendered; the version id and SHA-256 ride along) and freezes
it: no version can be saved while it is out, enforced by the database. The contractor signs first, embedded on
the job's documents page (texted a link if someone else pressed Send). Once they have, the customer is texted
`/sign/<token>` (quiet hours apply) and signs on that page; before the contractor signs, the page only says it's
not their turn yet. When the customer signs, the signed PDF and DocuSeal's audit log are copied into the private
agreements bucket (DocuSeal's links expire in about 40 minutes; a missed copy is fetched again on the next visit
to the job's documents page), the owner is texted once, and the customer can download their copy from the same
link. Declined or expired: the owner is texted once and it can be edited and sent again. **Cancel signing**
archives the DocuSeal submission and makes it editable (old links then say they're no longer active). DocuSeal
also emails the signers in order (`order: "preserved"`): only the contractor at first, then the customer
automatically once the contractor has signed; a signer with no email on file just gets the text. The signing links live in `agreement_signing`, which only the server reads:
the contractor who was sent it sees only their own link, and only the owner sees the customer's (to resend it).
A missed webhook is caught up from DocuSeal the next time the job's documents page or the customer's link is
opened.

Setup, in Vercel environment variables (never in the repo): `DOCUSEAL_API_KEY` (the test-mode key until counsel
signs off), `DOCUSEAL_WEBHOOK_SECRET` (the `whsec_...` value) and optionally `DOCUSEAL_API_URL` (default
`https://api.docuseal.com`). In DocuSeal, add the webhook `https://raleighconcrete.net/api/docuseal/webhook` for the
form and submission events, and turn on "enforce signing order" as a second guard. Every webhook is verified
(`X-Docuseal-Signature`, 5-minute window), recorded in `document_events`, and marked processed only once acted
on, so a retry after a failure is acted on again and a retry after success is not.

**Agreement templates.** **Documents → Templates** (owner only) holds the wording agreements start from. It
starts with **Standard Work Agreement** (the Drive master) and **Repair Agreement** (the Drive repair agreement:
repair limitations initialed item by item, insurance, limitation of liability, no warranty section, prices
including tax). The owner can create a template (blank or a copy of another), **Copy** one to make a variant,
edit its sections (title, text, "customer initials each bullet", optional and on-by-default switches, different
wording when the price includes tax, order), and **Archive** or **Restore** it. Every save is a numbered version
that is never changed, with view, compare and restore like an agreement. **Write the agreement** on a job asks
which active template to start from (repair jobs default to Repair). An agreement keeps a copy of the template
version it was drafted from, so editing or archiving a template never changes an agreement already written, sent
or signed; when an agreement is saved, the server re-reads it against its stored template version, never the
browser's copy. **Start over from a template** sets a draft (or a declined or expired agreement) aside, kept
with its history under **Earlier agreements**, and drafts a new one. Templates live in `document_templates` and
`document_template_versions` (written only by the server; the seeds come from `src/lib/crm/template-seeds.ts`
via `node scripts/template-seed-sql.ts`).

## Receipts

Every customer payment gets a numbered receipt the moment it counts, kept for good, for the contractor's and the owner's books (and taxes). The customer pays the **contractor**, so a receipt names the contractor as the one paid and says Raleigh Concrete Group only arranged the job.

**When one is issued.** A recorded cash, check, Zelle, Venmo or other payment (job page, crew page, or "they already paid" on a phone-agreed change order): when it saves. A card payment: when Stripe confirms it (the webhook or the customer's return page, whichever is first; the other finds it issued). Pending checkouts and voided rows never get one.

**Who gets a copy.** The contractor who was paid, by text with a link (not when that person is an owner). The owner: the "payment recorded" text carries the link; card payments send a separate receipt text. The customer: only when **Text the customer a receipt** is ticked (it is by default, on every form that records a payment; card payments always send it). The customer's text never has the amount in it, only the link, like every other customer text, and quiet hours hold it until 8am.

**What's on it**, frozen when it's issued: amount, method, when it was paid and issued (Eastern, zone named), the customer, the job's service and address, who was paid (the contractor's **Business name** and **Business address** from Contractors → Edit details, else their name; with nobody assigned, whoever recorded it), who recorded it, and the job total, paid to date and balance right after it. Later edits to the job, the customer or the contractor never change a receipt already given. The staff's internal payment note is not printed; it is in the export.

**Never edited, never deleted.** A corrected payment voids its receipt (stamped VOID with the date and why) and issues a new one that says what it replaces; a voided payment voids its receipt and nothing replaces it. The database enforces this for every role (`guard_payment_receipt()`), and numbers come from `issue_payment_receipt()` only: 1, 2, 3... with no gaps, one live receipt per payment.

**Where they are.** `/r/<token>` is the receipt (the token is the key, like a quote link), with Print and Download PDF. Each job's receipts are on its page in **Documents** (`/crm/documents/<job>`), which the job pages link to in one line; the owner's also lists paid payments with no receipt (recorded before receipts existed, or one that failed to issue) with an **Issue receipt** button that texts nobody, and the owner's job page flags them on that line. **Documents → Receipts** lists a year's receipts (owner: all; contractor: theirs) with totals, and **Download CSV** for an accountant: every receipt in number order, voids included and marked, practice leads left out unless shown. Whether a receipt is practice goes by its **job's current** practice setting, the same as the Money page, not the copy frozen on the receipt: a job marked practice after it was paid drops out of the totals and the CSV, and one un-marked comes back in. The receipt itself still reads as it was issued.

Payments recorded before receipts started have none unless issued by hand. Refunds of card payments do not change or void the receipt.

## Database (Supabase)

The database's state is written down in the repo, not remembered:

| Where | What |
| --- | --- |
| `supabase/migrations/` | Every change since 2026-10-17, one file each, named `<version>_<name>.sql` with the version it has in the live `supabase_migrations.schema_migrations`. |
| `supabase/migrations/undo/` | The undo for each migration. Stage 1: `undo/20261017221826_stage1_price_lockdown.undo.sql`. Stage 3: `undo/20261017222017_stage3_hardening.undo.sql`. Undo newest first (stage 3 before stage 1). |
| `supabase/migrations/verify/` | Checks for a migration. `verify/20261017221826_stage1_price_lockdown.verify.sql` tests the stage 1 guard and ends in `ROLLBACK`. |
| `supabase/schema.sql` | The whole live public schema (tables, indexes, RLS, policies, functions, triggers, grants), generated from the catalog. **Reference only, do not run.** |
| `supabase/bootstrap.sql` | Builds that same schema, plus the storage buckets, on a **new, empty** Supabase project (e.g. a dev copy). Paste it into the SQL Editor and run it once; the comments at its top and bottom cover the rest (env vars, making yourself owner). No data. Never run it on production. |
| `supabase/snapshots/` | What the live database looked like just before stage 1 and stage 3. |
| `supabase/queries/` | Ops queries, not schema changes: `audit.sql` (read-only health check), `money-audit.sql` (fixes are opt-in, `where false`), `queue-backlog.sql`. |
| `supabase/archive/` | The 33 SQL Editor files the database was built from before migrations were tracked. All live. **Never re-run them**: several would undo later changes. Its README gives the order they ran in and which ones are destructive. |

**Making a database change from now on**

1. Add one file to `supabase/migrations/` named `<UTC timestamp>_<what_it_does>.sql`,
   e.g. `20261102153000_add_job_notes.sql`, plus its undo in
   `supabase/migrations/undo/` with the same prefix. Do not wrap it in
   `begin`/`commit`: the migration runner runs it as one transaction.
2. Apply it with the Supabase migration tool (`supabase db push`, or
   `apply_migration` with the same name), so it gets a row in
   `supabase_migrations.schema_migrations`. If it goes in through the SQL Editor
   instead, rename the file to the version that row ends up with, or record one.
   Note: the CLI will also see eight older versions in that table
   (2026-06-11 to 2026-10-17) that have no file here; their SQL is in
   `supabase/archive/` (listed in its README).
3. Regenerate `supabase/schema.sql` from the live catalog (the queries are named
   in its header), make the same change in `supabase/bootstrap.sql`, and commit
   both with the migration.
4. New functions in `public` only get `EXECUTE` for `postgres`: grant
   `service_role` (and `authenticated`, if RLS calls it) explicitly.

## Deploy to Vercel
This is a standard Next.js app - Vercel builds it in the cloud (no local build needed).

**Option A - GitHub → Vercel (no npm on your machine):**
1. Push this folder to a GitHub repo.
2. Vercel → Add New → Project → import the repo → Root Directory: `website` → deploy.

**Option B - Vercel CLI:**
```bash
npx vercel        # first run: log in, link project
npx vercel --prod # production deploy
```

## Run locally (optional, requires install)
```bash
npm install
npm run dev   # http://localhost:3000
```

## Checks
```bash
npm run typecheck   # tsc --noEmit
npm test            # the fee engine's own suite
```

Both run on every push (`.github/workflows/ci.yml`).

`npm test` is Node's own runner - no test framework, no new dependencies, in
keeping with the rest of the repo. It needs **Node 22+**, which strips the
TypeScript types natively, so the suite runs against `src/lib/crm/fees.ts`
with nothing installed to compile it.

Only the fee engine is covered, and deliberately so rather than as a first
instalment of "tests everywhere". `fees.ts` is pure - no network, no database -
it is read by the customer's payment page, the crew's job page and the cash
board, and it decides what people are actually paid. A mistake in there does
not throw; it quietly bills the wrong number, and the first anybody hears of it
is a contractor disputing a figure. Everything else in this app fails loudly
enough to be found another way.

The suite is written to be read as documentation of the rules: the $10,000 job
with a $500 cash deposit owing $500 of fee today rather than $1,500, the
application fee capped one cent below the payment carrying it, a pending
checkout reserving the fee it already carries. If you change one of those
rules, the test that fails tells you which promise you just broke.
