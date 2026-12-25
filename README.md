DOAI Call Assistant — multi-tenant CRM for voice (our own phone receptionist), WhatsApp, and embeddable website chatbots.

## Local development

Requires [Docker Desktop](https://www.docker.com/products/docker-desktop/) and Node.js 22+.

```bash
# First time setup
cp .env.local.example .env.local   # fills in DATABASE_URL + dev auth bypass
npm install
npm run db:up                       # starts Postgres in Docker
npm run dev:setup                   # pushes schema + seeds sample data

# Every time after that
npm run db:up                       # if not already running
npm run dev                         # http://localhost:4500
```

With `DEV_BYPASS_AUTH=1` in `.env.local` (set by the example), you are auto-signed-in as the seeded super-admin and can navigate everything without a real session. `next dev` only: a production build (`next build` / `next start`) ignores both bypass variables, so they can never open up the live CRM.

Reset the local DB and re-seed:
```bash
npm run dev:reset
```

## Tech stack

- Next.js 16 + React 19
- Prisma 7 + PostgreSQL
- NextAuth v5 (Credentials + JWT sessions)
- Tailwind 4 + shadcn/ui

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deployment

### Host topology

Production is **netcup**. It is not Vercel, and it is no longer Hetzner.

| | Host | Role |
|---|---|---|
| **Production** | `v2202609416356518198.megasrv.de` (89.58.45.110) | The live app. All deploys go here. |
| **Hetzner (retired)** | `178.104.49.71`, hostname `doai-vps`, ssh alias `kaia-vps` | Stale copy at `/home/kaia/doai/call-assistant`. Serves nothing anyone should be looking at. |

Both boxes still exist and both still have a checkout of this repo, which is
the trap: a deploy aimed at the wrong one succeeds quietly and changes nothing
users can see. The deploy workflow therefore names its target host in plain
text rather than reading it from a repository secret — see
`.github/workflows/deploy-netcup.yml`.

On netcup:

- **Path** — `/home/deploy/call-assistant`, owned by the `deploy` user
- **Service** — systemd unit `call-assistant.service`, running as `deploy`,
  `ExecStart=/usr/bin/npm start`, listening on port 3000
- **Public URL** — <https://app.getkikai.com> (Let's Encrypt). The old
  <https://89-58-45-110.nip.io> name is still served, because links already
  sent (rebooking texts, invites) and chat or booking embeds already pasted
  into salons' websites use it: keep it in the Caddyfile.
- **Web server** — Caddy, in front of the app on port 3000 (responses say
  `Via: 1.1 Caddy`). It fetches and renews HTTPS certificates itself.
- **`AUTH_URL`** in the box's `.env` must be `https://app.getkikai.com`. Every
  link the app sends out (invites, password resets, rebooking texts, phone
  alerts) is built from it, whichever name the request came in on.
- **Not this app** — `getkikai.com` / `www.getkikai.com` is the marketing
  site, hosted elsewhere.
- **Salons' pages** — `book.getkikai.com/<slug>`, the same app on a second
  name (see "Online booking and the salon's website" below). Setting it up:
  1. DNS: an `A` record `book.getkikai.com → 89.58.45.110`.
  2. Caddyfile on the box, beside the `app.getkikai.com` block:

     ```caddy
     book.getkikai.com {
         reverse_proxy 127.0.0.1:3000
     }
     ```

     then `systemctl reload caddy`. Caddy gets the certificate on the first
     request; it needs the DNS record in place first.
  3. `.env` on the box: `BOOKING_URL=https://book.getkikai.com`, then
     `systemctl restart call-assistant`. Until this is set the app answers
     the name as if it were the CRM, so do it before telling anyone the
     address. Check with `curl -I https://book.getkikai.com/<a salon's slug>`.

  Each salon then gets its own address, `<slug>.getkikai.com`, with
  `book.getkikai.com/<slug>` and `app.getkikai.com/s/<slug>` redirecting
  there. `book.getkikai.com` stays up: it serves `book.js` and the booking
  embeds already pasted into salons' websites, and the redirects for links
  already printed. Setting it up:
  1. DNS: a wildcard `A` record `*.getkikai.com → 89.58.45.110`. Records
     that already exist (`app`, `book`, `www`, the bare domain) win over the
     wildcard, so the marketing site is untouched.
  2. Caddyfile: Caddy fetches each salon's certificate the first time its
     address is visited, after asking the app whether it is a real salon
     (`/api/salon-tls`, which answers only requests from the box itself), so
     nobody can make it request certificates for made-up names. Add the `on_demand_tls` lines to the global options block
     at the top of the file (create the block if there is none), and the
     `*.getkikai.com` site beside the others:

     ```caddy
     {
         on_demand_tls {
             ask http://127.0.0.1:3000/api/salon-tls
         }
     }

     *.getkikai.com {
         tls {
             on_demand
         }
         reverse_proxy 127.0.0.1:3000
     }
     ```

     then `systemctl reload caddy`. The `app.` and `book.` blocks are more
     specific, so they keep their own certificates.
  3. `.env` on the box: `SALON_DOMAIN=getkikai.com`. It is baked in at build
     time (`BUILD_ENV_KEYS`), so redeploy from the Actions tab rather than
     only restarting. Check with `curl -I https://<a salon's slug>.getkikai.com`:
     the first request takes a few seconds while the certificate is fetched.

  Some names are never a salon's (`app`, `book`, `www`, `mail`, `demo`…:
  `RESERVED_SUBDOMAINS` in `src/lib/booking-host.ts`). Admin refuses them as
  a new salon's slug; a salon that already has one keeps its page on
  `book.getkikai.com/<slug>`.
- **Salons' photos** — the cover, work and team photos on salons' own
  pages (Settings › Website & booking and Settings › Team, `src/lib/photos/`) live in a Cloudflare R2
  bucket, never on the box: they would fill its disk, and a move to a new
  box would lose them. Uploads come through the app, which checks each
  photo, turns it the right way up, strips its metadata (a phone writes
  where it was taken), cuts it to its kind's shape where the owner framed it
  (`src/lib/photos/shape.ts`) and saves WebP copies at a few widths. An uncut
  copy (at most 3000 px, metadata stripped too) is kept in a folder of its
  own so the photo can be framed again; only Settings is given its address.
  The original is never kept. Until this is set up, Settings says photos can't be added
  yet and the pages show none. Setting it up:
  1. Cloudflare dashboard → R2 → Create bucket, e.g. `kikai-photos`
     (location: Europe).
  2. The bucket → Settings → Custom Domains → connect `photos.getkikai.com`.
     That needs `getkikai.com`'s DNS on Cloudflare; Cloudflare then caches
     every photo, and R2 charges nothing for serving them. (The bucket's
     `r2.dev` address works for a test, but it is rate-limited: not for
     salons' pages.)
  3. R2 → Manage API tokens → Create token: "Object Read & Write", for this
     bucket only. Note the Access Key ID, the Secret Access Key, and your
     account ID (on the R2 overview page).
  4. `.env` on the box:

     ```
     R2_ACCOUNT_ID=...
     R2_ACCESS_KEY_ID=...
     R2_SECRET_ACCESS_KEY=...
     R2_BUCKET=kikai-photos
     PHOTOS_PUBLIC_URL=https://photos.getkikai.com
     ```

     then `systemctl restart call-assistant`. They are read when a photo is
     added or shown, so no rebuild is needed.

  A salon deleted (Admin's Delete, or the paused-salon purge) has its whole
  folder in the bucket (`salons/<organisation id>/`) removed straight after,
  which is why the token needs to list as well as read and write. If that
  fails the salon is still deleted; the error is logged (and, for the purge,
  in its report), and the files are left unused.

  Removing a photo removes its files.
- **SSH** — as `root`, with the key at `~/.ssh/netcup-ca`

Note that SSH login is `root` while the checkout belongs to `deploy`. Every
command that touches the working tree runs under `sudo -u deploy`, so that root
never leaves files in `node_modules/` or `.next/` that the service user cannot
replace on the next deploy.

**Stale DNS:** `call.doaisystems.co.uk` still points at the retired Hetzner
box. It should be repointed at netcup or retired outright; until then, treat
any traffic or screenshot from that hostname as showing old code.

### The pipeline

`.github/workflows/deploy-netcup.yml` runs on every push to `master`, and can
be started by hand from the Actions tab. It checks on the runner first
(typecheck, lint, `npm test`), then **builds the app on the runner** and copies
the build (`.next`, without its cache) to the box. On the box it checks out
exactly the commit that was built, runs `npm ci` if the lockfile changed,
regenerates the Prisma client, syncs the schema, unpacks the build beside the
live one, switches to it and restarts the unit. Deploys are serialised, and a
restart that does not leave the unit active fails the run.

It needs one repository secret:

| Secret | Value |
|---|---|
| `NETCUP_SSH_KEY` | The private half of `~/.ssh/netcup-ca`, whole file including the header and footer lines |

Everything else the deploy needs — `DATABASE_URL` above all — is read on the
box from `.env.local` (or `.env`) in the app directory, which is also where
Next and `prisma.config.ts` look. The production database URL is deliberately
not duplicated into GitHub.

**The box never builds.** It used to, and on a 3.8GB box running Postgres,
the live app and the voice server it stopped fitting: in November 2026 one
deploy was killed for memory and the next froze until the 30-minute limit,
with the live site slow while they ran. The settings the build bakes in
(`NEXT_PUBLIC_*`, `RECEPTIONIST_VOICE_URL` for the security headers,
`BOOKING_URL`, `SALON_DOMAIN`, `AUTH_URL`, and Sentry's `SENTRY_ORG`, `SENTRY_PROJECT`,
`SENTRY_AUTH_TOKEN` for source maps) are read from the box's `.env` and
`.env.local` over SSH during the run (`BUILD_ENV_KEYS` in the workflow), so
the box stays the one place they are set; they are masked in the log and
never uploaded. Change one of them on the box and redeploy (the Actions
tab's "Run workflow") for the build to pick it up.

The previous build is kept as `.next-previous` until the next deploy. To roll
back by hand: `cd /home/deploy/call-assistant && sudo -u deploy bash -c 'mv .next .next-bad && mv .next-previous .next' && systemctl restart call-assistant.service`
(and `git reset --hard` to the commit before, so code and build match).

### Schema changes

There are no Prisma migration files; the schema is applied with
`prisma db push`. The deploy guards that push by first asking
`prisma migrate diff` what SQL is pending and refusing to continue if it drops
a table or column, re-tightens a `NOT NULL`, changes a column type, or
truncates. Purely additive changes go through automatically.

So an added column, a relaxed `NOT NULL` or a new unique constraint needs
nothing from you. Anything destructive stops the deploy and prints the SQL, and
is meant to be applied deliberately — usually as a two-commit dance: ship code
that stops reading the column, then drop it.

For Prisma, "stops reading" means marking the field `@ignore`, not deleting it:
the client stops selecting the column (it otherwise selects every column, so
dropping it under a live build breaks every query on that table), while the
schema still matches the database and the deploy goes through. Then drop the
column by hand on the box, and delete the field in a later commit.

A new column that existing rows need filling in goes in
`scripts/post-deploy.ts`, which the deploy runs after the restart. Everything
in it must be idempotent: it runs on every deploy, and after the first it
should find nothing left to do.

#### Nail technicians by id

Each technician is a `Technician` row (`src/lib/technicians.ts`), and
bookings, blocked time, callbacks and rebook texts point at her by
`technicianId`, so renaming her in Settings moves everything with her and
removing her archives her with her history. The deploy that adds the table
leaves `technicianId` nullable: `post-deploy.ts` gives every salon's team its
ids and links every existing row ("Nail technicians by id: … rows linked"),
and until a row is linked, matching falls back to its name.

The `Technician` row is her whole record: role, contact details (her
mobile is for the team only, never shown to clients), calendar, working
days, her own hours if she keeps them (`ownHours`, start and finish by
weekday; bookings go in only where they and the salon's hours overlap), order
on the team, whether she takes bookings, and (once linked) her login. Which services she does is by service id
(`doesAllServices` and `ca_technician_services`: see "The price list:
services and categories"). Settings writes the rows, and the booking engine and
Settings read them (`loadTeam`); `teamMembers` in the settings is kept as a
copy, written in the same transaction, for the screens that still read it. A
salon the backfill could not do is named in the deploy log ("NOT done for
…"); the others still go, and its rows keep matching by name until a later
deploy gets it.

Once a deploy has reported the backfill, check nothing is left, then make the
id required on bookings, by hand on the box (blocked time for the whole salon
and callbacks for "Team" stay without one, on purpose):

```sql
SELECT count(*) FROM ca_appointments WHERE "technicianId" IS NULL;  -- expect 0
ALTER TABLE ca_appointments ALTER COLUMN "technicianId" SET NOT NULL;
```

and in a later commit change `technicianId String?` on `Appointment` to
`String` in `prisma/schema.prisma`.

#### Retiring the JSON price list

The price list is its tables (`ca_services`, `ca_service_categories`; see
"The price list: services and categories"). Five columns that held it before
are `@ignore` in the schema, so the app neither reads nor writes them:
`ca_organization_settings.services`, `.menu` and `.onlineHiddenServices`,
`ca_technicians.services` and `ca_site_photos."serviceGroup"`. The
post-deploy backfill ("Services into tables: …") still reads them by SQL to
move any salon not yet moved (`servicesMigratedAt` null), and links bookings,
photos and rebooking texts by id; a salon it could not do is named in the log.

Once a deploy has reported the backfill, check nothing is left to move, then
drop the columns by hand on the box:

```sql
SELECT count(*) FROM ca_organization_settings WHERE "servicesMigratedAt" IS NULL;  -- expect 0
SELECT count(*) FROM ca_site_photos WHERE "serviceGroup" IS NOT NULL AND "categoryId" IS NULL;  -- photos whose group matched no category: their tag is lost
ALTER TABLE ca_organization_settings DROP COLUMN services, DROP COLUMN menu, DROP COLUMN "onlineHiddenServices";
ALTER TABLE ca_technicians DROP COLUMN services;
ALTER TABLE ca_site_photos DROP COLUMN "serviceGroup";
```

The backfill checks the columns are there before reading them, so it keeps
working once they are gone. In a later commit, delete the five `@ignore`
fields from `prisma/schema.prisma`.

One sharp edge worth knowing: adding a unique constraint over rows that already
violate it fails when Postgres builds the index. That is a safe failure — the
schema and the data are left as they were — but the deploy stops, and the
duplicates have to be resolved on the box before it will go through.

### Plans and billing

Every salon has the **base plan**, always on: the diary, clients, booking
from the desk, sales, and its own website with online booking. Nothing
switches those off. The AI tools are **add-ons**, each with its own price:
the phone receptionist, AI chat replies (WhatsApp, Instagram, Messenger,
website chat), booking by message (needs chat replies) and rebooking texts
(need booking by message). The rules are all in `src/lib/plan.ts`.

**Price**: £9 a month, the owner included, plus £5 for every other person on
the team, whether they sign in, take bookings or neither (each person
counted once: team members, and logins not on the team; an unlinked team
entry with a login's email or name is that login, so an owner who adds
themselves to the team is not charged for themselves). Kikai is not
VAT registered, so prices carry no VAT and nothing mentions it. Kikai changes them, and sets each add-on's price, under Admin →
Prices; an add-on with no price is "coming soon". A changed price is for
salons that subscribe from then on: those already paying keep the price
they joined on.

**States** (`Organization.billingStatus`):

| State | Means | What works |
| --- | --- | --- |
| `free` | Not billed (salons from before billing, Kikai's own, or ticked "Not billed" when made) | Everything it is set up for |
| `trialing` | The 14-day free trial, from the owner's first sign-in | Base plan; add-ons once a card is on file |
| `active` | Paying | Base plan and its add-ons |
| `past_due` | A payment failed and Stripe is retrying | The same, with a warning |
| `restricted` | The trial ended with no card, Stripe gave up, or the owner cancelled and the paid month ran out | Bookings stay: seeing them, checking out, cancelling and notes, adding clients and blocking out time. The website stays up and still takes online bookings. No new or moved bookings from the desk or the assistant, no new team members or logins, no settings changes, no add-ons |

A trial with no card turns restricted by itself at its end; nothing runs at
midnight. Its owner is emailed three days before and the day before
(`src/lib/plan-emails.ts`, by the reminders timer through
`/api/cron/trial-reminders`; Stripe's own trial emails only reach salons
with a card). Super-admins viewing a salon are never refused. The owner sees all
this in **Settings → Plan & billing**, and a banner on every page in the
trial's last three days, after a failed payment and while restricted.

The old plan tier (starter, pro, custom) is gone, and so is the "premium
chat" switch that briefly replaced it: every chat (website, WhatsApp,
Instagram) answers on Haiku 5.5 (`CHAT_MODEL` in `src/lib/claude.ts`; there
is no setting) and every chat widget shows "Powered by Kikai".

Two AI features stay free on the base plan, by choice: the staff's
assistant, typed, and reading a price list from a photo or file. Talking to
the assistant (its microphone, and replies read aloud) needs at least one
AI add-on working (`assistantVoiceOn` in `src/lib/plan.ts`); salons not
billed have it as before. The `planTier` and `premiumChat` columns on
`ca_organizations`, and `chatModel` and `hideBranding` on the website chat
table, are no longer read: drop them by hand, then delete the fields.

**Cancelling** is the owner's own: "Cancel my plan" on Plan & billing (or
Stripe's billing page). The plan carries on to the end of the month (or the
trial) already paid for, with no further charge, then ends and the salon is
paused as above. Until then the page says when it ends, with "Keep my
plan" to undo it. Adding a card again later starts a new subscription,
charged at once.

**Wiping paused salons** (`src/lib/purge.ts`). A salon that stays paused
and that nobody uses is wiped once the database grows past
`PURGE_WHEN_DB_OVER_GB` (in `.env`, e.g. `PURGE_WHEN_DB_OVER_GB=20`; unset,
nothing is ever wiped). "Nobody uses" means no sign-in or page opened by
its own people for 90 days (Kikai viewing it does not count), no bookings
made in that time (its website stays open while paused) and none to come.
On each run of the reminders timer (twice a day), least recently used
first, at most five of each:

- the owner is emailed that the salon will be deleted in 14 days unless
  they sign in or add a card (either withdraws it). A warning counts only
  if an email reached an owner: with email not set up, nobody is warned and
  nothing is deleted;
- a salon warned 14–28 days ago, still unused, is deleted with its logins,
  after any Stripe subscription it still has is cancelled (if Stripe
  refuses, it stays, still paused). An older warning is given again first.

Back under the limit, every warning is withdrawn. Kikai is emailed what was
warned and deleted. Salons Kikai does not bill, or has switched off, are
never wiped. To see the candidates and what the next run would do:

```bash
curl -sS -X POST -H "Authorization: Bearer $CRON_SECRET" \
  "http://127.0.0.1:3000/api/cron/purge-paused?dryRun=1"
```

**Signing up** needs no one at Kikai: a salon owner opens `/signup`
(link it from getkikai.com as `https://app.getkikai.com/signup`; the login
page links it too) and gives an email and a password (typed twice). That
makes only a login waiting for its code, and a 6-digit code is emailed; it
lasts 15 minutes and allows five guesses, and a new one can be sent each
minute, five an hour. Signed in, the owner sees only the code screen
(`/confirm-email`); every API route refuses them until the code is typed
in. The code makes the salon, starts the trial (no card) and takes them to
onboarding, whose first step asks the salon's name and theirs. The salon's
web address is made from its name (`mai-nails`, else `mai-nails-2`, …).
Onboarding no longer asks about the team: finishing it puts the owner on the
team, and Getting started on the diary asks them to add their team (or say
it's just them).
Kikai is emailed at `NOTIFY_EMAIL` once the code is typed in. Sign-ups
never confirmed are cleared after 7 days by the daily invite-reminders job.
A few mistyped tries never lock anyone out; codes sent are limited to
three sign-ups an hour per address. Without email (no `RESEND_API_KEY` in
production) sign-up is closed, since no code could be sent. A field only
bots fill in turns scripts away (`src/lib/signup.ts`). Inviting an owner from Admin still works as before.

**Deleting a salon** in Admin cancels its Stripe subscription first (with
no part-month charged), so a card is never charged for a salon that no
longer exists; if Stripe refuses, the salon is not deleted.

**In Admin**, each salon's page has a Plan and billing card: its state, its
people, its add-ons (tick to add to its plan; a salon with a card is billed
at once), its month's bill, the add-ons it has asked for (the receptionist
is always asked for, since its number is set up first; Kikai is emailed at
`NOTIFY_EMAIL`), "Make free (not billed)" for testers and Kikai's own
salons (for one paying by card, this cancels its Stripe subscription at
once, with no part-month charged, and voids anything it owes, before it is
marked free; if Stripe refuses, nothing changes), and, for a salon with no
card, "Start a 14-day trial" and "Give 7 more trial days". An add-on's switch under
Features still says whether it is set up; on a billed salon it works only
while the add-on is on the plan.

**Stripe** (`src/lib/stripe-billing.ts`). The owner adds a card on Stripe's
Checkout page; the rest of the trial carries over, so the first charge is
the day it ends. The subscription has a line for the plan, one for extra
team members (quantity = people − 1) and one per add-on, kept in step
whenever the team, its logins or the add-ons change; Stripe works out the
part-month. Changing the card and seeing invoices is Stripe's own customer
portal. Without `STRIPE_SECRET_KEY` nothing is billed and the page says card
payments are not switched on yet.

To switch it on (once, in the Stripe dashboard, then on the server):

1. **Keys**: in `/home/deploy/call-assistant/.env` on netcup add
   `STRIPE_SECRET_KEY=sk_live_…` (or `sk_test_…` to try it first) and
   restart the service.
2. **Webhook**: Developers → Webhooks → add an endpoint
   `https://app.getkikai.com/api/stripe/webhook` with the events
   `checkout.session.completed`, `customer.subscription.created`,
   `customer.subscription.updated`, `customer.subscription.deleted`,
   `invoice.finalized`, `invoice.updated`, `invoice.paid`,
   `invoice.payment_failed`, `invoice.voided` and
   `invoice.marked_uncollectible`. Put its signing secret in
   `.env` as `STRIPE_WEBHOOK_SECRET=whsec_…` and restart.
3. **Customer portal**: Settings → Billing → Customer portal: allow
   updating payment methods and viewing invoices, and cancelling **at the
   end of the billing period** (never immediately). Leave "switch plans"
   off; the plan follows the app.
4. **Failed payments**: Settings → Billing → Subscriptions and emails →
   retry for about two weeks, then **mark the subscription as unpaid**
   (cancelling it works too). Either way the app ends that subscription and
   writes off what it owed, so a salon is never charged for months it
   spends paused; the salon is restricted, and adding a card again starts
   a fresh month. The same happens to a subscription cancelled by hand in
   Stripe. Turn on the emails for failed payments and for trials ending.
5. **VAT**: none; Kikai is not VAT registered. If it registers, turn on
   Stripe Tax and add the VAT wording back to the screens.

Products are made in Stripe on first use with fixed ids (`kikai_base`,
`kikai_seat`, `kikai_receptionist`, …), and a Price for each amount. A line
added to a subscription by hand in Stripe, on any other product, is left
alone.

Before charging real salons, run the manual tests in
`docs/billing-manual-tests.md` in Stripe test mode.

**What we keep, and what Stripe keeps.** Stripe holds the record: cards,
every invoice, payment and refund. We keep each salon's state (above), and:

- **Every notice Stripe sends** (`StripeEvent`, `src/lib/stripe-events.ts`),
  stored once by its event id before it is acted on. A notice sent again is
  skipped; one that failed is retried when Stripe sends it again (it retries
  for three days), and can be replayed from Admin; one still being handled
  is answered 409 so Stripe sends it later; one stuck mid-way for five
  minutes (a restart) is taken over. Each notice is acted on as Stripe has
  the subscription or invoice now, never as the notice had it, so late and
  out-of-order notices do no harm.
- **A copy of each invoice** (`BillingInvoice`, `src/lib/stripe-invoices.ts`):
  what was billed, paid and when, and what is overdue. Admin → Salons shows
  money taken this month and last, overdue invoices and whose they are, and
  failed notices with "Try again"; each salon's page lists its invoices and
  its recent notices. Stripe's copy is the record: ours is only ever made
  from it.
- **A nightly check** (`/api/cron/billing-reconcile`, run by the reminders
  timer, `scripts/send-reminders.sh`; `src/lib/stripe-reconcile.ts`): every
  salon with a Stripe customer is compared with Stripe. Its subscription's
  state is read again (a lost "cancelled" or "paid"), a live subscription
  is found for a salon with none on record (a lost Checkout), its lines are
  matched to its team and add-ons, and its invoices are copied. What it put
  right, salons it could not check, and failed or stuck notices are emailed
  to `NOTIFY_EMAIL`. Safe to run by hand at any time:

  ```bash
  curl -sS -X POST -H "Authorization: Bearer $CRON_SECRET" \
    "http://127.0.0.1:3000/api/cron/billing-reconcile"   # ?org=<id> for one salon
  ```

Calls to Stripe are made safe to retry by Stripe's library, which puts an
idempotency key on each one. Our own repeats are stopped in our code: a
salon's subscription changes run one at a time (a short lease on its row), a
second subscription for a salon is cancelled, and a Stripe customer is only
recorded if the salon has none.

### Voice server

Our own receptionist (the "Talk" tab of the Receptionist lab, and later the
phone line) needs a long-lived audio connection, so it runs as its own service
next to the CRM: `src/voice-server/index.ts` on port 4610, unit
`call-assistant-voice.service`. A CRM deploy restarts it only once it has been
installed, and never fails because of it.

One-time setup on netcup, as root:

1. Add to the app's settings file, `/home/deploy/call-assistant/.env` (the
   box has no `.env.local`; either would be read):
   `RECEPTIONIST_VOICE_URL=wss://app.getkikai.com/voice`,
   `RECEPTIONIST_VOICE_SECRET=` (from `openssl rand -hex 32`),
   `DEEPGRAM_API_KEY=` and `ELEVENLABS_API_KEY=`. The Anthropic key is the
   salon's own where one is set (Admin → Organizations → Anthropic API key
   override, so its usage is billed to that key), else `ANTHROPIC_API_KEY`.
2. Install the unit:
   `cp /home/deploy/call-assistant/deploy/call-assistant-voice.service /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now call-assistant-voice`
3. Route `/voice/` to it in the web server in front of the app, with websocket
   upgrades allowed. For nginx, inside the site's `server` block:

   ```nginx
   location /voice/ {
       proxy_pass http://127.0.0.1:4610;
       proxy_http_version 1.1;
       proxy_set_header Upgrade $http_upgrade;
       proxy_set_header Connection "upgrade";
       proxy_read_timeout 3600s;
   }
   ```

   (For Caddy: `handle /voice/* { reverse_proxy 127.0.0.1:4610 }`.)
4. Restart the CRM so it reads the two new settings:
   `systemctl restart call-assistant`, then check
   `curl https://app.getkikai.com/voice/health`.

Locally, `VOICE_FAKES=1 npx tsx src/voice-server/index.ts` runs it with a
stand-in model, recogniser and voice, so the audio path can be tried with no
provider accounts.

### Deposits

A salon can ask for a deposit when a client books, so fewer don't turn up.
It is part of the base plan and off until the owner turns it on in
Settings › Deposits (`src/lib/deposits`, rules in `rules.ts`).

- **Whose money**: each salon has its own Stripe account, linked to Kikai's
  through Stripe Connect. Deposits are charged on the salon's account
  (direct charges), so the money, Stripe's card fee, refunds and disputes
  are the salon's. Kikai's share is 0% unless set for a salon in Admin.
- **How a booking waits**: it goes in the diary at once and holds its time.
  Its `Payment` is `awaiting`, and nobody is told the booking stands until
  Stripe says it is paid. Unpaid in time, it is cancelled, the time is free
  again and the client is texted. A payment that arrives after that is
  refunded.
- **By phone and message**: the receptionist reads the amount and terms out
  with the booking and books only at the amount agreed. On a call the pay link
  is texted (a number that can't be texted is not asked); in a chat it goes
  under the reply. Card details are never taken in conversation.
- **When the visit is off** (`after.ts`): the salon cancels, or the client does
  in time, and it is refunded. Late, or a no-show, and it is kept (or marked
  as credit, where the salon chose that). The receptionist says so before
  cancelling; the desk can choose otherwise on the booking's card. A client who
  moves a visit when it is already too late to cancel keeps the deposit on it
  but can't have it refunded. A refund Stripe refuses goes on the callback list.
- **A card instead** (`cards.ts`): a salon can ask clients to save a card
  rather than pay. Stripe keeps it, on the salon's account, under a customer
  made for that one booking, and nothing is taken. After a late cancellation
  or a no-show the desk can charge it the amount the client agreed to, by
  pressing a button: Kikai never charges one by itself. A client cancelling
  late puts it on the callback list. If Stripe's answer to a charge is lost,
  Stripe is asked what it took before the next try or before the card goes. The card is deleted
  once charged, when the visit is called off in time, a day after one that
  went ahead, and within a week of any other.
- **Credit** (`credit.ts`): the payment moves to the client's next booking,
  however it is made, and counts as its deposit. They are not asked for
  another. A visit costing less than the credit leaves it for a later one.
  Cancelled in time, it goes back to being credit, not money.
- **At the desk** (`desk.ts`): a booking's card can ask for a deposit (the
  client has a day to pay, or until an hour before the visit), text the link
  again, note one paid in person, drop it or refund it.
- **Sales**: a deposit counts in Taken once its visit is done. One kept from a
  visit that didn't happen is shown apart, not in Taken.
- **Terms**: copied onto the payment as the client saw them, so a later
  change in Settings never reaches a booking already made.

To switch it on (once, in Kikai's Stripe dashboard, in test mode first):

1. **Connect**: turn on Stripe Connect and fill in the platform profile and
   the branding salons see while they sign up.
2. **Webhook**: Developers → Webhooks → add a second endpoint,
   `https://app.getkikai.com/api/stripe/connect-webhook`, listening to
   **events on connected accounts**: `checkout.session.completed`,
   `account.updated`, `account.application.deauthorized`, `charge.refunded`,
   `charge.dispute.created` and `charge.dispute.closed`. Put its signing
   secret in `.env` as `STRIPE_CONNECT_WEBHOOK_SECRET=whsec_…` and restart.
   Until it is there, no salon sees the Deposits tab.

`call-assistant-deposits.timer` lets go of unpaid bookings, and removes saved
cards no longer needed, every five minutes (`scripts/release-deposits.sh`, `/api/cron/deposit-expiry`,
with the same `CRON_SECRET` as the reminders). The deploy installs it.

```bash
systemctl list-timers call-assistant-deposits.timer   # when it runs next
journalctl -u call-assistant-deposits -n 20           # what the last runs did
```

### Day-before reminders

Clients booked for tomorrow get a reminder text at 10am UK time, with a
second pass at 1pm in case the box was down at 10. The timer
`call-assistant-reminders.timer` runs `scripts/send-reminders.sh`, which posts
to `/api/cron/appointment-reminders` on the box. Each booking is stamped
before its text is tried, so no client is reminded twice. The deploy installs
and enables both units (`deploy/call-assistant-reminders.*`).

It needs `CRON_SECRET` in `/home/deploy/call-assistant/.env` (from
`openssl rand -hex 32`) and Twilio for the texts. The deploy prints a warning
if either is missing.

```bash
systemctl list-timers call-assistant-reminders.timer   # when it runs next
journalctl -u call-assistant-reminders -n 20           # what the last run sent
systemctl start call-assistant-reminders               # send now
```

Before sending for real, `?dryRun=1` lists who would get one, and
`?date=YYYY-MM-DD` targets another day. A booking confirmed or moved in the
24 hours before the run gets no reminder: the confirmation is still fresh.

### Rebooking texts

The same timer then posts to `/api/cron/rebook-texts`
(`src/lib/rebook.ts`). A client whose last visit was for a service with a
"due again after N weeks" (Settings → Services) gets a text from three days
before that date to two weeks after, offering a free time, with their last
stylist and nearest their usual time of day where the diary has one:

> Hi Mai, your BIAB infill is due. Lan has Thursday at 3pm free. Book:
> https://…/r/Ab3kQ9xYz2 Stop these: https://…/r/Ab3kQ9xYz2/stop Hoang Nail Salon

Salon texts come from a one-way sender, so the booking happens in a chat:
`/r/<id>` opens the salon's WhatsApp with the booking request written, or,
for Instagram (which cannot be handed a message), shows it with a button that
copies it and opens `ig.me/m/<username>`. The booking chat books it from there.

A salon sends them only when all of these hold; the run's summary says which
one is missing:

- the owner switched **Rebooking texts** on in Settings;
- **Book from messages** is on (admin);
- an active WhatsApp number, or Instagram on with its **Instagram username**
  set (admin, without the @);
- the diary can take bookings, and at least one service has a rebook time.

Nobody is texted who has something booked, asked to stop (the stop page sets
`Lead.rebookTextsOff`), was already texted about that visit, or had one in
the last 14 days; at most 40 a salon a run. Each text is recorded in
`ca_rebook_texts` before it is sent, with `openedAt` when the link is opened
and `stoppedAt` when they stop them.

```bash
# who would be texted today, and what, without sending
printf 'Authorization: Bearer %s\n' "$CRON_SECRET" | curl -sS -X POST -H @- \
  "http://127.0.0.1:3000/api/cron/rebook-texts?dryRun=1"
```

`&org=<id>` runs one salon only.

### Texts and what they cost

Twilio bills per segment. A text in plain characters (GSM-7) fits 160
characters in one segment; one character outside that set, such as a long
dash, a curly apostrophe or an emoji, sends the whole text as UCS-2 at 70 a
segment. So:

- `sendSms` runs every text through `toGsm()` (`src/lib/sms-encoding.ts`)
  first, and logs how many segments it went as.
- The confirmation, reminder, move and cancellation wordings
  (`src/lib/sms.ts`) are written to fit one segment. When a long service name
  or date would tip one into two, the clipped wording ("Ref 1042. To change,
  call ...") takes over.
- A text the assistant writes is refused past two segments, and its card says
  when it will be billed as two.

### Monitoring

**Uptime.** Two public checks for an uptime monitor (Better Stack,
UptimeRobot or similar; their free tiers are enough). Have each one text or
email you:

| Check | URL | Red when |
|---|---|---|
| The CRM | `https://app.getkikai.com/api/health` | the app, its database or the voice server is not answering |
| Backups | `https://app.getkikai.com/api/health/backups` | no off-site backup in 26 hours |

Poll the first every minute or few, the second every hour or so.

**Errors.** With Sentry set up, crashes and anything logged with
`console.error` are reported from:

- the CRM's server;
- the browser (through `/api/monitoring`, so the content security policy and
  ad blockers let them through);
- the voice server.

Reports are scrubbed of phone numbers, emails, cookies, request bodies and
query strings first (`src/lib/sentry-scrub.ts`). Without a DSN it all does
nothing.

1. Create a free Sentry account and a Next.js project. Copy its DSN.
2. Add to `/home/deploy/call-assistant/.env`:

   ```bash
   SENTRY_DSN=https://...ingest.sentry.io/...
   NEXT_PUBLIC_SENTRY_DSN=https://...ingest.sentry.io/...   # same value; read at build
   # Optional, for readable stack traces (an auth token with project:releases):
   SENTRY_ORG=...
   SENTRY_PROJECT=...
   SENTRY_AUTH_TOKEN=...
   ```

3. Deploy (or rebuild and restart), then restart the voice server:
   `systemctl restart call-assistant-voice`.

### Email (logins)

The app emails four things, and nothing else: a **6-digit code** to confirm
the address a new salon signs up with, an **invitation** to make a login, a
**reset link** from "Forgot password?" on the sign-in page, and a link to
**confirm an address** from Account. All go through
[Resend](https://resend.com) (`src/lib/email.ts`); the links are one-time,
stored only as hashes, and short-lived (`src/lib/invitations.ts`,
`src/lib/auth-tokens.ts`).

On netcup, in `/home/deploy/call-assistant/.env`, then restart the service:

```
RESEND_API_KEY=re_…                          # resend.com → API Keys
EMAIL_FROM="Kikai <no-reply@your-domain>"    # a domain verified in Resend
# EMAIL_REPLY_TO="hello@your-domain"         # optional
```

Optionally, also in `.env`:

```
NOTIFY_EMAIL=you@example.com     # told when an owner joins, and when they finish setting up
```

`AUTH_URL` must be the public address (the links in emails start with it).
The sending domain needs the DNS records Resend shows under Domains, or
Resend refuses to send and the log says so (`[EMAIL] Resend refused`).

Without a key a production build sends nothing: invitations fall back to a
link for Kikai to copy and pass on, and "Forgot password?" quietly does
nothing, so a super-admin resets passwords from Admin as before.

Invitations are written in the language chosen for them (English or
Vietnamese), with an optional note from Kikai at the top. One left unused
for 3 days gets a single reminder with a fresh link, sent by the daily timer
(`/api/cron/invite-reminders`, from `scripts/send-reminders.sh`); an expired
one can ask for a new link from its own page, sent to the same address.
Every team member added in Settings → Team has an email, and saving sends
them their invitation (`src/lib/team-access.ts`), so a person on the team and
their login are one thing: the invitation carries the member's id, the join
page takes the name from the team, and the new login is linked to that
member. The member's row shows whether they have signed in, and offers to
send the invitation again or copy a link; removing them from the team ends
their login. Team members from before this have no email and are left as
they are. Logins and invitations not tied to a team member are listed under
"Logins not on the team".

Each member's access is **Owner** or **Staff**, set in their edit window. It
changes the linked login's role (admin or member); for someone not signed in
yet it is kept on the member (`inviteAsOwner`) and their invitation, so they
join with it. Settings refuses a save that would leave the salon with no
owner. Staff can open their own edit window and change everything there but
their email and access, saved at once through `/api/team/me`; everyone
else's they can only view.

A login's email counts as **confirmed** (Admin shows it beside each user)
only when the address is proven: by an invite the app emailed, a reset link,
the confirm link, or signing in with Google. A login made from a copied link
is not, until its owner confirms it from Account.

### Sign in with Google

"Continue with Google" shows on the sign-up and sign-in pages, and "Join
with Google" on an invitation, only once both keys are set. Without them the
pages are as before.

1. In Google Cloud console → APIs & Services, set up the OAuth consent screen
   (External; app name Kikai; scopes `openid`, `email`, `profile`), and
   publish it.
2. Credentials → Create credentials → OAuth client ID → Web application.
   Authorised redirect URI: `https://app.getkikai.com/api/auth/callback/google`.
3. On netcup, in `/home/deploy/call-assistant/.env`, then restart the service:

```
AUTH_GOOGLE_ID=….apps.googleusercontent.com
AUTH_GOOGLE_SECRET=…
```

A Google account is a Kikai login by its email address, and only one Google
has checked (`src/lib/google-sign-in.ts`); there is no separate link, so an
owner who signed up with a password can use Google too, and the other way
round. From the sign-up page a new address gets its salon straight away, with
no code to type, and goes to onboarding with their name filled in. From the
sign-in page an address with no login is told so; nothing is made. On an
invitation, only the Google account for the invited address can join. A
login made with Google has no password until its owner sets one in Account
(or with "Forgot password?").

Google sends people back to `AUTH_URL`, so Google sign-in works from
app.getkikai.com only, not from the old nip.io address.

### Backups

Every night at 3:15am UK time, `call-assistant-backup.timer` runs
`scripts/backup-db.sh`, which:

1. dumps the database (`pg_dump`);
2. encrypts it with `BACKUP_PASSPHRASE` (gpg, AES-256);
3. checks it decrypts into a dump `pg_restore` can read;
4. uploads it to S3-compatible storage with rclone;
5. stamps `/home/deploy/backups/last-success`.

`/api/health/backups` turns red when that stamp is more than 26 hours old.
The box keeps 7 days of copies, the bucket 30. The deploy installs the timer
and warns about anything missing.

One-time setup:

1. **Bucket.** Create a private bucket (Cloudflare R2 or Backblaze B2; either
   costs pennies at this size). Make an access key for that bucket only, with
   read and write but **no delete**. Then add a lifecycle rule that deletes
   objects after 30 days. With no delete rights, someone who takes over the
   box cannot wipe the backups.
2. **Tools on netcup**, as root:
   `apt-get install -y rclone`. `pg_dump` and `gpg` are normally there already;
   the deploy says if not. `pg_dump` must be the same major version as the
   database, or newer.
3. **Settings** in `/home/deploy/call-assistant/.env`. The passphrase comes
   from `openssl rand -base64 32`. **Also keep it in a password manager**:
   every backup needs it, and losing the box loses this file.

   ```bash
   BACKUP_PASSPHRASE=...
   BACKUP_REMOTE=offsite:<bucket>/call-assistant
   BACKUP_KEEP_REMOTE_DAYS=0            # the bucket's lifecycle rule prunes
   RCLONE_CONFIG_OFFSITE_TYPE=s3
   RCLONE_CONFIG_OFFSITE_PROVIDER=Cloudflare   # or Other for Backblaze B2
   RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID=...
   RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY=...
   RCLONE_CONFIG_OFFSITE_ENDPOINT=https://<account>.r2.cloudflarestorage.com
   RCLONE_CONFIG_OFFSITE_NO_CHECK_BUCKET=true
   ```

4. **First run:** `systemctl start call-assistant-backup`, then
   `journalctl -u call-assistant-backup -n 30` and
   `curl https://app.getkikai.com/api/health/backups`.

**Restore drill** (do it once now, then every few months). It restores the
newest backup into a scratch database and prints row counts to compare with
the live ones:

```bash
sudo -u postgres createdb -O <db user> restore_test
sudo -u deploy -H bash -c 'cd /home/deploy/call-assistant && set -a && . ./.env && set +a \
  && scripts/restore-db.sh latest "postgresql://<db user>:<password>@localhost:5432/restore_test"'
sudo -u postgres dropdb restore_test
```

Restoring over the live database is refused unless `--replace-live` is
passed. Stop `call-assistant.service` before doing that for real.

### The phone line (our own receptionist)

A call to the salon's Twilio number is answered by our own receptionist:

1. Twilio posts "a call comes in" to `/api/twilio/voice`. The CRM checks
   Twilio's signature (`TWILIO_AUTH_TOKEN`), finds the salon from the number
   dialled (a Voice number on the salon in Admin), and answers
   with TwiML that streams the call to the voice server with a one-minute
   pass (`src/lib/twilio-voice.ts`).
2. The voice server takes it on `/voice/phone`: 8kHz mu-law both ways, the
   same receptionist as the lab. Closing the stream ends the call.
3. When the call ends it is written to Call History as its outcome, and its
   usage (including the phone line, `USAGE_RATE_TELEPHONY_PER_MIN`) is
   recorded against the salon. A deploy waits for live calls to finish.

To put a salon's number on it:

1. Admin → the salon → phone numbers: add the Twilio number (E.164, channel
   Voice), if it is not there already.
2. Twilio console → the number → Voice configuration → "A call comes in":
   Webhook, `https://app.getkikai.com/api/twilio/voice`, HTTP POST.
3. `.env` on the box needs `TWILIO_AUTH_TOKEN` (already there for texts),
   `RECEPTIONIST_VOICE_URL`, `RECEPTIONIST_VOICE_SECRET`, `DEEPGRAM_API_KEY`,
   `ELEVENLABS_API_KEY` and an Anthropic key, as for the lab. If the web
   server in front ever rewrites the host, set `TWILIO_VOICE_WEBHOOK_URL` to
   the exact URL Twilio calls, or every call is refused as unsigned.
4. Ring the number. The voice server's log shows `[VOICE] phone call CA...`,
   and the call appears in Call History when it ends.

#### Moving the number to Twilio's Ireland region (pending)

**Status, 3 November 2026: not done.** The Shogo number was moved to Ireland
(IE1) to cut delay to the netcup box in Germany, then moved back to the US
region (US1) because every call failed. It stays on US1 until the steps
below are done.

Why calls failed: Twilio keeps a number's settings per region, and each
region has its own auth token, valid only there, which it signs webhooks
with. On IE1 the number had no "A call comes in" webhook at first; once set,
the CRM answered every call 403 (Twilio's error log) because they were
signed with the IE1 token, not `TWILIO_AUTH_TOKEN`. The Console's token page
shows one region at a time and opens on US1, so the IE1 token looks
unchanged until the region is switched there.

To move it, in this order:

1. Twilio console → Builder tools → API Key & creds → API Keys & auth tokens
   (legacy: Account → Keys & Credentials → API keys & tokens). Switch the
   Region selector to IE1 first, then copy the Auth Token shown for IE1.
2. On the box, add it to `/home/deploy/call-assistant/.env`:
   `TWILIO_WEBHOOK_AUTH_TOKENS=<the IE1 auth token>` (comma-separated for
   more than one). Leave `TWILIO_AUTH_TOKEN` alone: texts are sent with it.
   Then `systemctl restart call-assistant.service`.
3. Twilio console → move the number to IE1 → set "A call comes in" there:
   Webhook, `https://app.getkikai.com/api/twilio/voice`, HTTP POST.
4. Ring the number. If it fails, `journalctl -u call-assistant.service -n 50 | grep TWILIO`
   says why: "refused an unsigned or mis-signed voice webhook" is the token;
   "matched no salon's voice number" means IE1 sends the dialled number in
   a different form from the one in Admin.
5. Make a test booking and check the confirmation text arrives. Texts go
   through Twilio's US API with the US credentials, and Twilio's credentials
   only work in their own region, so texts from a number on IE1 may need the
   IE1 API and token (`src/lib/sms.ts`).

Then delete this section.

### The personal assistant

Phase 3 of the Shogo proposal: a round assistant button on every signed-in
page. Staff talk to it (or type) at the desk or on their phone:

- **Questions** it answers straight away: the day ("what's my afternoon
  like", "who's first in tomorrow", who is free when), a client ("when was
  Sarah last in, and what colour did we use?"), the phone's messages, and
  takings by day, week, month or year, by person and service, with no-shows
  (the same figures as the Sales report, `src/lib/takings.ts`), and who is
  free right now (below).
- **Things to do** become a card, and nothing happens until "yes" or a tap:
  book, move or cancel (with "and text her" for the client's text), add a
  note to a client's page, send a client a text (owners only), or change a
  client's name, number, email or patch test date ("Sarah's new number
  is…", "Jo had her patch test today"), with the old value struck through
  beside the new. A number or email another client already has is refused,
  as on the client's page. "Yes. And how much did we take last week?" saves
  the card, then answers.

How it is built:

- The microphone goes to the voice server (`/voice/dictate`), which turns it
  into words with Deepgram and sends them back. Replies are read aloud by
  the device's own British voice, with the microphone paused meanwhile; the
  speaker button turns that off.
- The words go to `/api/voice-booking`, where Haiku uses read-only tools and
  draws cards (`src/lib/voice-booking/`). It has no tool that writes: a plain
  "yes" or the card's button is handled by code, which saves it with the
  phone's rules (hours, working days, who does what, the skin test, no
  double-booking; a walk-in can be booked for now).
- It uses the same settings as the receptionist's Talk tab
  (`RECEPTIONIST_VOICE_URL`, `RECEPTIONIST_VOICE_SECRET`, `DEEPGRAM_API_KEY`
  and an Anthropic key); texts need Twilio, as the confirmations do. Without
  the voice settings the typing box still works.
- Locally, `VOICE_FAKES=1` on the voice server and `VOICE_BOOKING_FAKE_MODEL=1`
  on the CRM try the whole path with no provider accounts.
- Hands-free: `/assistant` opens the start page with the assistant already
  listening, for a Siri Shortcut ("Hey Siri, salon assistant"), a Google
  Assistant routine, or the home-screen icon's long-press shortcut (in the
  manifest). A phone that wants a touch before it uses the microphone gets one
  big "Tap to talk" instead.

### Who's free now

For a walk-in at the desk, or a call asking to come in now. On today's
Diary, **Who's free** lists each of the team: free now and until when, or
who they are with and when they are next free, or booked up, or not in.
Choosing a service narrows it to those who do it, with when each could
start it; **Book** opens a new booking at that time. It refreshes every
minute while open. The assistant answers the same question with
`who_is_free_now` ("who's free?", "can anyone take a walk-in for a gel
manicure?").

Unlike the free times a booking is offered, there is no two-hour notice:
the client is already there. Only booked appointments count as busy, so
marking one done early frees that person, and a gap under 15 minutes is not
offered. On a Google diary their calendars count too. Built in
`src/lib/booking/free-now.ts` (the arithmetic) and `who-is-free.ts` (loading
today's diary), served by `GET /api/appointments/free-now?service=`.

### Languages

Each person chooses the language the CRM is shown in: Account → Language,
or the flags on every screen (saved to their account when they sign in). It
is per person, so an owner can work in English while their nail
technicians use Vietnamese, and it follows them to any device. Today that is
English and Vietnamese; the app is built to take many more.

What is translated: the whole staff app. What stays English on purpose:
anything clients see (texts, the phone receptionist, the website chat, the
public booking pages), messages that come from the server (an error saying
why a booking was refused), Kikai's own Admin and receptionist lab, and the
legal pages. The personal assistant listens and answers in English only, so
its spoken examples stay English and its panel says so in other languages.

**How it is built** (`src/lib/i18n/`):

- One file per language, `messages/<code>.json`, read by
  [next-intl](https://next-intl.dev). English (`en.json`) is the master copy.
  Phrases are ICU messages: `{name}` fills a blank, and plurals are written
  in the phrase (`"{n, plural, one {# day} other {# days}}"`), so a language
  with more plural forms can have them all.
- Screens call `t("clients.title")` from `useT()`
  (`src/components/providers/language-provider.tsx`), type-checked against
  `en.json`, and use its `locale` for dates and numbers. A plain number blank
  is written as given (booking #1043, never #1,043).
- The root layout reads the `kikai-lang` cookie (kept in step with
  `User.language`) and sends the browser only that language's phrases; a
  phrase a language lacks shows in English. Emails a person is sent use
  `translate()` from `src/lib/i18n/server.ts`.
- `i18n.test.ts` fails if a language is missing a phrase, has one English
  lacks, fills different blanks, or was left in English by mistake.
- The lint rule `i18next/no-literal-string` (eslint.config.mjs) fails a
  staff screen with English typed straight into it. Words built in code
  (`notify("…")`, `setError("…")`) are not caught by it: use `t()` there too.
- **Accented English**, for checking a screen while developing: run
  `document.cookie = "kikai-lang=pseudo; path=/"` in the browser and reload.
  Every phrase shows accented, a third longer, in brackets
  (`[Çļîéñţš ··]`): plain English left on the page is untranslated, and a
  phrase without its closing bracket is cut short. Set the cookie back to
  `en` to leave it. It never runs in production.

**Adding a language:** add its entry to `LANGUAGE_INFO` in
`src/lib/i18n/index.ts` (name, date and number locale, default clock, date
library locale), copy `en.json` to `messages/<code>.json` and translate it,
and add it to `FILES` in `load.ts` and `i18n.test.ts`. A flag can be drawn
for it in `src/components/i18n/language-flags.tsx`; without one the switch
shows its code. A right-to-left language (Arabic, Hebrew, Urdu) also needs
the layout's left/right spacing changed to start/end first, and Thai or
Chinese, Japanese and Korean need fonts added: Inter covers Latin,
Vietnamese and Cyrillic only.

The Vietnamese was written for this, not by a native speaker: have one read
`messages/vi.json` over before relying on it, especially the salon words
(nhân viên for team member, thử dị ứng for patch test, chặn giờ for blocked
time).

### Booking alerts

When the receptionist books someone in (on the phone, or in the receptionist
lab), everyone with a login at that salon is told, three ways:

- **A pop-up in the top corner** of the CRM, on whatever page is open, with
  "View booking" and "Close". It stays until one of them is clicked, also
  across reloads and the next day's sign-in. Several stack, newest first,
  with "Close all". A phone shows the newest only.
- **A colour in the diary.** The booking is magenta with a "New" tag until
  that person opens it. Closing the pop-up leaves the colour; opening the
  booking clears both. Each person has their own: one stylist opening it does
  not clear it for the owner.
- **A push notification** on each phone or computer someone turned alerts on
  for (Account → "Booking alerts on this device", with "Send a test"). Tapping
  it opens the diary on that booking. On an iPhone or iPad, alerts only come
  to the diary added to the home screen (Safari → Share → Add to Home Screen),
  then turned on from inside it. Signing out turns them off on that device.

Bookings made at the desk or through the personal assistant raise none of
these: whoever made them already knows.

How it is built: `src/lib/booking-notices.ts` (one `BookingNotice` per person
per booking, raised from the receptionist's `handleBookAppointment`),
`src/lib/push.ts` and `public/sw.js` (Web Push; the service worker only shows
alerts and caches nothing), `src/components/notifications/`.

Push needs nothing signed up for. Messages are signed with the server's own
key pair, `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`, which the deploy makes
once and adds to `.env` (`scripts/ensure-push-keys.ts`); it also needs
`AUTH_URL` to be the CRM's https address (or `VAPID_SUBJECT` set to a
`mailto:` or https address). Keep the keys: new ones stop alerts on every
device until each turns them on again. The voice server reads the same `.env`,
so it needs a restart after the keys are first made, which the deploy does
once no calls are in progress.

### What the bots know about the salon

The phone receptionist and the chat bots (website, WhatsApp, Instagram,
Facebook) are given the salon's facts from Settings on every conversation:
opening hours, services with their starting prices ("from £45"), the team,
and the owner's own **Salon FAQs** box (address, parking, policies and the
like, the `salonFaq` column). The rules, in `src/lib/salon-knowledge.ts`:

- General hair questions ("what's balayage?") come from the model's own
  knowledge.
- Anything about this salon comes only from Settings. Anything not written
  there gets "I'm not sure" and a callback, never a guess.
- Prices are quoted as "from"; a service with no price gets no figure.
- Allergy, pregnancy and scalp questions go to the stylist.
- The service list is the whole list. Something not on it ("balayage" at a
  salon listing highlights) gets "not on our price list", never a yes.
- A request that could be several services ("a blow dry", "highlights") is
  asked about, not guessed. The booking tools back this up: they refuse a
  vague service and name the options, with prices (`servicesLike` in
  `src/lib/salon-config.ts`).

A chat bot's hand-written prompt keeps working; the facts are added after it.
A business with no services and no FAQ (the agency's own site) gets its
prompt unchanged.

### Price lists from a photo or file

Settings → Services → **Fill from a photo or file**: the owner adds up to five
photos, PDFs or CSV/text files of their price list, and gets a list to check
before anything is added (`src/lib/price-import.ts`, route
`api/settings/services/import`). Read by Claude Sonnet 5.5 with structured
output, then checked like the services editor checks a row. Flagged for the
owner: a price it could not read (left blank, never guessed), a length it
suggested because the menu gives none, a name already on the list (its price
is updated), a tint or colour that may need the skin test (never switched on
for them). Per-nail extras, deposits and the like are shown as "not added".
Nothing is saved until Settings is saved; no menu is stored. Photos are
shrunk to 1600px JPEG on the device first. Each read is a few pence, counted
in usage with the lab's (source `setup`). Ten reads an hour per salon.

**nginx upload size:** nginx refuses request bodies over 1 MB by default,
which a few photos can pass even shrunk. If the owner sees "Those are too big
to send together", add `client_max_body_size 25m;` to the site's `server`
block and reload nginx. (Caddy has no limit by default.)

### Booking by message (WhatsApp, Instagram, Messenger)

Switched on per salon in Admin → Organizations → **Book from messages**
(`OrganizationSettings.chatBookingEnabled`, off by default), and only where
the salon's own diary takes bookings. The chats then answer with the phone
receptionist's engine, tools and rules (`src/lib/chat-booking.ts`): they
check the diary, read the booking back, and book only on a yes in a later
message. Instructions: the phone's booking rules with a chat style
(`buildChatSystem` in `receptionist/prompt.ts`). WhatsApp uses the number
they message from; Instagram and Messenger ask for a mobile number.

**Salons that cannot book by message.** Every salon using the diary (diary,
phone receptionist or Book from messages switched on) is answered by the
receptionist on all three, in the same chat style. Where booking by message
is off, or the diary cannot take bookings yet, it cannot see the diary or
book: it offers the salon's contact number and to have the salon ring them,
and records that as a callback (`book_callback`, shown under Callbacks).
Only a business not using the diary at all (Kikai's own chats) gets the
plain chat bot (`src/lib/claude.ts`), now told to keep to one to three short
sentences and one question.

**Replies come once they stop sending** (`src/lib/chat-burst.ts`). A message
starts a four-second wait, restarted by each new one, at most ten seconds
from the first; then one reply answers everything they sent since the last
reply. Instagram and Messenger show "typing…" meanwhile. One conversation's
replies run one at a time. The wait is held in memory, so on start-up the
server answers any chat from the last ten minutes left unanswered by a
restart (`src/lib/chat-recovery.ts`, from `instrumentation.ts`).

**When a reply fails** it is tried once more. If a booking was made before
it failed, the client is told exactly what was booked; otherwise they get a
short apology with the salon's number. A conversation is never handed to the
plain bot half way, and no client is ever sent an error message (the plain
bot's own failures send a one-line apology too; the detail is in the log).

**Memory.** Between messages the receptionist's history (with its diary
checks) and what it last read back are kept in `ChatSession`. After twelve
quiet hours, or a prompt reset, it starts again from the conversation's own
messages: the last ten, from the past fortnight at most, and it is told how
old they are, to confirm the service and day rather than assume them. What
the salon's staff type in the inbox is shown to it as the salon's, both
when starting again and when written since its last reply; it keeps
answering after staff have replied, and never contradicts them.

The booking's notes say "Booked by WhatsApp message." (the diary shows
"booked by WhatsApp message"), and it counts with the receptionist's
bookings on the dashboard (source `voice`).

**Photos.** Photos sent on any of the three (usually the nails they want)
are downloaded and kept in `ChatPhoto` (`src/lib/chat-photos.ts`), shown in
the conversation as "[Sent a photo] …". The bot does not look at them: the
technician prices a design. When the conversation books, its photos from
the last week go with the booking and show in the diary's booking panel
(`/api/chat-photos/[id]`, the salon's team only). They are kept
indefinitely for now: a retention period belongs with the transcript one,
before real clients.

### Online booking and the salon's website

Switched on by the salon itself in Settings → **Website & booking**, shown
only where the salon uses the diary. Code: `src/lib/online-booking/`. Two
switches, both off by default: the page (`OrganizationSettings.websiteEnabled`)
and booking from it (`onlineBookingEnabled`). The page is up when either is
on (`src/lib/online-booking/page-up.ts`: a salon that turned on booking before
the page had a switch of its own keeps its page), and a page with booking
off shows Call instead of Book. Settings turns booking off with the page,
and the settings API does too.

- **The tab.** Beside the settings, a phone-shaped preview of the page
  (`src/app/(salon)/site-preview`, behind a Preview button on a narrower
  screen): the salon's own page as saved, read with its session (shown as
  with the page and booking on), with what is typed but not saved sent in
  by message (`src/components/online-booking/site-preview.tsx`). Only this
  site may frame it (`src/lib/security-headers.ts`). The address the page
  shows is set in Settings → Salon.
- **Services on the page.** Each service is Bookable (a Book button),
  Enquire (an Enquire button: an enquiry the salon rings back, in Callbacks)
  or Not bookable (on the price list, no button): `Service.bookableOnline`
  and `Service.enquireOnline`, set together in a popup
  (`src/components/settings/site-services-picker.tsx`,
  `siteModeOf`/`withSiteModes` in `src/lib/catalogue.ts`). The page's
  Services list carries all three (`PublicSalon.menu`, each with its `mode`);
  the booking flow only the bookable ones (`PublicSalon.services`). With
  booking off, only Enquire keeps a button.
- **Enquiries** (`src/lib/enquiries.ts`, `POST /api/book/<slug>/enquiries`):
  name, mobile, an optional email and message, and up to three photos. Each
  becomes a callback with `channel: "enquiry"` and `enquiryService`, shown on
  Callbacks as "Website enquiry" with its photos. The photos are shrunk on the
  phone and again on the server (one WebP, 1600px at most) and kept as
  ChatPhotos (`channel: "enquiry"`, `conversationId` the callback's id), so
  they are private to the salon (`/api/chat-photos/[id]`). They are deleted
  30 days after the callback is done, 90 days after it came in otherwise, and
  with the client (`/api/cron/enquiry-photos`, nightly from
  `scripts/send-reminders.sh`; `src/lib/client-delete.ts`). With an email,
  the client is sent a copy.
- **Reviews** (`src/lib/reviews.ts`, `Review` table): left on the page
  (`/api/book/<slug>/reviews`), up at once with no approval. Name and email
  are required; the page shows the first name and an initial, never the
  email. An email matching a past visit marks it Visited, with what and
  with whom. The client is emailed a link to change or delete it
  (`/your-review/<token>` on the app's address; only the token's hash is
  stored). The salon replies or reports from **Reviews** in the menu
  (`/api/reviews`, the owner); it can't edit or hide one. A report emails
  Kikai (`NOTIFY_EMAIL`); taking one down is `Review.hiddenAt`, set by us.
  The rating shows by the salon's name from three reviews.

- **Address.** With `BOOKING_URL` set (production:
  `https://book.getkikai.com`), salons' pages are `book.getkikai.com/<slug>`
  and `/<slug>/book`, and `app.getkikai.com/s/<slug>` redirects there
  (`src/lib/booking-host.ts`, applied in `src/proxy.ts`). That address serves
  only salon pages and what they need (`/api/book/`, `/embed/book/`,
  `/book.js`, and the salon's chat: `/widget.js`, `/embed`,
  `/api/website-chat/`); the CRM, its login and the rest of its API are not served
  there, and the pages have a root layout of their own, without the CRM's
  session or chrome. Any other path is read as a salon's slug and shows "not found".
  Without `BOOKING_URL`, everything below is at `/s/<slug>` on the app.
  With `SALON_DOMAIN` set too (production: `getkikai.com`), each salon's
  page is at `<slug>.getkikai.com/` and its booking at `/book` there; the
  booking address and `/s/<slug>` redirect to it (from the salon's page,
  once it is known to exist: a typo is "not found" where it was typed), and
  that address serves nothing else (no other salon's pages or booking API,
  no CRM).
- **Cached.** The page and the booking flow are rendered once and served to
  everyone (ISR, `revalidate = 60`): `src/app/(salon)/salon-page/<via>/<slug>`,
  which the proxy rewrites each address onto, `<via>` saying which one
  (`own`, `book` or `app`: the links and canonical address differ). Nothing
  in them reads a cookie, a header or the query: the salon pages have their
  own root layout (`src/app/(salon)/layout.tsx`), separate from the CRM's,
  and the booking flow reads `?service=` and the rest in the browser. A
  salon's save in Settings (and Kikai's in Admin) refreshes its pages at once
  (`src/lib/online-booking/page-cache.ts`); anything else shows within a
  minute. Free times and bookings are never cached (`/api/book/`). Only
  salons that have a page are cached (`src/lib/online-booking/live-slugs.ts`):
  any other name, and a salon with an address of its own opened somewhere
  else, goes to `/s/<slug>`, rendered per request.
- **`/s/<slug>`**: a one-page website built from the salon's settings
  (services and prices, team, opening hours, phone, address), plus a banner,
  profile picture (`SitePhoto` kind `profile`, square; the salon's initials
  without one), about text and brand colour set in that tab. Under the
  banner: the picture, the name and the rating; then Services (one group
  open at a time, five rows then "Show all"), About us (when the salon has
  written something), Team, Our work, Reviews and Find us.
- **`/s/<slug>/book`**: the booking flow. Service, then time, then name and
  mobile; the stylist is a filter on the time step ("Anyone" by default), and
  colour services ask "had colour with us before?" first. `?service=`,
  `?stylist=` and `?start=` open part-way in.
- **On a website the salon already has**: one line,
  `<script src="https://<app>/book.js" data-salon="<slug>" async></script>`,
  then any element with `data-kikai-book` opens the flow over the page, or
  `<div data-kikai-book-inline></div>` puts it in the page
  (`public/book.js`). The flow is served from `/embed/book/<slug>` because
  only `/embed/*` may be framed by other sites (`src/lib/security-headers.ts`).
  The host page gets a `kikai:booked` event (and a `dataLayer` entry) per
  booking.
- **A chat on the salon's page.** Where website chat is on for the salon
  (`chatbotEnabled`, which Kikai switches on), the same section offers
  "Chat on your page": one of the salon's chats from **Websites**
  (`siteChatSiteId`, `src/lib/salon-chat.ts`) is put on `/s/<slug>` with
  `public/widget.js`, its button reading "Book online" and opening the
  booking flow (`data-cta-url`, `data-cta-label`), and sitting above the
  page's own "Book" bar on a phone (`data-mobile-bottom`). The booking
  address serves `/widget.js`, `/embed` and `/api/website-chat/` for it.
  Its chats show in Conversations like any website chat.

Nothing about what may be booked is decided here. Free times come from the
same provider and slot engine as the phone, and a booking goes through
`handleBookAppointment` in `src/lib/receptionist/booking.ts` with
`source: "website"`: the same rules (hours, rotas, blocks, two hours'
notice, the 48-hour skin test for a new client's colour), the same locked
diary write, booking number, salon pop-up and confirmation text. The diary
shows these as "booked online". Online-only settings: how far ahead
(`onlineMaxDaysAhead`), whether clients choose who they see
(`onlineStylistChoice`), and services kept off the web
(`onlineHiddenServices`).

The public API (`/api/book/<slug>`, `/availability`, `/bookings`) needs no
login. Tries are rate-limited by address and by phone number, and the
form carries a hidden field that only bots fill in. No client account, no
cookies on the salon's site.

**How many online bookings a salon takes** (`src/lib/online-booking/limits.ts`),
so nobody can fill a diary with made-up names. Bookings made by the chat on
the salon's website count towards them too, being just as open to anyone. Past
any of these they are asked to ring the salon:

- one number: 4 bookings still to come;
- one connection: 4 for a salon, then one every half hour (an IPv6 home
  counts as one connection);
- numbers the salon doesn't know, all together: 10 an hour and 25 a day, or
  5 an hour and 12 a day for each person on the team if that is more. Cancelled
  ones still count. When this is reached the salon gets a push alert and Kikai
  an email (`NOTIFY_EMAIL`), once a day at most.

A number is known when it is on a client who rang, messaged, was added at the
desk, or has had a visit marked as done; those clients are held only to the
first limit. One only typed on the website stays unknown until then, even once
its booking's time has passed.

**Confirming twice.** The page sends a key of its own with each checkout
(`Appointment.onlineKey`, unique per salon). If the answer is lost and they
press Confirm again, they are given the booking already made. The confirmation
text goes after the page has its answer.

Not built yet: clients changing or cancelling online (they ring the salon,
whose number is on the confirmation), deposits, and booking several
services at once.

### Any salon or clinic

Kikai is for any salon or clinic: beauty, spa, hair, nails, brows and lashes,
barbers (December 2026). There is one set of rules for all of them
(`src/lib/trade.ts`); nothing in the code knows one trade from another.
`Organization.businessType` and `alsoOffers` are still in the schema but no
longer read.

- **The price list** is the salon's own groups (Facials, Waxing), each with
  its treatments. A new salon starts with an empty list, filled from a photo
  of its own menu (which keeps the menu's own headings as groups) or group by
  group.
- **Colours**: each group has a colour the salon picks with a colour picker
  (`MenuTreatment.colour`, `#rrggbb`), and its treatments wear it in the
  diary (`service-colours.ts`); the diary's legend is the groups. A new group
  starts with the next of eight defaults (`DEFAULT_COLOURS` in `colour.ts`,
  checked to be told apart on the white diary). Any colour works: a block's
  edge is darkened until it shows against white. Colours saved by name before this (`group`: "manicure", "blue"…)
  are read as the colour they were, and a group saved with none is given the
  next default when the price list is read. A booking under a service since
  renamed takes the colour of the group or service sharing its telling word
  ("Gel manicure" under a "Manicures" group), else grey.
- **What the team are called** is chosen from a short list (Settings →
  Salon, `OrganizationSettings.staffWord`, stored as a key,
  `src/lib/staff-word.ts`): team member (the default), stylist, therapist,
  technician, beautician, barber or artist. A list rather than free text, so
  each has a hand-written plural and a Vietnamese word. Clients hear it from
  the receptionist and the chats and read it on the website, and the screens
  use it: their phrases carry `{staff}`, `{staffs}`, `{Staff}` and
  `{Staffs}`, filled in once where the phrases load (the language provider,
  from `/api/me`, and the `kikai-staff` cookie so the first render already
  has it). The bots' rules say the salon's word in place of their own
  "stylist", but never touch what the salon wrote: its service names, its
  team's roles and its FAQ are passed through as they are.
- **The bots** answer from general knowledge of treatments, ask which one
  when a request fits several listed services, give prices as "from", pass
  health questions to the team, and answer walk-ins only when asked. What
  the phone listens for comes from the salon's own name, team and service
  names (`keyterms.ts`).
- **The website** has no photos (there are none of the salon's own work) and
  no treatment chooser.

The prompts are held as snapshots (`trade.test.ts`).

Not built yet, for spas and clinics: rooms and equipment that two people
cannot use at once, booking several
treatments in one go, gift cards and deposits.

### The price list: services and categories

A salon's price list is two tables (`src/lib/services.ts`): service
categories (`ca_service_categories`: a name and a diary colour) and services
(`ca_services`), each in one category or none, with its length, from-price,
description (shown to clients), whether it needs a patch test, whether it can
be booked online, and when the client is due again (and as which service).
Everything refers to a service by id:

- who does it (`ca_technician_services`; `Technician.doesAllServices` is the
  explicit "All services", a service added later included);
- a booking's services (`ca_appointment_services`, one line each, with the
  name, length and price as booked, so a later rename or price change does
  not rewrite history);
- a rebooking text (`RebookText.serviceId`) and a website photo's category
  (`SitePhoto.categoryId`).

A deleted service or category is archived, not removed: its bookings,
photos and texts keep it. Settings › Services (`services-editor.tsx`) and
onboarding (`quick-services.tsx`) edit it as a `catalogue`
(`src/lib/catalogue.ts`), which the settings API saves onto the tables; rows
added on the page carry a temporary id until then, so a service can be put in
a new category, or given to a technician, in the same save.

Everything that books still reads services as `SalonService`
(`getSalonConfig`), made from the tables. The settings' old `services`,
`menu` and `onlineHiddenServices` are retired ("Retiring the JSON price
list"); a page opened before the tables, sending any of them, is told to
reload.

### WhatsApp, Instagram and Messenger keys

Each salon brings its own Meta app, and its keys are kept with the salon:
Admin → the organisation → "This salon's Meta app" (app secret and webhook
verify token) and "WhatsApp (Cloud API)" (access token). Instagram and
Messenger tokens sit beside their own settings. Only a super-admin can set or
see them.

Instagram, set up with Instagram Login (tokens starting `IGAA`), has an app
secret of its own (Instagram → API setup with Instagram login), which Meta
signs Instagram webhooks with. It goes in the salon's "Instagram app secret";
an Instagram or Messenger delivery signed with either that or the Meta app
secret is accepted.

Both webhooks (`/api/whatsapp/webhook`, `/api/meta/webhook`) work out which
salon a delivery is for from the number, account or Page it names, check the
signature with that salon's app secret, and act only on what that salon's key
signed (`src/lib/meta-credentials.ts`). WhatsApp replies go from the number
the customer wrote to, with the salon's token.

The old shared keys in `.env` (`WHATSAPP_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN`,
`WHATSAPP_VERIFY_TOKEN`, `META_APP_SECRET`, `META_VERIFY_TOKEN`) still work as
a fallback for a salon with no key of its own, and each use is logged. To
retire them, give every salon its own keys, check nothing still falls back,
then empty them:

```bash
journalctl -u call-assistant --since "1 week ago" | grep "of its own"
```

### The in-person lead funnel

`/meet` is a one-question-a-screen form for meeting salon owners face to
face. Open it on a phone or tablet, or print it as a QR code. Nothing links
to it, and search engines are told to stay away (`noindex`, and `robots.txt`
disallows everything but the legal pages).

It asks, in order:

1. Do you already use a booking system? If yes, which one (one tap, or skip).
2. Business name.
3. Owner's name.
4. Phone.
5. Email.

Once those are saved, it offers a free 30-minute consultation on your booking
page, shown inside the funnel. Set it in `.env` as `CONSULTATION_URL`
(`DISCOVERY_CALL_URL`, its first name, still works). It is read on each visit,
so a restart is enough. With none set, the funnel ends at the thank-you
screen.

- **Calendly**: `https://calendly.com/<you>/<event>`. Their name and email are
  filled in, and a booking is noticed by itself: the button becomes Done and
  the thank-you says it is booked.
- **Google Calendar** (appointment schedules): in Google Calendar, open the
  booking page, choose Share, then "Website embed", and copy the `src`
  address. It looks like
  `https://calendar.google.com/calendar/appointments/schedules/...`. A short
  `calendar.app.google/...` link also works: the server follows it to the
  full one. Google fills nothing in and does not say when a time is booked,
  so they type their details again, and the screen offers "I've booked it"
  beside "Not now".

Only those two hosts are accepted, because the security policy frames them
and nothing else. Left untouched, the booking screen moves on by itself after
five minutes.

Each lead lands on our own organisation's Leads page (`LEAD_FUNNEL_ORG_SLUG`,
default `doai`) as "In person". The issue line reads "Already uses Phorest" or
"No booking system yet". Someone already on file by email is updated rather
than duplicated. Super-admins always see Leads in the menu, even with the
receptionist switched on.

The thank-you screen clears itself after 20 seconds, so a shared tablet never
shows the last person's details for long. The endpoint (`/api/funnel`) is
public, so it checks every answer again, ignores bots that fill a hidden
field, and limits how many one connection can send.

### Messages and callbacks

The receptionist never transfers a call. When a caller asks for a person, or
wants something it cannot do or answer, it takes a message (`take_message`
in `src/lib/receptionist/actions.ts`): their name, number (caller ID unless they
give another) and what it is about, for a stylist if they named one. It
lands on the Callbacks page, listed by when the caller rang (waiting ones
oldest first). There is no due time, and the caller is never promised one,
only that someone will ring back as soon as they can. More detail a moment
later is added to the same message. A red counter beside Callbacks in the
menu (a dot on the phone's menu button) shows how many are waiting, and
refreshes every minute.

### Call History for our receptionist

Each call is one line: who rang, when, how long, and its outcome (booked,
rescheduled, cancelled, left a message, enquiry, or hung up), read from
what the receptionist actually did (`src/lib/receptionist/outcomes.ts`).
No recording, transcript or summary is kept. "Enquiry" is a call the
receptionist closed with nothing done; "hung up" is one the caller ended
first. Lab calls are never logged; the phone line calls `logCall` when a
call ends (`src/lib/receptionist/call-log.ts`).

### Stress-testing the receptionist

`scripts/receptionist-stress.ts` puts our own receptionist through twenty
simulated callers (a model playing each one): people who change their mind,
mumble, give dates in words, ring from withheld numbers, try to talk it into
cancelling everything, or ask about someone else's booking. Each call is
checked against what actually landed in the diary, a set of fixed rules, and
a grader model reading the transcript against the salon's prices, hours and
team. It books into the database it is pointed at, so it only runs against a
local one, and deletes what it booked.

    ANTHROPIC_API_KEY=… npx tsx scripts/receptionist-stress.ts          # all calls
    ANTHROPIC_API_KEY=… npx tsx scripts/receptionist-stress.ts privacy  # one scenario
    npx tsx scripts/receptionist-stress.ts --dry                        # the harness only, no key

In a Claude Code cloud session, where `ANTHROPIC_API_KEY` is the session's
own sign-in, set the key as `STRESS_ANTHROPIC_API_KEY` instead; the script
reads that first.

Transcripts, tool calls and failures go to `receptionist-stress-report.md`.

### Manual operations

```bash
ssh -i ~/.ssh/netcup-ca root@v2202609416356518198.megasrv.de

systemctl status call-assistant.service
journalctl -u call-assistant.service -f      # live logs
systemctl restart call-assistant.service

# Anything touching the checkout runs as the owner:
sudo -u deploy -H bash -lc 'cd /home/deploy/call-assistant && git log --oneline -5'
```
