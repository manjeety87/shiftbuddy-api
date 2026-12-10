# Errors: friendly everywhere, recorded, and triaged by an agent — design

Date: 2026-12-10 · Status: draft for Mann's approval · Repos: api (most of it), web

## Why

Mann runs ShiftBuddy alone on free hosting. Today an unexpected error is a line in
Render's logs that nobody reads, and some screens show alarming messages for things
that aren't broken. He wants:

- every failure, front or back, to look calm and say what to do;
- every error kept in one place he can look at;
- to be **told only when it matters**: a real bug in our code, with what broke, where,
  and a suggested fix — not the free database blinking, which he can't do anything about.

Success: the next real bug reaches his inbox within minutes with enough to fix it, and
nothing he can't act on ever does.

## Goals

1. No raw or scary error reaches a person; every failure has a clear next step.
2. The server waking up (free Render: ~50–60 s after 15 idle minutes) reads as
   "waking up", never as "can't reach ShiftBuddy".
3. Every unexpected error (API and browser) is stored, grouped by kind, with counts.
4. A triage agent classifies each new kind once: **bug** (email Mann), **noise** (keep,
   stay quiet), **watch** (keep, quiet unless it spikes).
5. An Errors page, visible only to Mann, to read, resolve and mute them.
6. Unknown pages: friendly everywhere; repeated 404s are recorded (broken links), never emailed.

## Non-goals

- Performance monitoring, tracing, session replay.
- Paging/SMS/Slack. Email only.
- Auto-fixing code or opening pull requests.

## Anti-goals (failure even if it "works")

- Mann gets emails he can't act on (alert fatigue — the whole point is the filter).
- Error emails use up the Resend quota that OTP codes and sharing emails need.
- Triage burns the Gemini free quota the assistant needs.
- Stored errors leak people's data (emails, tokens, passwords, shift notes).

## Constraints

- Free tiers: Resend 100 emails/day (shared), Gemini free quota (shared with the
  assistant), Neon free Postgres (small: keep rows few), Render free (sleeps).
- Production schema changes need `prisma migrate deploy` on the production database,
  which Mann runs (or shares the URL, then rotates the password).
- No third-party error service (decided: approach 1).

## Approaches considered

1. **Own system** — Postgres tables, browser report endpoint, admin page, Gemini triage,
   capped email. **Chosen**: free, one place, the agent and page Mann asked for, data stays ours.
2. Sentry free (5,000 errors/month) + our agent via webhook — less to build, but data at a
   third party, a cap, uncertain free webhooks, and its own AI (Seer) is paid.
3. Email every crash from the logs — rejected: exactly the noise Mann doesn't want.

## Design

### 1. What the person sees (web)

- **Waking up.** `lib/api.ts` keeps one "is the server up?" promise per visit. Until the
  server has answered once, every request — reads and saves — first waits for
  `GET /api/health` to succeed (retried with backoff for up to ~70 s), then goes out
  **once**. While that wait passes ~3 s, a small banner says *"Waking up ShiftBuddy… this
  can take up to a minute."* After the server has answered, a read that fails with no
  response or a proxy 502/503/504 (not one of our JSON errors) re-enters the same wait
  and is retried once; a save is never retried on its own (no double saves) — the person
  sees *"ShiftBuddy isn't answering. Check your connection, then try again."*
- **Warm-up ping.** The app shell fires `GET /api/health` on load (not awaited), so the
  server starts waking while the page draws.
- **Error screens.** Add `app/global-error.tsx` (root shell crash) and an `error.tsx`
  for the sign-in pages; all boundaries report what happened (§3) and offer Try again /
  Back to Home. Copy stays calm: *"Something went wrong on our side. We've been told."*
- **500s from the API** read *"Something went wrong on our side. We've been told — try
  again in a moment."* (it is true now: it's recorded).
- **Unknown pages**: as today (signed in → the 404 page; signed out → login). The 404 page
  reports the path (§3) so broken links show up.

### 2. What is stored (api, Postgres)

`ErrorGroup` — one row per kind of error:
`id, fingerprint (unique), source ('api'|'web'), kind ('crash'|'notFound'), name,
message (scrubbed, ≤500), where (route like "PATCH /api/shifts/:id" or page "/shifts"),
topFrame (file:line), count, firstSeen, lastSeen, status ('open'|'resolved'|'muted'),
verdict (null|'bug'|'noise'|'watch'), triage (JSON: summary, cause, fix, confidence),
triagedAt, emailedAt, lastSpikeAt`.

`ErrorSample` — the last 10 occurrences per group (older ones deleted):
`groupId, at, stack (scrubbed, ≤4 KB), userId (nullable), release (deployed commit),
userAgent (web), status code, requestId`.

**Fingerprint**: error name + message with numbers, ids, uuids, emails and quoted values
replaced by placeholders + top in-app stack frame + where. Same bug from many people =
one group.

**Scrubbing** before anything is stored: emails, bearer tokens, JWTs, passwords,
`Authorization`/`Cookie` values, long hex/base64 strings → `[removed]`. Request bodies
are never stored.

**Retention**: samples beyond 10 per group are deleted on write; groups untouched for
30 days and not `bug` are deleted by the existing 6-hourly job.

### 3. How errors arrive

- **API**: the error handler records every non-`ApiError` (the 500 path) and every
  database-down 503 (as known noise, §4); `unhandledRejection`/`uncaughtException` and
  failures inside background jobs (email jobs, tick) are recorded too. Recording never
  throws and never delays the response (fire-and-forget, in-process queue).
- **Web**: `POST /api/errors` (no sign-in needed — sign-in pages break too) with
  `{ kind, name, message, stack, page, release }`; userId attached when a token is
  present. Sent from error boundaries, `window.onerror`, `unhandledrejection`, and the
  404 page. Limits: 4 KB body, 10 reports/minute per IP and per user, dedupe identical
  reports in the browser for 1 minute. API errors the browser already got (4xx/5xx JSON)
  aren't re-reported — the API recorded the 5xx itself.

### 4. Triage (the agent)

Runs inside the existing email job (every minute while awake, and on the cron tick), at
most 3 groups per run, oldest first.

1. **Rules first, no model**: known infrastructure noise is classified without a model
   call — database unreachable (Prisma P1001/P1002/P1017, connection reset/timeout),
   Gemini 429/503/"busy", Resend quota/rate errors, upstream timeouts, browser network
   failures, `ChunkLoadError` after a deploy, aborted requests. Verdict `noise`, reason
   recorded. 404s → `watch`.
2. **The agent** for anything else, once per new group (and again on regression): Gemini
   gets the scrubbed message, the stack, where, count, release, and **the source lines
   around the top in-app frames** (±12 lines, read from the deployed code on disk). It
   answers in a fixed JSON shape: `verdict` (bug/noise/watch), `summary` (one line),
   `cause`, `fix` (concrete: file, what to change), `confidence` (low/medium/high).
   Guidance in its prompt: *bug* = our code is wrong and a change would stop it;
   *noise* = outside our control or self-healing; *watch* = can't tell yet. When unsure
   between bug and watch → watch.
3. **Escalation**: a `watch` group that reaches 20 occurrences within an hour is
   re-triaged with that fact; a `resolved` group that happens again reopens as a
   **regression** and is re-triaged.
4. If Gemini is busy/out of quota, the group stays untriaged and is tried next run (no
   email without a verdict — except §5's fallback).

### 5. The email

- To `ALERT_EMAIL` (Mann's address, env), only for verdict **bug** (new or regression).
- **At most 5 a day** (UTC day); past the cap, bugs wait in the page and are listed in
  the next day's first email. Idempotency key per group + verdict time.
- Same template as every other ShiftBuddy email: subject *"Bug: <summary>"*; body: where,
  how often, since when, the agent's cause and fix (marked as a suggestion, with its
  confidence), the top of the stack, and a button **"Open in ShiftBuddy"** to the
  group's page.
- Fallback: a group with 50+ occurrences in an hour that couldn't be triaged (Gemini down)
  sends one "untriaged spike" email — the cap still applies.

### 6. The Errors page (web, Mann only)

- `ADMIN_EMAILS` env on the API; `/auth/me` returns `isAdmin`; API routes under
  `/api/admin/errors` check it (403 otherwise). The web page `/admin/errors` isn't in the
  navigation; a non-admin gets the normal 404.
- List: verdict badge, summary (or message), where, count, last seen, status; filters:
  open/bugs/noise/all. Detail: the agent's cause and fix, samples (time, release, user
  id, browser), and buttons **Resolved**, **Mute**, **Triage again**.

### 7. Keeping the server awake (optional, Mann's call)

cron-job.org pings `GET <prod>/health` every 10 minutes from 07:00 to 01:00 Toronto time
(~18 h/day ≈ 540 of the 750 free instance-hours/month; the dev service keeps sleeping).
Documented in BACKEND_GUIDE; nothing in code depends on it. The waking banner (§1)
covers the hours it sleeps.

## Decided by Mann

- Approach 1 (own system). Email straight away for each new bug, at most 5 a day.
- Unknown pages are part of this.

## Calls made by Claude (correct any)

- Verdicts bug / noise / watch; rules before the model; watch → bug only on evidence.
- 10 samples per group, 30-day retention for non-bugs; 3 triages per run.
- 5 error emails a day is ≤5% of Resend's daily 100: no separate quota guard (we can't
  read Resend's count on the free plan).
- Web stacks are minified (no source maps on Vercel's free build output we'd upload), so
  web errors are triaged from the message, page, component names and release; the agent
  says so and leans to *watch* unless the cause is plain.
- Until the server has answered once per visit, every request waits for it to wake;
  saves are never retried automatically.- `/api/errors` accepts reports without sign-in, rate-limited and size-capped.
- Admin by `ADMIN_EMAILS`, page hidden from navigation.
- Keep-awake ping is documented, not required.

## Left to the builder

Exact table/column names and indexes, the backoff curve, the scrubbing regexes, the
banner's look within the existing design system, and the Gemini model order for triage
(reuse the assistant's fallback list).
