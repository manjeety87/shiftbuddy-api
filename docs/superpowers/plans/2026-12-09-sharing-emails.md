# Sharing emails Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One responsive email template for every ShiftBuddy email; schedule-change emails to viewers (sliding 10 min, net diff, never lost, never twice); invite emails; a weekly "next week is empty" reminder; a welcome email; and the tick that runs it all on free Render.

**Architecture:** Pure modules decide (template rendering, schedule diff, due/reminder timing, tokens) and carry the unit tests; thin services do the database and Resend work. Shift writers mark the owner's shares as changed; a notifier run (every minute in-process, plus `POST /internal/tick` from cron-job.org) sends what is due. Web: report the device time zone, two Settings switches, register prefill.

**Tech Stack:** Node (CommonJS), Express 5, Prisma 6 / Postgres, Resend 6, `mjml` 5 (new dependency), luxon, zod, `node:test`. Web: Next.js 16, React 19.

**Spec:** `docs/superpowers/specs/2026-12-08-sharing-emails-design.md` (api repo)

## Global Constraints

- Sliding window **10 min** after the last change, capped **60 min** after the first change of the burst.
- Lease `sendingUntil = now + 2 min`; backoff after failures **1, 5, 30 min, then every run**; stop after **5** permanent rejections.
- Idempotency keys: `share-change/<grantId>/<baseline notifiedAt ISO>/<diff hash>`, `share-invite/<grantId>`, `week-reminder/<userId>/<weekStart YYYY-MM-DD>/<tue|wed>`, `welcome/<userId>`.
- Send order in a run: change emails → invites → reminders. Invites capped **10 per owner per day**.
- Reminder: Tue, and Wed if still empty; **20:00 local**, or **30 min after a shift covering 20:00**, skipped that day if later than **23:30**; only zones in North America (Newfoundland → Pacific); needs a stored zone; a job and a shift in the last **28 days**.
- Snapshot = the viewer's view of **all future shifts**; job renames are not emailed; missed shifts reported as "Not working this shift".
- Every person-supplied value in an email is HTML-escaped. Every email has a plain-text part.
- Look ("Day tiles"): page `#f4f1ea`, card `#ffffff`, ink `#2b2a25`, soft `#6f6d63`, line `#e8e3d8`, sage `#527558`; dark: page `#1d1c19`, card `#272622`, ink `#ece8df`, soft `#a8a499`, sage `#86ad8c`; system font stack; one button. Copy as in the approved mockups (spec "Look").
- New env: `WEB_APP_URL` (url), `TICK_SECRET` (min 32 chars, optional — tick route off without it), `EMAIL_JOBS` (`on|off`, default `on` in production else `off`), `EMAIL_ALLOWLIST` (list). Outside production, mail only to allowlisted addresses; others are logged.
- New features (default **true**): `shareChangeEmails`, `weekReminder`.
- `npm test` and `npm run docs:check` pass after every task (api). Web: `npm run typecheck && npm run lint`.

## Review Focus

1. **Owner edits, viewer revoked mid-window** — a share revoked/expired before the send gets no email. (Task 5 test `dueGrantFilter excludes revoked and expired`.)
2. **Shift moved to another day at the same time** — reported as one "New time" row on the new day with the old day struck, not "removed + added". (Task 4 test `a moved shift is one change`.)
3. **DST week** — reminder "20:00 local" on a Tuesday after the November switch lands at 20:00 local, not 19:00/21:00. (Task 7 test `reminder time across DST`.)
4. **An email with a `<script>` or `&` in a job name or owner name** — rendered escaped in HTML and readable in text. (Task 1 test `escapes person-supplied text`.)
5. **Resend daily quota hit mid-run** — remaining grants stay marked and nothing is marked sent. (Task 5 test `a quota error leaves the grant changed`.)

---

### Task 1: The email template

**Files:**
- Create: `src/emails/layout.js` (MJML page: brand, heading, lede, blocks, button, footer; light + dark via `prefers-color-scheme` `mj-style`)
- Create: `src/emails/blocks.js` (`changeRows`, `facts`, `emptyWeek`, `codeTiles`, `paragraphs`, `note` → MJML strings + text lines)
- Create: `src/emails/escape.js`
- Modify: `package.json` (add `mjml@^5.4.1`)
- Test: `test/emails.test.js`

**Interfaces:**
- Produces: `renderEmail({ preheader: string, heading: string, lede?: string, blocks: Block[], button?: { label: string, url: string }, footer: { text: string, stopUrl?: string } }) => Promise<{ html: string, text: string }>`; blocks from `blocks.js`: `changeRows(days: ChangeDay[])`, `facts(rows: [label, value][])`, `emptyWeek(days: { weekday: string, day: number }[])`, `codeTiles(code: string)`, `paragraphs(texts: string[])` (texts may contain `<strong>` only from our own copy), `note(text)`. `ChangeDay = { weekday, day, month, jobColor, kind: 'changed'|'added'|'removed'|'missed', time: string, was?: string, job: string }`. `escapeHtml(s) => string`.

- [ ] **Step 1: Write failing tests** — `renders a change email with tiles, struck old time and the button` (html contains `5:30–9 PM`, `text-decoration:line-through` around `6–9 PM`, the button URL; text contains `Thu 11 Dec: 6–9 PM → 5:30–9 PM (Boathouse)`); `escapes person-supplied text` (job `<script>&` → html contains `&lt;script&gt;&amp;`, never `<script>`); `MJML compiles without errors` (render with `validationLevel: 'strict'` returns no errors); `code tiles show six digits` (html contains each digit of `482913` in its own cell, text contains `482913`); `footer has the stop link when given`.
- [ ] **Step 2: Run** `node --test test/emails.test.js` — Expected: FAIL (`Cannot find module '../src/emails/layout'`).
- [ ] **Step 3: `npm install mjml@^5.4.1`, implement the three files.** Tables only through MJML components; 560 px max width; tile = `mj-table` cell with 4 px left border in the job colour. If `mjml` 5's compile is async, `renderEmail` awaits it.
- [ ] **Step 4: Run** `npm test` — Expected: all pass.
- [ ] **Step 5: Commit** `git add package.json package-lock.json src/emails test/emails.test.js && git commit -m "Emails: one responsive template (Day tiles)"`

### Task 2: Every existing email on the template, plus welcome

**Files:**
- Modify: `src/services/email.service.js` (send gains `text`, `idempotencyKey`, `headers`, and the allowlist gate; code/notice emails use `renderEmail`; add `sendWelcomeEmail`)
- Modify: `src/config/env.js` (the four new env values + `env.emailJobsOn`)
- Modify: `src/services/auth.service.js:254-279, 114-140` (welcome once)
- Modify: `prisma/schema.prisma` (`User.welcomedAt DateTime?`) + migration `add_welcomed_at`
- Test: `test/emails.test.js`

**Interfaces:**
- Produces: `send({ to, subject, html, text, idempotencyKey?, headers? }) => Promise<{ id } | null>`; `mayEmail(to: string, env) => boolean` (exported for tests: reserved domains never; production always; else only `EMAIL_ALLOWLIST`); `sendWelcomeEmail(to: string, name: string, userId: string)`; existing exports keep their names and arguments.

- [ ] **Step 1: Failing tests** — `mayEmail: production sends, dev only to the allowlist, reserved domains never`; `verification email shows the code in tiles and the 10-minute expiry` (render via the exported builder `verificationEmail(code)` → `{ subject, html, text }`); `welcome email names the person and links to WEB_APP_URL/home`.
- [ ] **Step 2: Run** `node --test test/emails.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement.** Each email has a pure builder (`verificationEmail`, `resetEmail`, `deletionEmail`, `restoredEmail`, `welcomeEmail`) returning `{ subject, html, text }`; the `send*` functions call builder + `send`. Welcome: in `verifyEmail` and `signInWithProvider`, when the account becomes verified and `welcomedAt` is null, set `welcomedAt` in the same update and send (failure logged, never thrown), key `welcome/<userId>`.
- [ ] **Step 4: Run** `npx prisma migrate dev --name add_welcomed_at && npm test && npm run docs:check` — Expected: pass.
- [ ] **Step 5: Commit** `"Emails: codes, notices and a new welcome email on the template"`

### Task 3: Schema, features and time zone

**Files:**
- Modify: `prisma/schema.prisma` — `ShareGrant`: `notifiedSnapshot Json?`, `notifiedAt DateTime?`, `changedAt DateTime?`, `firstChangedAt DateTime?`, `sendingUntil DateTime?`, `sendAttempts Int @default(0)`, `nextAttemptAt DateTime?`, `lastSendError String?`, `inviteSentAt DateTime?`; `User`: `timeZone String?`, `remindedFor Json?`; index `ShareGrant(changedAt)`. Migration `sharing_emails`.
- Modify: `src/constants/features.js` (`shareChangeEmails: true`, `weekReminder: true`)
- Modify: `src/validation/user.validation.js` (`updateProfileSchema` accepts `timeZone`: a valid IANA zone, checked with luxon `IANAZone.isValidZone`)
- Modify: `src/services/auth.service.js:216` (store `timeZone`), `src/docs/paths/*` for the profile field
- Test: `test/account.test.js` (validation)

**Interfaces:**
- Produces: the columns above; features `shareChangeEmails`, `weekReminder`.

- [ ] **Step 1: Failing test** — `profile: timeZone must be a real IANA zone` (`America/Vancouver` ok, `Mars/Base` rejected, absent ok).
- [ ] **Step 2: Run** `node --test test/account.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement**; run `npx prisma migrate dev --name sharing_emails`.
- [ ] **Step 4: Run** `npm test && npm run docs:check` — Expected: pass.
- [ ] **Step 5: Commit** `"Sharing emails: schema, features and the account's time zone"`

### Task 4: Schedule diff and due timing (pure)

**Files:**
- Create: `src/domain/scheduleDiff.js`
- Test: `test/scheduleDiff.test.js`

**Interfaces:**
- Produces:
  - `snapshotOf(shifts: { id, startTime, endTime, jobId, missedReason }[], now: Date) => Snapshot` where `Snapshot = { [shiftId]: { s: ISO, e: ISO, j: jobId, m: boolean } }`, future shifts only (`startTime >= now`).
  - `diffSnapshots(before: Snapshot, after: Snapshot, now: Date) => Change[]` with `Change = { kind: 'added'|'changed'|'removed'|'missed', shift: {s,e,j}, was?: {s,e,j} }`, sorted by the shift's start; only entries future on both sides; id match first, then removed+added with equal `s,e,j` cancel; a shift whose `m` turns true is `missed`, turns false is `added`.
  - `diffHash(changes: Change[]) => string` (sha256 of a stable JSON, first 16 hex).
  - `isDue({ changedAt, firstChangedAt }, now: Date) => boolean` — `changedAt <= now − 10 min || firstChangedAt <= now − 60 min`.
  - `nextAttemptAfter(attempts: number, now: Date) => Date` — +1, +5, +30 min, then `now`.
- [ ] **Step 1: Failing tests** — `a revert sends nothing` (6–9 → 5:30–9 → 6–9: `diffSnapshots` = []); `Undo re-creates a shift with a new id: no change`; `a moved shift is one change` (same id, Thu → Sat: one `changed` with `was` on Thu); `a shift passing into the past is not reported` (snapshot taken yesterday holds a shift that started 1 h ago; diff against today's snapshot at `now`: []); `a shift far ahead isn't "added" as time passes` (same shift in both, 6 weeks out: []); `marked missed is reported as missed`; `isDue: 10 min after the last change, or 60 min after the first`; `diffHash is stable for the same changes in any input order`.
- [ ] **Step 2: Run** `node --test test/scheduleDiff.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` — Expected: pass.
- [ ] **Step 5: Commit** `"Sharing emails: the schedule difference and when it's due"`

### Task 5: Marking changes and sending change emails

**Files:**
- Create: `src/services/notify.service.js`
- Create: `src/emails/changeEmail.js` (pure: `changeEmail({ ownerName, changes, jobsById, timeZone, webUrl, stopUrl }) => { subject, html, text }`, using Task 1 blocks; subject `"<Owner> changed <n> shift(s)"`)
- Modify: `src/services/shift.service.js` (after each successful write in `createShift`, `createShiftsBulk`, `copyShifts`, `updateShift`, `deleteShift`, `deleteShifts`, `markMissed`, `clearMissed`: `markScheduleChanged(userId)`), `src/services/job.service.js` `deleteJob` (same)
- Test: `test/notify.test.js`

**Interfaces:**
- Consumes: Task 4 `snapshotOf`, `diffSnapshots`, `diffHash`, `isDue`, `nextAttemptAfter`; Task 2 `send`; Task 1 blocks.
- Produces: `markScheduleChanged(userId: string, at = new Date()) => Promise<void>` (one `updateMany` on the owner's active grants: `changedAt = at`, `firstChangedAt = COALESCE(firstChangedAt, at)` via raw SQL; errors logged, never thrown); `dueGrantFilter(now) => Prisma where` (active, granteeId set, grantee verified, owner not deleting, `changedAt` not null, not leased, `nextAttemptAt` null or ≤ now); `sendChangeEmails(now: Date) => Promise<{ sent, clean, failed, quota: boolean }>`; `reconcileAll(now) => Promise<number>` (marks `changedAt = now − 10 min` on active linked grants whose snapshot differs, so the next run sends); `takeBaseline(grantId)`.
- Flow per due grant (`isDue` in code after the DB filter): claim (`updateMany where id and (sendingUntil null or < now)` → `sendingUntil = now+2min`; count 0 = skip) → load owner's shifts → `diffSnapshots(grant.notifiedSnapshot ?? snapshotOf(current at grant creation), current)` → none: clear `changedAt/firstChangedAt/sendingUntil` → else check viewer's `shareChangeEmails`, render, `send` with key → success: `notifiedSnapshot = current`, `notifiedAt = now`, clear marks and attempts → failure: `sendAttempts++`, `nextAttemptAt = nextAttemptAfter`, `lastSendError`, release lease; a quota error stops the run (`quota: true`) without touching the remaining grants. A grant whose `notifiedSnapshot` is null (pre-existing shares) gets a baseline instead of an email.
- [ ] **Step 1: Failing tests** (pure pieces, Prisma-free) — `changeEmail lists days in order with the viewer's zone`; `dueGrantFilter excludes revoked and expired` (inspect the where object for `revokedAt: null` and the expiry `OR`); `a quota error leaves the grant changed` (inject a fake `send` that throws `{ name: 'daily_quota_exceeded' }` into `processGrant(grant, deps)` — export `processGrant` with `deps = { db, send, now }` and a minimal fake `db` object recording calls; assert no `notifiedSnapshot` update).
- [ ] **Step 2: Run** `node --test test/notify.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement**; hook `markScheduleChanged` into the writers (after the write resolves; `createShiftsBulk` once per call).
- [ ] **Step 4: Run** `npm test && npm run docs:check` — Expected: pass.
- [ ] **Step 5: Commit** `"Sharing emails: shifts mark the change, the viewer gets one email with what changed"`

### Task 6: Invite email

**Files:**
- Create: `src/emails/inviteEmail.js` (pure; two variants: account / no account; no shift details)
- Modify: `src/services/share.service.js` `createShare` (only when a new grant is created: `takeBaseline`, send invite unless the owner sent ≥ 10 invites today, set `inviteSentAt`)
- Test: `test/notify.test.js`

**Interfaces:**
- Consumes: Task 5 `takeBaseline`, Task 2 `send`.
- Produces: `inviteEmail({ ownerName, hasAccount, expiresAt, email, webUrl }) => { subject, html, text }`.
- [ ] **Step 1: Failing tests** — `invite never lists shifts`; `invite for someone without an account says to sign up with this address and links to /register?email=`; `invite shows "Until <owner> stops sharing" when it never expires`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** (send failures logged; the share is created regardless).
- [ ] **Step 4: Run** `npm test` — Expected: pass.
- [ ] **Step 5: Commit** `"Sharing emails: an invite when sharing starts"`

### Task 7: Weekly reminder

**Files:**
- Create: `src/domain/reminder.js`, `src/emails/reminderEmail.js`
- Modify: `src/services/notify.service.js` (`sendReminders(now)`)
- Test: `test/reminder.test.js`

**Interfaces:**
- Produces: `NORTH_AMERICA_ZONES` (prefixes `America/` minus South/Central America lists, plus `Canada/`, `US/`, excluding `America/Adak`, `Pacific/Honolulu`); `reminderSlot({ timeZone, now, shiftsToday: {startTime,endTime}[] }) => { day: 'tue'|'wed', at: Date } | null` (the send time today if today is Tue/Wed locally); `nextWeekRange(timeZone, now) => { from: Date, to: Date, weekStart: 'YYYY-MM-DD' }`; `reminderEmail({ name, weekDays, webUrl, stopUrl })`; `sendReminders(now) => Promise<{ sent }>` (eligible users: verified, not deleting, `weekReminder` on, zone in North America, active job, shift in last 28 days, no shift in next week, not already reminded for this `weekStart` + day; send when `now >= at`; record `remindedFor`).
- [ ] **Step 1: Failing tests** — `20:00 local on Tuesday`; `after a shift covering 20:00: 30 min after it ends` (shift 13:30–22:00 → 22:30); `a shift ending after 23:00 skips the day` (→ null); `not on Monday or Thursday`; `reminder time across DST` (Tue 3 Nov 2026 America/Toronto → 20:00 local = `2026-11-04T01:00:00Z`); `nextWeekRange gives Mon–Sun of the following week` (Tue 8 Dec 2026 → `weekStart` `2026-12-14`, to = end of Sun 20 Dec); `Europe/London is not in North America`.
- [ ] **Step 2: Run** `node --test test/reminder.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` — Expected: pass.
- [ ] **Step 5: Commit** `"Weekly reminder: next week is still empty, at 8 PM or after the evening shift"`

### Task 8: The tick, stop links and scheduling

**Files:**
- Create: `src/routes/internal.routes.js` (`POST /internal/tick`), `src/routes/emails.routes.js` (`GET|POST /emails/stop`), `src/utils/emailTokens.js`
- Modify: `src/app.js` (mount `/internal` and `/emails` before `notFound`), `src/server.js` (`scheduleEmails()` after the DB check), `src/services/notify.service.js` (`runEmailJobs(now)` = change emails → invites already sent inline → reminders; every 6 h also `reconcileAll`, tracked in memory with the last run time), `src/docs/paths/` (both routes), `README.md` / `docs/BACKEND_GUIDE.md` (cron-job.org setup: POST `<api>/internal/tick`, header `X-Tick-Secret`, three cron-job.org jobs, all UTC: `0 */6 * * *`; `0 23 * * 2,3` (Tue/Wed 23:00); `0 0-5 * * 3,4` (the same evenings after midnight UTC, i.e. Wed/Thu 00:00–05:00))
- Test: `test/emailTokens.test.js`

**Interfaces:**
- Produces: `stopToken(userId, feature: 'shareChangeEmails'|'weekReminder') => string` (HMAC-SHA256 over `userId.feature` with a key derived from `JWT_ACCESS_SECRET` + `"email-stop"`, base64url); `readStopToken(token) => { userId, feature } | null` (constant-time compare); `tickAllowed(header, secret) => boolean` (constant-time; false when secret unset); `scheduleEmails()` (if `env.emailJobsOn`: run now and every 60 s, `.unref()`, one run at a time).
- Stop page: GET shows a minimal HTML page with the feature in words and a Stop button (form POST, same token); POST turns the feature off via `mergeFeatures` and shows "Done — you won't get these any more". `List-Unsubscribe: <POST url>` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` on change and reminder emails.
- [ ] **Step 1: Failing tests** — `stop token round-trips and rejects tampering` (change one char → null); `tickAllowed is false without a secret and for a wrong one`.
- [ ] **Step 2: Run** `node --test test/emailTokens.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test && npm run docs:check` — Expected: pass. Then a local run: `EMAIL_JOBS=on EMAIL_ALLOWLIST=<Mann's address> npm run dev`, change a shift of an account shared with an allowlisted viewer, wait 10 min — Expected log: `Change email sent` once; a second wait sends nothing; `curl -X POST localhost:5001/internal/tick` without header → 404.
- [ ] **Step 5: Commit** `"Emails: the tick, stop links, and the jobs running every minute"`

### Task 9: Web — time zone, switches, register prefill

**Files (web repo):**
- Modify: `src/lib/features.ts` (two switches: "Email me when a shared schedule changes" → `shareChangeEmails`; "Remind me when next week is empty" → `weekReminder`; include in `EVERYTHING_ON` as true)
- Modify: `src/interfaces/user.d.ts` (`timeZone?: string | null`, the two feature keys)
- Modify: the signed-in shell (`src/components/shell/AppShell.tsx`): once per session, if `user.timeZone !== deviceTimeZone()`, `PATCH /auth/profile { timeZone }` (errors ignored)
- Modify: the register page under `src/app/(auth)/register/` to prefill the email from `?email=`
- [ ] **Step 1:** Implement (no unit runner in web; the e2e `features.mjs` covers Settings — add the two labels to its Settings check).
- [ ] **Step 2: Run** `npm run typecheck && npm run lint` — Expected: clean. `node e2e/features.mjs` — Expected: the Settings step lists both new switches.
- [ ] **Step 3: Commit** (web) `"Settings: email switches; the app reports its time zone"`
