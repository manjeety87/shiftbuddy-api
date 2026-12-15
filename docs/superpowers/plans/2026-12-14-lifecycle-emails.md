# Lifecycle emails Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** The 8 emails in the spec, each sent once (or weekly), capped, stoppable.
**Spec:** `docs/superpowers/specs/2026-12-14-lifecycle-emails-design.md`

## Global Constraints
- New table `lifecycle_emails` only; jobs skip on P2021 (before the migration).
- Cap: check-ins (#1,#3,#4,#6,#7) ≤1 per user per 3 days. ≤20 per run. Quota → stop.
- No promotional content. Stop link on every switchable email.

## Review Focus
- A user who verified and added a shift never gets #3/#4 (test).
- Two check-ins due at once → only one goes; the other waits 3 days (test).
- #5 only with shifts next week, once per week, in their zone (test).
- #8 not on the first sign-in and not for a device type already signed in (test).
- Turning a switch off stops that email (test).

### Task 1: domain — `src/domain/lifecycle.js`
`dueCheckIn(user, facts, now) → kind | null` (facts: createdAt, verifiedAt(welcomedAt), shiftCount, firstShiftAt, lastActiveAt, sent: {kind:key}), `capOk(lastCheckInAt, now)`, `previewSlot` (reuse reminder logic at 18:00), `deviceOf(userAgent) → "Chrome on Windows"`, `isNewDevice(ua, otherUAs)`.

### Task 2: table + emails — migration `20261214140000_lifecycle_emails`, `src/emails/lifecycleEmails.js` (confirm, getStarted, lastNudge, weekAhead, question, winBack, newSignIn), welcome rewritten; feature defaults `tipsEmails`, `weeklyPreview`, `signInAlerts`; stop tokens accept them.

### Task 3: runner — `src/services/lifecycle.service.js` `sendCheckIns`, `sendWeekPreviews`; wired into `runEmailJobs`; `sendSignInAlert` from `startSession` callers.

### Task 4: web — Settings switches for the three; e2e features step updated.

### Task 5: guide (cron lines, env FEEDBACK_REPLY_TO), backlog, live render check, suites, push.
