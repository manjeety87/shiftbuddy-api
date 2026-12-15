# Lifecycle emails — design

Date: 2026-12-14 · Approved by Mann (all 8; weekly preview on by default)

## Why

People sign up and never come back, or use it for a week and drift away; nobody hears
how it's going. Research (ProductLed, Arcade, Helply, Sequenzy, Userpilot, OneSignal,
Grammarly teardown; CASL guidance from the CRTC): emails triggered by what a person did,
each with one goal and a stop condition, few rather than many, and nothing promotional
(CASL: commercial content needs express consent).

## The emails

| # | Email | When | Stops | Switch (Settings › Features) |
|---|---|---|---|---|
| 1 | Confirm your email | 24 h after sign-up, not verified (once) | verified | — (one-off, about their account) |
| 2 | Welcome (rewritten) | on verification (exists) | — | — |
| 3 | Get started | 48 h after verification, no shift yet | a shift exists | `tipsEmails` |
| 4 | Last nudge | 7 days after verification, still no shift (once) | then nothing more | `tipsEmails` |
| 5 | Your week ahead | Sunday 6 PM local (or 30 min after a shift covering 6 PM), if next week has shifts | switch off | `weeklyPreview` (on) |
| 6 | A question from Mann | 14 days after their first shift (once), reply-to `FEEDBACK_REPLY_TO` | — | `tipsEmails` |
| 7 | Win-back | 30 days with no sign-in activity, had shifts (once per quiet spell) | — | `tipsEmails` |
| 8 | New sign-in | a new device or browser signs in (not the first ever, not a device type already signed in) | — | `signInAlerts` (on) |

- **Frequency cap**: #1, #3, #4, #6, #7 at most one per person every 3 days (the earliest-due
  first; the rest wait). #5 is weekly by nature; #8 is security — neither counts.
- **Who**: verified accounts not being deleted (except #1). #5 needs a North American time
  zone (like the Tuesday reminder). #6 needs `FEEDBACK_REPLY_TO` set (else skipped).
- **Never twice**: a new table `lifecycle_emails` (userId, kind, key, sentAt; unique on the
  three) — `key` is `once`, the week's Monday for #5, the last-activity day for #7. New table
  only: deploying before the migration can't break sign-in (jobs just skip).
- **Template**: the same ShiftBuddy email; a stop link on every one with a switch; plain
  copy, no offers. #6 reads like a note from a person.
- **Sending**: inside the email jobs (`EMAIL_JOBS`), after change emails and invites, at
  most 20 lifecycle emails a run; Resend quota → stop, retry next run. #8 is sent at sign-in
  (fire-and-forget).
- **Cron**: the Sunday window needs two more cron-job.org pings (UTC): `0,30 20-23 * * 0`
  and `0,30 0-4 * * 1` (6 PM from Newfoundland to Alaska). Documented in the guide.

## Content

- #1 "Confirm your email to keep your account": button → `/settings` (Verify email there).
- #2 Welcome: one action — "Add your first shift — or scan a photo of your schedule";
  button → `/shifts`.
- #3 "Your first shift takes 30 seconds": the two ways (type it, scan a photo); button → `/shifts`.
- #4 "Still want ShiftBuddy?": one line, the same button, "this is the last of these".
- #5 "Your week ahead": day tiles for each day with shifts (job colour, times), total hours,
  estimated pay when the pay feature is on, clashes when any; button → `/home`.
- #6 "How's ShiftBuddy working for you?": three short lines, "just reply".
- #7 "Your schedule is still here": how many shifts they have on record; button → `/home`.
- #8 "New sign-in to ShiftBuddy": device (browser, system), time; "If it wasn't you,
  change your password — it signs every device out"; button → `/settings` (devices).

## Calls made

Weekly preview on by default (Mann); `tipsEmails` groups 3/4/6/7 so one switch stops the
check-ins; activation = has a shift; inactivity = no session used for 30 days.
