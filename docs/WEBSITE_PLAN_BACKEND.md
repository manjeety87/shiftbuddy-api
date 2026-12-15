# ShiftBuddy API: backend part of the website plan

Written 2026-12-14. The full plan (goal, pages, design, SEO, phases) is in the web repo: `../shiftbuddy-web/docs/WEBSITE_PLAN.md`. Read its sections 1, 2 and 11 first. This file is only the backend half. Goal: real users, with Teams (manager features) added later.

Do not invent the domain; use placeholders until the owner gives the real one. Work one item at a time and stop for review after each.

## 0. State of the repo when this was written

The working tree has uncommitted session-grace work (`prisma/schema.prisma`, `src/services/session.service.js`, `src/domain/sessionGrace.js`, `test/sessionGrace.test.js`, `prisma/migrations/20261214130000_session_grace/`). Leave it alone. Do not commit it together with website work.

## 1. Why the backend is involved

The marketing site is static and calls no API. Three things still need the backend:

1. A waitlist: an email form on `/teams` ("Teams is coming") and for the mobile app ("mobile coming").
2. A way for the owner to see who signed up.
3. Settings that change when a custom domain is bought.

## 2. Waitlist endpoint

Follow `docs/BACKEND_GUIDE.md` section 5 ("Adding an endpoint"), the conventions in section 4 and the security checklist in section 6.

`POST /api/waitlist` (public, no sign-in)

- Body: `{ email, source, website? }`. `email`: trimmed, lower-cased, valid, at most 254 characters. `source`: `teams` or `mobile`. `website`: a hidden honeypot field; a real person leaves it empty.
- Responses: `204` for every valid request, including an email that is already on the list and a filled honeypot (store nothing in that case). Never reveal whether an address is already signed up. `400` for an invalid body (use the existing `validate` middleware and a zod schema in `src/validation/waitlist.validation.js`). `429` from the limiter.
- Limiter: a new `waitlistLimiter` in `src/middleware/rateLimiter.js`, built with `createLimiter`, about 5 requests per hour per IP. Public routes are counted per IP there already.
- Storage: a new Prisma model `WaitlistEntry` with `email`, `source`, `createdAt` and a unique pair on `email` plus `source`. Follow the id and naming conventions of the existing models. Add a migration.
- Do not send any email at launch. Sending to unverified addresses is an abuse risk. If a confirmation or announcement email is added later, use double opt-in, the existing Resend setup and an unsubscribe link, and check Canada's anti-spam law (CASL) first.
- Never put the email address in an error report or a log line. Check that the error scrubber covers it.
- Wire it in `src/app.js` (`app.use('/api/waitlist', ...)`) and add `src/routes/waitlist.routes.js`, `src/controllers/waitlist.controller.js` and `src/services/waitlist.service.js` like the other features.

## 3. API docs and tests

- `npm run docs:check` fails when a route has no OpenAPI entry. Add the entry to `src/docs/paths/other.js` with a `summary` and a `description`. A route inside `router.post('/', ...)` is detected by that script's pattern, so keep the existing style.
- Add `test/waitlist.test.js` (run with `npm test`): valid sign-up, duplicate sign-up (still 204, one row), honeypot filled (204, no row), bad email (400), unknown source (400), rate limit (429; remember `RATE_LIMIT_SCALE` multiplies limits outside production).
- Before finishing: `npm test` and `npm run docs:check` both pass.

## 4. Owner view of the waitlist

- Add permission `waitlist:read` to `src/domain/permissions.js` for `owner` and `admin` (deny by default is the existing rule).
- `GET /api/admin/waitlist` behind the existing admin middleware and `adminLimiter`: counts per source and the newest entries first, paged. Document it and test it.
- The web page `/admin/waitlist` is built in the web repo.
- Waitlist emails are personal data. Support deleting an entry on request, and say how long they are kept on the privacy page.

## 5. When the custom domain is bought

None of this is code unless noted. Do it before real users arrive.

- Render: set `WEB_APP_URL` to the new site (emails use it for buttons and links). Add the new origin to `CORS_ORIGIN`. The web app reaches the API through its own `/api/*` rewrite, so the refresh cookie stays first-party and `COOKIE_SAMESITE` does not need to change.
- Everyone is signed out once, because the refresh cookie belongs to the old address. Acceptable with 2 users; not later.
- Google sign-in: add the new domain to the allowed origins and redirect settings of the OAuth client behind `GOOGLE_CLIENT_ID`. Apple sign-in: add the new domain wherever web sign-in is configured.
- Email: if mail should come from the new domain, verify the domain in Resend (SPF and DKIM records) first.
- Vercel (web repo): redirect the old vercel.app address to the new domain.
- Optional: a cron-job.org call to `GET /health` every 10 minutes (7 AM to 1 AM) keeps the free server mostly awake. The marketing site must still work when the server sleeps.

## 6. Production steps (the owner runs these, not Claude Code)

- The migration: `cd ~/Dev/shiftbuddy-api && DATABASE_URL='<production direct URL>' npx prisma migrate deploy`. The owner pastes the URL into the terminal himself, as was done for the errors tables.
- Render environment changes from section 5.

## 7. Done when

- `POST /api/waitlist` works on production and the owner can see entries.
- `npm test` and `npm run docs:check` pass; `docs/BACKEND_GUIDE.md` has a short note on the waitlist.
- The web form, the admin page and the privacy text match what this endpoint really does.
