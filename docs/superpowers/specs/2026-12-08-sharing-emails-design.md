# Sharing emails: schedule changes, invites, and the weekly reminder

Status: approved by Mann 2026-12-09 (decisions, builder check, and the email look). Size: a project (api, plus small web pieces).
Decisions below were researched and cross-questioned in the session of 2026-12-08
(sources at the end).

## Why

Sharing today sends no email at all. The person Mann shares with doesn't learn
they were invited, and doesn't learn when his shifts change unless they open the
app. Mann wants them to know **what changed, by day, without opening anything**,
and wants a nudge when he hasn't entered next week's shifts.

## What it does

### 1. Schedule-change email (to each person the schedule is shared with)

- Any add, change or removal of a shift (forms, assistant, scan, bulk add, copy,
  Undo, deleting a job) marks the owner's shares as changed.
- **Sliding 10-minute window:** every change restarts the 10 minutes. The email goes
  10 minutes after the *last* change, but never later than **60 minutes after the
  first** change in that burst (someone editing every 9 minutes still gets emails out).
- **Net change only:** what is sent is the difference between the schedule as the
  viewer **last received it** and the schedule now. Changing 6–9 to 5:30–9 and back
  sends nothing. No difference → no email, and the share is marked clean.
- Content, grouped by day in date order: **Added** (day, time, workplace),
  **Changed** (old time → new time; or old day → new day; or workplace changed),
  **Not on the schedule any more** (removed), **Not working this shift** (marked
  missed — the viewer's view hides missed shifts). One "View schedule" button.
- Recipients: shares that are active (not revoked, not expired), linked to a
  **verified** account, whose owner isn't being deleted, and whose viewer hasn't
  turned these emails off.

### 2. Invite email

- When a share is created for an email (not when an existing share's duration is
  updated): "Mann shared their schedule with you", with the share's duration and a
  button — "View schedule" for an existing verified account, "Create your account"
  otherwise. Sent to any address, account or not (the owner typed it).
- The share's baseline snapshot is taken here (see Data), so the first change email
  lists only real changes, never "everything added".
- A pending share that links to an account later (in `listIncoming`) keeps that baseline.

### 3. Weekly "next week is empty" reminder (to the schedule's owner)

- **Tuesday**, and again **Wednesday** if still empty: if the owner has no shifts
  (any status) for next Monday–Sunday in their time zone → "Forgot to add next week's
  shifts?" with an "Add shifts" button.
- **North America only for now** (Mann, 2026-12-08): the reminder goes to users whose time
  zone is in the Americas covered by the pings (Newfoundland to Pacific, incl. Alaska/Hawaii
  excluded). Change and invite emails work in any zone. Worldwide is a later plan, once
  the app is published beyond North America.
- Who: at least one active job **and** at least one shift in the last 28 days, a
  verified email, not being deleted, reminder not turned off, a known time zone.
- **When:** 8 PM local. If a shift of theirs covers 8 PM, 30 minutes after that
  shift ends instead (still the same day; if that is after 11:30 PM, skip that day).
  Research: clicks peak 8–9 PM (opens peak in the morning but are inflated by Apple
  Mail); the reminder asks for an action, so clicks matter. Their own shifts often
  run to 9–10 PM, which no fixed hour avoids.
- At most one reminder per day, at most two per week (Tue, Wed).

### 4. One email template

- Responsive (phone to desktop; Gmail, Outlook, Apple Mail; light and dark), one
  primary button, ShiftBuddy look. Built with **MJML** compiled at runtime in Node
  (the api is CommonJS with no build step; React Email would add one).
- Every value that came from a person (names, workplaces, roles, emails) is
  HTML-escaped. Plain-text part included.
- Footer on change and reminder emails: why you got this + a one-click
  "Stop these emails" link (and the `List-Unsubscribe` header).
- **Look (approved 2026-12-09, "Day tiles"):** cream page (`#f4f1ea`), white card, sage
  brand and button (`#527558`), system font stack, tabular numbers. Change rows: a small
  date tile (weekday / day / month) edged in the job's colour, the kind (New time / Added /
  Removed / Not working this shift), the time with the old one struck through, the job
  with a colour dot. Reminder: seven dashed empty day tiles for next week. Invite: a
  two-line facts list (Shared by, For) and **no shift details** (a mistyped address must
  not reveal the schedule). Dark mode: `#1d1c19` page, `#272622` card, `#86ad8c` sage.
- **Every email uses this template** (Mann, 2026-12-09): the verification and reset codes
  (the six digits in tiles), the deletion and restore notices, and a new **welcome email**
  the first time an account's email is verified (or created verified by Google/Apple).

## Delivery and reliability

- **State, not events:** per share, the last snapshot the viewer received. Every
  run recomputes the difference from the current schedule, so a missed run, a crash
  or a failed send is caught by the next one.
- **Claim with a lease:** a run sets `sendingUntil = now + 2 min` with a conditional
  update (only if not already leased) before calling Resend; two runs or two servers
  can't both send.
- **Resend Idempotency-Key** = `share-change/<grantId>/<notifiedAt of the baseline>/<hash of the difference>` (the baseline in the key: the same difference coming back after a revert is a new email, not a repeat)
  (reminder: `week-reminder/<userId>/<weekStart>/<day>`; invite: `share-invite/<grantId>`).
  Resend drops a repeat within 24 h, covering "sent, but the 'sent' mark failed to save".
- **On success:** snapshot = current, `notifiedAt = now`, clear the changed marks.
  **On failure:** keep the marks; retry on later runs with backoff (1, 5, 30 min, then
  each run). A permanent rejection (invalid address) after 5 tries: stop and record it.
- **Resend free plan: 100 emails/day, 3,000/month; sending pauses at the cap.**
  Order within a run: **change emails, invites, reminders**. Invites are capped at
  **10 per owner per day** (on top of `inviteLimiter`), so nobody can spend the shared
  quota on invites. A quota error leaves everything marked and it goes the next day.
  *(Builder check, my call.)*

## Running it (free Render)

- **In-process check every minute** (`setInterval(...).unref()`, like the existing
  hourly jobs). The server stays awake ~15 min after any request, so a batch due
  10 min after the owner's last change is normally sent on time.
- **`POST /internal/tick`**, protected by a secret header (`X-Tick-Secret` =
  `TICK_SECRET`, compared in constant time; 404 without it): runs the same check, the
  6-hourly full reconcile (below) and the existing hourly jobs if they're due. Also
  run once at server start (a ping that times out during a cold start still gets the
  work done).
- **cron-job.org (free):** every 6 hours, plus hourly on Tuesday and Wednesday
  23:00–08:00 UTC (8 PM from Newfoundland to Alaska, and reminders sent after evening
  shifts, up to 11:30 PM Pacific). ≈ 50 free instance hours a month of the 750 shared
  with Mann's dev service. *(Widened from 05:00 during build, 2026-12-09.)*
- **Full reconcile every 6 hours:** compare every active share's snapshot with the
  current schedule even if not marked changed — catches a change that never set the
  mark.

## Data (Prisma)

- `ShareGrant` gains: `notifiedSnapshot Json?` (the viewer's last-received view),
  `notifiedAt DateTime?`, `changedAt DateTime?` (last change; null = clean),
  `firstChangedAt DateTime?` (start of the burst, for the 60-min cap),
  `sendingUntil DateTime?`, `sendAttempts Int @default(0)`, `lastSendError String?`,
  `inviteSentAt DateTime?`.
- `User` gains: `timeZone String?` (IANA, e.g. `America/Toronto`) and
  `remindedFor Json?` (`{ weekStart, days: ["tue"] }`).
- Snapshot = the viewer's view of **all future shifts** (start ≥ now, missed ones
  included with a flag so they can be reported as "not working"): per shift id →
  start, end, jobId. Shifts are matched by id, and then a removed and an added shift
  with the same start, end and job count as unchanged (Undo and restoreJob re-create
  shifts with new ids; "removed + added" for one shift is a change that didn't happen).
  Compared only on shifts that are still future on both sides,
  so a shift passing into the past is never reported. No upper limit on dates (a
  4-week horizon would report week-5 shifts as "added" as time moves).
- **Job renames are not emailed** (they'd list every future shift as changed); the
  email shows each job's current name.
- New features (account `features`, default on): `shareChangeEmails` (as viewer:
  receive change emails), `weekReminder` (as owner). Settings › Features shows both;
  the email's stop link turns the matching one off through a signed, single-purpose
  token (no sign-in needed).

## Where the "changed" mark is set

One helper, `markScheduleChanged(userId, at)`, called by every shift writer:
`shift.service` (create, createShiftsBulk, copyShifts, update, delete, deleteShifts,
markMissed, clearMissed) and `job.service.deleteJob` (it deletes upcoming shifts).
The assistant's saves and restoreJob go through these. It sets
`changedAt = at` and `firstChangedAt = coalesce(firstChangedAt, at)` on the owner's
active shares in one `updateMany`. Failure to mark never fails the shift change
(the reconcile catches it).

## Links and environments *(builder check, my calls)*

- New env `WEB_APP_URL` (e.g. the deployed web app). Buttons: View schedule →
  `/sharing`, Create your account → `/register?email=…`, Add shifts → `/shifts`.
  Phone-app deep links later.
- The stop link is served by the api: `GET /emails/stop?token=…` shows a one-line
  confirmation page with a Stop button (a GET never changes anything — mail scanners
  open links); `POST` with the same token turns the feature off. `List-Unsubscribe` +
  `List-Unsubscribe-Post: List-Unsubscribe=One-Click` point at the POST.
- `EMAIL_JOBS=on|off` (default off unless `NODE_ENV=production`) runs the scheduler.
  Outside production every email goes only to addresses in `EMAIL_ALLOWLIST`; the rest
  are logged. `copy-to-dev` copies a real person's account into dev, so dev must never
  mail real people or spend production's Resend quota by accident.

## Time zone

- **No default zone** (Mann, 2026-12-08): a user without a stored zone gets no reminder
  until a device reports one. Assuming Toronto would remind someone in Vancouver at 5 PM.
- The phone app isn't in these repos; this work covers the **web** app sending its zone.
  The phone app sending it is a follow-up.

The web and phone apps send the device's IANA zone; the api stores it on the user
when it changes (on sign-in and app start, `PATCH /auth/profile { timeZone }`).
Change emails show times in the **viewer's** zone if known, else the owner's.

## Goals / non-goals / anti-goals

- Goal: the viewer knows exactly what changed, from the email alone, within ~10 min.
- Goal: no email is lost to a crash, a sleeping server or a failed send; none is sent twice.
- Non-goal: push notifications or SMS; emails for jobs, hours or notes; a daily digest.
- Non-goal: changing the existing code/notice emails (they may move to the template later).
- Anti-goal: an email about a change that didn't happen, or one per keystroke.
- Anti-goal: a reminder while they're at work or in the middle of the night.

## Approaches considered

1. **Event log batched per window (Knock-style).** Lists every event, including ones
   that cancel out; a lost batch loses the email. Rejected for state + diff.
2. **Send on every change.** 8 edits → 8 emails. Rejected.
3. **Frontend timer pinging the backend.** Only runs while someone has the app open.
   Rejected for cron-job.org.
4. **Keep the server awake (ping every 10 min).** ~744 h/month of the shared 750 h;
   risks suspending both services. Rejected for in-process + 6-hourly backup.
5. **Move to Firebase.** Rewrites every service; its scheduler needs the paid plan.
   Rejected.
6. **Fixed reminder hour (6 PM / 8 AM / 9 AM).** Collides with shifts. Rejected for
   8 PM-or-after-shift.
7. **Picked:** state + diff per share, sliding 10 min (60 min cap), lease +
   idempotency key, in-process minute check + cron-job.org backup, MJML template.

## Left to the builder

File layout of the notification module; the snapshot JSON shape; backoff
bookkeeping; the exact cron expressions on cron-job.org (documented in the README);
test structure (node:test, like `test/`).

## Sources

Knock batch function and engineering blog; When I Work / 7shifts / Deputy help
centres; SuprSend and Novu on digests; Resend docs (idempotency keys, quotas);
Render free-tier docs and community; cron-job.org FAQ; Omnisend 2025 and MailerLite
2024–25 send-time data; outbox-pattern write-ups (PostHog, dev.to, freeCodeCamp).
