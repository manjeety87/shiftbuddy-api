# ShiftBuddy API: project notes for Claude Code

Read `docs/BACKEND_GUIDE.md` before changing anything, especially section 5 (adding an endpoint), section 6 (security) and section 7 (environment variables, names only).

## Website work

Follow `docs/WEBSITE_PLAN_BACKEND.md`. The frontend half is in the web repo: `../shiftbuddy-web/docs/WEBSITE_PLAN.md`.

- Work one item at a time and stop for my review after each.
- Do not invent the domain, prices, user counts or ratings. Use placeholders until I give real values.
- Leave the uncommitted session-grace changes alone and do not commit them with website work.
- Every new route needs an OpenAPI entry and a test. Before finishing run `npm test` and `npm run docs:check`.
- Never run a production migration or touch production settings. Give me the exact command and I run it myself. Never print or commit values from `.env`.
- Do not commit unless I ask.
- When an item is done, add one dated log line to section 0 of `../shiftbuddy-web/docs/WEBSITE_PLAN.md` if you can reach it; otherwise tell me the line to add. The web plan is the single source of truth; if this repo's plan file disagrees with it, tell me.
