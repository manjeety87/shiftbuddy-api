# Error tracking & triage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Calm errors everywhere, every unexpected error stored and grouped, a triage agent that emails Mann only real bugs (≤5/day), an admin-only Errors page.

**Architecture:** Pure domain modules (scrub/fingerprint, rule triage, prompt/parse) under `src/domain/`; one recording service with an in-process queue that never throws; triage + alert run inside the existing `runEmailJobs` loop; admin routes gated by `ADMIN_EMAILS`. Web: a wake gate in `lib/api.ts`, a reporter, error boundaries, an `/admin/errors` page.

**Tech Stack:** Node/Express 5, Prisma 6 (Neon), Gemini via `generateWithFallback`, Resend + existing MJML template; Next.js 16 / React 19.

**Spec:** `docs/superpowers/specs/2026-12-10-error-tracking-design.md`

## Global Constraints

- Recording never throws and never delays a response; if the tables don't exist yet (prod before migration) it logs once and carries on.
- Scrub before storing: emails, bearer tokens, JWTs, passwords, Authorization/Cookie values, long hex/base64 → `[removed]`. Never store request bodies.
- Verdicts exactly `bug` | `noise` | `watch`. Email only for `bug` (new or regression), at most **5 per UTC day**, to `ALERT_EMAIL`.
- Triage at most **3 groups per run**; rules before the model; Gemini busy → stay untriaged.
- Samples: last **10** per group. Non-bug groups untouched **30 days** are deleted (6-hourly).
- Watch → re-triage at **20 occurrences within an hour**; untriaged **50 in an hour** → one "untriaged spike" email (cap applies).
- Browser reports: `POST /api/errors`, no sign-in required, body ≤ **4 KB**, **10/minute** per IP/user.
- Copy: 500s read "Something went wrong on our side. We've been told — try again in a moment."; waking banner "Waking up ShiftBuddy… this can take up to a minute." after **~3 s**; wake wait up to **~70 s**.
- No new columns on existing tables (prod can deploy before its migration).

## Review Focus

- A crash inside the recorder itself (DB down, table missing) must not crash the request or loop → test: recorder with a throwing db resolves and logs.
- The same bug from many users must be one group (ids/emails/numbers in messages) → fingerprint test with differing ids.
- A secret inside an error message/stack must not be stored → scrub test with JWT, email, Bearer.
- Saves must never be sent twice by the wake logic → web: a save during wake goes out once (e2e).
- The 6th bug in a day must wait, not email → alert cap test.

---

### Task 1: Scrub and fingerprint (domain)

**Files:** Create `src/domain/errorFingerprint.js`; Test `test/errorFingerprint.test.js`

**Produces:** `scrub(text: string, max?: number) → string`; `normalizeMessage(message) → string` (numbers/uuids/hex/emails/quoted → placeholders); `topFrameOf(stack: string) → string|null` (first frame under `src/` or app chunk, as `file:line`, path relative to repo); `fingerprintOf({ source, kind, name, message, topFrame, where }) → string` (sha256 hex, 32 chars).

- [ ] Tests: scrub removes `eyJ…` JWT, `Bearer abc…`, `a@b.com`, `password=…`, 40+ char hex; fingerprint equal for "Shift 3f2a…-uuid not found" vs another uuid, and for "took 1234ms" vs "took 99ms"; differs by `where`; topFrameOf picks `src/services/x.js:12` over `node_modules`.
- [ ] Implement, run `node --test test/errorFingerprint.test.js`, commit.

### Task 2: Rule triage + agent prompt/parse (domain)

**Files:** Create `src/domain/errorTriage.js`; Test `test/errorTriage.test.js`

**Produces:** `ruleVerdict({ source, kind, name, message, code, status }) → { verdict, reason } | null` — noise for Prisma P1001/P1002/P1008/P1017, PrismaClientInitializationError, ECONNRESET/ETIMEDOUT/ENOTFOUND/EAI_AGAIN, "Can't reach database", Gemini 429/503/busy/RESOURCE_EXHAUSTED, Resend quota/rate names, AbortError, ChunkLoadError/"Loading chunk", browser "Failed to fetch"/"NetworkError"/"Load failed"; `kind === 'notFound'` → watch. `triagePrompt({ group, samples, sourceContext }) → string`; `parseTriage(text) → { verdict, summary, cause, fix, confidence } | null` (tolerates code fences; rejects unknown verdicts); `TRIAGE_SCHEMA` (Gemini responseSchema).

- [ ] Tests: each rule family → noise; notFound → watch; a TypeError → null; parseTriage on fenced JSON, on bad verdict → null; prompt contains where/stack/source and the bug/noise/watch definitions and "when unsure between bug and watch, choose watch".
- [ ] Implement, run, commit.

### Task 3: Tables + recorder

**Files:** Modify `prisma/schema.prisma`; Create `prisma/migrations/20261210120000_error_tracking/migration.sql`, `src/services/errorLog.service.js`; Test `test/errorLog.test.js`

**Produces:** models `ErrorGroup` (`error_groups`: id uuid, fingerprint unique, source, kind, name, message, where, topFrame?, count int, hourStart, hourCount int, firstSeen, lastSeen, status default 'open', verdict?, triage Json?, triagedAt?, emailedAt?, regression bool default false, createdAt/updatedAt; index (status, verdict), (lastSeen)) and `ErrorSample` (`error_samples`: id, groupId FK cascade, at, stack?, userId?, release?, userAgent?, statusCode?, extra Json?; index (groupId, at)).
`recordError(input, deps?) → Promise<void>` where input `{ source:'api'|'web', kind:'crash'|'notFound', error?, name?, message?, stack?, where, userId?, release?, userAgent?, statusCode? }`; `recordErrorAsync(input)` (fire-and-forget, logs failures once per minute). Upsert by fingerprint: count+1, lastSeen, hour window (reset when >1h), a `resolved` group reopens with `regression:true, verdict:null`; insert sample; delete samples beyond 10.

- [ ] Tests with a fake db: first occurrence creates group+sample; second increments count and hourCount; resolved → open + regression + verdict null; muted stays muted; throwing db → resolves, no throw; samples trimmed to 10 (deleteMany called with the 11th+).
- [ ] Write migration SQL by hand (no `prisma format`), `npx prisma migrate deploy` (dev, direct URL per BACKEND_GUIDE), `npx prisma generate`, run tests, commit.

### Task 4: Errors arrive (API hooks + browser endpoint)

**Files:** Modify `src/utils/errorHandler.js`, `src/server.js`, `src/services/notify.service.js` (runEmailJobs catch), `src/app.js`; Create `src/routes/errors.routes.js`, `src/validation/errors.validation.js`; Modify `src/middleware/rateLimiter.js`, `src/docs/paths/other.js`; Test `test/errors.route.test.js`

**Produces:** 500 path calls `recordErrorAsync({ source:'api', kind:'crash', error, where: \`${req.method} ${req.route?.path ? req.baseUrl + req.route.path : req.path}\`, userId: req.user?.id, statusCode:500, release })` and answers the new copy; DB-down 503 recorded too. `unhandledRejection`/`uncaughtException` (the latter logs, records, then exits after 1 s as today's behaviour demands). `POST /api/errors` body `{ kind:'crash'|'notFound', name?, message, stack?, page, release? }` (≤4 KB, zod), optional auth (reads token if present, never 401s), `errorReportLimiter` 10/min → 204.

- [ ] Tests: validation rejects >4 KB and missing page; the 500 message copy; an `ApiError` 4xx is not recorded (spy).
- [ ] Implement, docs:check, run all tests, commit.

### Task 5: Triage runner

**Files:** Create `src/services/errorTriage.service.js`; Modify `src/services/notify.service.js` (call in runEmailJobs, before reminders); Test `test/errorTriage.service.test.js`

**Produces:** `triagePending({ db, generate, readSource, now }) → { triaged }`: picks ≤3 open groups where `verdict` is null, or `verdict='watch'` and `hourCount>=20` and not re-triaged this hour; rule first; else `generate(prompt)` (Gemini JSON) with `readSource(topFrames)` → ±12 lines from disk (repo root, only `src/` paths); saves verdict/triage/triagedAt; Gemini error → leave untriaged. `sourceContext(stack) → string` reads up to 3 in-app frames.

- [ ] Tests (fakes): rule noise without calling generate; agent bug saved with fix; generate throws → unchanged; watch at 20/h re-triaged once; at most 3 per run.
- [ ] Implement, run, commit.

### Task 6: Bug email + retention

**Files:** Create `src/emails/bugEmail.js`, `src/services/errorAlert.service.js`; Modify `src/config/envSchema.js` (`ALERT_EMAIL`, `ADMIN_EMAILS`), `src/services/notify.service.js` (call after triage; retention in the 6-hourly reconcile); Test `test/errorAlert.test.js`

**Produces:** `bugEmail({ group, webUrl }) → { subject:'Bug: <summary>', html, text }` (where, count, first/last seen, cause, fix marked "Suggested fix (<confidence> confidence)", stack top, regression label, button "Open in ShiftBuddy" → `${webUrl}/admin/errors/${id}`); `sendBugAlerts({ db, send, now }) → { sent }`: groups `verdict='bug' && emailedAt null && status open`, plus untriaged spikes (`verdict null && hourCount>=50`), capped so today's (UTC) emailed count ≤5; sets emailedAt; idempotency key `error-alert/${id}/${triagedAt}`; no ALERT_EMAIL → skip. `pruneErrors({ db, now })` deletes non-bug groups with lastSeen < now−30d.

- [ ] Tests: 6 bugs → 5 sent, 6th waits; already-emailed skipped; regression re-sends (emailedAt cleared on reopen — assert recorder clears it); spike fallback; no ALERT_EMAIL → 0; email html escapes message.
- [ ] Implement, run, commit.

### Task 7: Admin API

**Files:** Create `src/middleware/requireAdmin.js`, `src/routes/adminErrors.routes.js`, `src/services/adminErrors.service.js`; Modify `src/services/auth.service.js` (`toPublicUser` adds `isAdmin`), `src/app.js`, docs; Test `test/adminErrors.test.js`

**Produces:** `isAdminEmail(email, env) → boolean`; `GET /api/admin/errors?filter=open|bugs|noise|all` → `{ groups: [...summary fields] }` newest lastSeen first (≤100); `GET /api/admin/errors/:id` → group + samples; `PATCH /api/admin/errors/:id` `{ status:'open'|'resolved'|'muted' }`; `POST /api/admin/errors/:id/triage` (clears verdict → next run). Non-admin → 404 (not 403: the page doesn't exist for them).

- [ ] Tests: isAdminEmail case-insensitive, list parse of env; toPublicUser.isAdmin; validation of status.
- [ ] Implement, docs:check, run, commit.

### Task 8: Web — wake gate, banner, copy

**Files:** Modify `src/lib/api.ts`; Create `src/lib/wake.ts`, `src/components/WakeBanner.tsx`; Modify `src/app/layout.tsx` (banner + warm-up), e2e `e2e/wake.mjs`

**Produces:** `ensureAwake(): Promise<void>` (one promise per visit; polls `/api/health` with backoff 1,2,3,5,5… s up to 70 s; resolves on 200); `useWaking(): boolean` (true after 3 s of waiting). `request()` awaits `ensureAwake()` before the first call; a read failing with no response or proxy 502/503/504 (non-JSON) resets the gate and retries once; writes never retried.

- [ ] e2e: route `/api/health` to fail for 5 s then succeed → banner shows, then the page loads; a save during the wait is sent exactly once (count route hits).
- [ ] Implement, tsc/lint, run e2e, commit.

### Task 9: Web — reporting and error screens

**Files:** Create `src/lib/errorReport.ts`, `src/components/ErrorReporter.tsx`, `src/app/global-error.tsx`, `src/app/(auth)/error.tsx`; Modify `src/app/(app)/error.tsx`, `src/app/not-found.tsx` (client child reports), `src/app/layout.tsx`

**Produces:** `reportError({ kind, error?, message?, page })` (dedupe same message+page for 60 s, fire-and-forget POST with `keepalive`, release from `NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA`); `<ErrorReporter/>` attaches `window.onerror` + `unhandledrejection` once.

- [ ] e2e step: visiting an unknown page while signed in posts a `notFound` report; a thrown render error shows the boundary and posts a `crash` report.
- [ ] Implement, run, commit.

### Task 10: Web — Errors page

**Files:** Create `src/app/(app)/admin/errors/page.tsx`, `src/app/(app)/admin/errors/[id]/page.tsx`, `src/features/admin/ErrorsPage.tsx`, `src/features/admin/ErrorDetail.tsx`, `src/lib/adminErrors.ts`; Modify `src/interfaces/user.d.ts` (`isAdmin?: boolean`)

**Produces:** list with filter tabs (Open, Bugs, Noise, All), rows: verdict badge, summary or message, where, count, last seen; detail: cause, fix, samples, buttons Resolved / Mute / Triage again. Non-admin → `notFound()`.

- [ ] e2e (admin via `ADMIN_EMAILS` on local API = the test account): seeded group shows, Resolved changes status.
- [ ] Implement, run, commit.

### Task 11: Docs, live check, ship

- [ ] BACKEND_GUIDE §7b (errors, env `ALERT_EMAIL`, `ADMIN_EMAILS`, keep-awake cron optional), backlog.
- [ ] Live check on dev DB: throw a test error through a temporary route? — no: call `recordError` + `triagePending` + `sendBugAlerts` with the real Gemini and Resend (ALERT_EMAIL = Mann) once, read the email.
- [ ] Full suites (api tests, docs:check, web tsc/lint, e2e), final self-review, push dev → staging → main; verify prod health version.
