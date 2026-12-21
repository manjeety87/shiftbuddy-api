const share = require('../../validation/share.validation');
const geocode = require('../../validation/geocode.validation');
const transit = require('../../validation/transit.validation');
const { errorReportSchema, errorListQuerySchema, errorStatusSchema } = require('../../validation/errors.validation');
const { scanUsageQuerySchema } = require('../../validation/ocr.validation');
const { joinWaitlistSchema } = require('../../validation/waitlist.validation');
const { grantSchema } = require('../../validation/admin.validation');
const { addressSchema, importStatusSchema } = require('../../validation/emailImport.validation');
const { op, ok, ref, errors, error, pathParam } = require('../helpers');

module.exports = {
    // ── Shifts from email ───────────────────────────────────────────────────
    '/email-import': {
        get: op({
            tag: 'Shifts from email',
            summary: 'Your forwarding address and the schedule emails waiting for review',
            description:
                '`enabled` false: the server has no inbound domain yet (no address can be made). `address` is null until POST /email-import/address. ' +
                '`confirmation`: Gmail’s “confirm forwarding” email, as its link and code. `imports`: pending ones, newest first, each with shifts (UTC) and a `suggestedJobId` per shift. ' +
                'Nothing is saved as a shift until the app sends them to POST /shifts/bulk.',
            responses: { ...ok('Shifts from email', { type: 'object', additionalProperties: true }) },
        }),
    },
    '/email-import/address': {
        post: op({
            tag: 'Shifts from email', body: addressSchema,
            summary: 'Make your private forwarding address, or replace it',
            description: 'Without `rotate`, returns the address you have (making one the first time). With `rotate: true`, a new one replaces it and the old one stops working; Gmail asks to confirm again.',
            responses: { ...ok('Shifts from email', { type: 'object', additionalProperties: true }), ...errors.validation, ...error(503, 'Not switched on on this server') },
        }),
    },
    '/email-import/{importId}': {
        patch: op({
            tag: 'Shifts from email', body: importStatusSchema,
            params: [pathParam('importId', 'The import, from GET /email-import')],
            summary: 'Mark a schedule email as added or dismissed',
            description: 'After its shifts were saved (ADDED), or when the person waves it away (DISMISSED). It leaves the list either way.',
            responses: { ...ok('Saved', { type: 'object', additionalProperties: true }), ...errors.validation, ...error(404, 'Not one of yours') },
        }),
    },
    '/inbound/resend': {
        post: op({
            tag: 'Shifts from email', auth: false,
            summary: 'Resend’s email.received webhook (for Resend only)',
            description:
                'Signed by Resend (svix-id, svix-timestamp, svix-signature over the raw body, RESEND_WEBHOOK_SECRET). Fetches the email, finds whose address it was sent to, ' +
                'and reads it: UKG Dimensions schedules (Dollarama) by rule, other schedule-like emails by AI (10 a day per person), Gmail’s forwarding confirmation as a link. ' +
                '30 emails a day per address. The body is never stored. 200 for anything taken, including an address nobody has; 401 for a bad signature; 503 when off.',
            responses: { 200: { description: 'Taken' }, ...error(401, 'Bad signature'), ...error(503, 'Shifts from email is off') },
        }),
    },
    // ── Emails ──────────────────────────────────────────────────────────────
    '/emails/stop': {
        get: op({
            tag: 'Emails', auth: false,
            summary: 'The "Stop these emails" page',
            description:
                'Opened from the link in a schedule-change email or the weekly reminder; no sign-in, the signed `token` names the person and which emails. ' +
                'Shows an HTML page with a Stop button and changes nothing (mail scanners open links). Answers HTML, not JSON.',
            params: [{ name: 'token', in: 'query', required: true, schema: { type: 'string' }, description: 'From the email’s link' }],
            responses: { 200: { description: 'HTML page with the Stop button' }, 400: { description: 'HTML page: the link isn’t valid' } },
        }),
        post: op({
            tag: 'Emails', auth: false,
            summary: 'Stop one kind of email',
            description:
                'The page’s Stop button, and mail apps’ one-click unsubscribe (`List-Unsubscribe-Post`, RFC 8058). Turns off `shareChangeEmails` or ' +
                '`weekReminder` for the token’s person; they can turn it back on in Settings › Features. Answers HTML.',
            params: [{ name: 'token', in: 'query', required: true, schema: { type: 'string' }, description: 'From the email’s link' }],
            responses: { 200: { description: 'HTML page: done' }, 400: { description: 'HTML page: the link isn’t valid' } },
        }),
    },
    '/internal/tick': {
        post: op({
            tag: 'Emails', auth: false,
            summary: 'Run the email jobs now (cron-job.org)',
            description:
                'Wakes the server and runs the change emails, the weekly reminders (Tuesday/Wednesday evenings) and the 6-hourly reconcile, in the background. ' +
                'Needs the `X-Tick-Secret` header to match `TICK_SECRET`; without it (or with no TICK_SECRET set) the route doesn’t exist.',
            params: [{ name: 'X-Tick-Secret', in: 'header', required: true, schema: { type: 'string' } }],
            responses: { 202: { description: 'Started' }, ...error(404, 'Not found (wrong or missing secret)') },
        }),
    },
    '/waitlist': {
        post: op({
            tag: 'Website', auth: false,
            summary: 'Join the waitlist for teams or the mobile app',
            description:
                'From the website’s forms; no sign-in. Keeps the address once per `source`. The answer is the same for a new address, one already there, ' +
                'and a filled `website` (a hidden field only bots fill, so nothing is kept). No email is sent. 60 an hour per address the request comes from.',
            body: joinWaitlistSchema,
            responses: { 204: { description: 'Received' }, ...errors.validation, ...errors.rateLimited },
        }),
    },
    '/errors': {
        post: op({
            tag: 'Errors', auth: false,
            summary: 'Report a crash or a broken link from the web app',
            description:
                'Error boundaries, uncaught errors and the 404 page send what broke. Kept (scrubbed of emails and tokens), grouped by kind, and triaged; ' +
                'Mann is emailed only for real bugs. No sign-in needed; the account is noted when a valid token comes along. 10 a minute, 4 KB at most.',
            body: errorReportSchema,
            responses: { 204: { description: 'Received' }, ...error(400, 'Not a valid report'), ...error(429, 'Too many reports') },
        }),
    },
    '/admin/errors': {
        get: op({
            tag: 'Errors', query: errorListQuerySchema,
            summary: 'The kinds of error kept, newest first (admins only)',
            description: 'For the accounts in ADMIN_EMAILS; anyone else gets 404. Open hides noise; at most 100.',
            responses: { ...ok('Errors', { type: 'object', additionalProperties: true }), ...error(404, 'Not an admin') },
        }),
    },
    '/admin/errors/{errorId}': {
        get: op({
            tag: 'Errors', params: [pathParam('errorId', 'An error group')],
            summary: 'One kind of error: the agent’s verdict, cause, fix and the last occurrences (admins only)',
            description: 'Up to the last 10 occurrences, newest first, each with its (scrubbed) stack, release, user id and browser.',
            responses: { ...ok('Error', { type: 'object', additionalProperties: true }), ...error(404, 'Not found, or not an admin') },
        }),
        patch: op({
            tag: 'Errors', params: [pathParam('errorId', 'An error group')], body: errorStatusSchema,
            summary: 'Mark resolved, muted, or open again (admins only)',
            description: 'A resolved error that happens again reopens as a regression and is emailed again; a muted one never is.',
            responses: { ...ok('Error updated', { type: 'object', additionalProperties: true }), ...error(404, 'Not found, or not an admin') },
        }),
    },
    '/admin/errors/{errorId}/triage': {
        post: op({
            tag: 'Errors', params: [pathParam('errorId', 'An error group')],
            summary: 'Ask the triage agent to look again on its next run (admins only)',
            description: 'Clears the verdict and the emailed mark; the next email-jobs run triages it, and a bug verdict is emailed again.',
            responses: { ...ok('Will be triaged again', { type: 'object', additionalProperties: true }), ...error(404, 'Not found, or not an admin') },
        }),
    },
    '/admin/people': {
        get: op({
            tag: 'Admin',
            summary: 'Owners, admins and the admin history (owners only)',
            description: 'Owners come from OWNER_EMAILS (verified accounts only) and can’t be changed here. Admins are added by an owner. The history lists every grant, removal and refused attempt at an admin page (last 100; kept 180 days). Anyone but an owner gets 404.',
            responses: { ...ok('People', { type: 'object', additionalProperties: true }), ...error(404, 'Not an owner') },
        }),
        post: op({
            tag: 'Admin', body: grantSchema,
            summary: 'Make an existing, verified account an admin (owners only)',
            description: 'Step-up first: the owner’s password, or — for an owner without one (Google/Apple sign-in) — a sign-in on this device in the last 10 minutes.',
            responses: { ...ok('Admin added', { type: 'object', additionalProperties: true }), ...error(403, 'Wrong password, or sign in again'), ...error(404, 'No verified account with that email, or not an owner'), ...error(409, 'Already an admin or an owner') },
        }),
    },
    '/admin/people/{userId}': {
        delete: op({
            tag: 'Admin', params: [pathParam('userId', 'The admin to remove')],
            summary: 'Remove an admin (owners only)',
            description: 'Owners can’t be removed here — they come from OWNER_EMAILS.',
            responses: { ...ok('Admin removed', { type: 'object', additionalProperties: true }), ...error(404, 'Not an admin, or not an owner') },
        }),
    },

    // ── Scanning ────────────────────────────────────────────────────────────
    '/ocr/extract-shifts': {
        post: op({
            tag: 'Scanning',
            summary: 'Read shifts from a photo or screenshot of a schedule',
            description:
                'Paper schedules and other apps’ screenshots. The image is auto-rotated, resized and sent to Google Gemini; ' +
                'a model that refuses or takes over 8 s is joined by the next one and the first answer wins (at most 45 s). Closing the connection stops them all. Nothing is saved — the app shows the result for review, ' +
                'then saves through /shifts/bulk. `employeeName` (defaults to the user’s name) picks the right row on team schedules.',
            multipart: {
                type: 'object',
                required: ['image'],
                properties: {
                    image: { type: 'string', format: 'binary', description: 'JPEG, PNG or WEBP, up to 10 MB' },
                    employeeName: { type: 'string', description: 'Whose shifts to read' },
                    timeZone: { type: 'string', example: 'America/Toronto', description: 'The device’s IANA zone. A schedule shows clock times with no zone; this turns them into real moments. Defaults to America/Toronto.' },
                },
            },
            responses: {
                ...ok('Shifts found', { type: 'object', properties: { shifts: { type: 'array', items: ref('ExtractedShift') }, usage: ref('ScanUsage'), quickRead: { type: 'boolean', description: 'The stronger readers were busy and the light one read it: a shift may be missing, and every row has `needsReview`' } } }),
                ...error(400, 'No image, or not a JPEG/PNG/WEBP'),
                ...error(429, 'Today’s scans are used up — `details.code` is SCAN_LIMIT, with `left` and `resetsAt`; or more than 30 in an hour'),
                ...error(502, 'The image couldn’t be read'),
                ...error(503, 'Every schedule reader is busy — try again in a minute'),
            },
        }),
    },

    '/ocr/usage': {
        get: op({
            tag: 'Scanning', query: scanUsageQuerySchema,
            summary: 'Scans left today',
            description: 'Each person gets 20 a day, from midnight to midnight in `timeZone`. A scan counts when the photo was read, also when no shifts were found, or when the person stopped it; one that failed (502, 503) doesn’t. `data` is null when scans aren’t being counted.',
            responses: { ...ok('Scans left today (or null)', ref('ScanUsage')), ...errors.validation },
        }),
    },

    // ── Places ──────────────────────────────────────────────────────────────
    '/geocode/search': {
        get: op({
            tag: 'Places', query: geocode.searchQuerySchema,
            summary: 'Find places as you type',
            description:
                'Autocomplete through Photon (OpenStreetMap), ranked around `lat`/`lng` when given. Falls back to Nominatim if Photon is down. ' +
                'Results are cached 10 minutes. 90 requests/min per user.',
            responses: { ...ok('Places', { type: 'array', items: ref('Place') }), ...errors.validation, ...errors.rateLimited, ...errors.upstream },
        }),
    },
    '/geocode/reverse': {
        get: op({
            tag: 'Places', query: geocode.reverseQuerySchema,
            summary: 'The address of a point on the map',
            description: 'For pins dropped by tapping the map. Somewhere with no address (a lake) returns the coordinates as the label.',
            responses: { ...ok('Place', ref('Place')), ...errors.validation, ...errors.rateLimited, ...errors.upstream },
        }),
    },

    // ── Transit ─────────────────────────────────────────────────────────────
    '/transit/plan': {
        get: op({
            tag: 'Getting there', query: transit.planQuerySchema,
            summary: 'Bus/train options between any two points',
            description:
                'Generic planner (used between two jobs on the conflict screen). Open transit data via Transitous: walks up to 25 min to a stop, ' +
                'one entry per distinct route, sorted like a maps app. Cached 10 minutes. For trips to a shift use /shifts/{shiftId}/routes.',
            responses: { ...ok('Itineraries', { type: 'object', properties: { itineraries: { type: 'array', items: ref('TransitItinerary') } } }), ...errors.validation, ...errors.rateLimited, ...errors.upstream },
        }),
    },

    // ── Sharing ─────────────────────────────────────────────────────────────
    '/shares': {
        get: op({
            tag: 'Sharing',
            summary: 'People I share my shifts with',
            description: 'Active and pending shares (expired or stopped ones are left out).',
            responses: { ...ok('Outgoing shares', { type: 'array', items: ref('OutgoingShare') }) },
        }),
        post: op({
            tag: 'Sharing', body: share.createShareSchema,
            summary: 'Share my shifts with someone',
            description:
                'For a week, a month, or until stopped. If the email has no verified account yet the share is pending and attaches ' +
                'once they verify that email. Viewers only see times and workplaces.',
            responses: { ...ok('Share created', ref('OutgoingShare'), 201), ...errors.validation, ...error(400, 'Can’t share with yourself'), ...errors.rateLimited },
        }),
    },
    '/shares/received': {
        get: op({
            tag: 'Sharing',
            summary: 'People sharing their shifts with me',
            description: 'Shown as chips on the Calendar.',
            responses: { ...ok('Incoming shares', { type: 'array', items: ref('IncomingShare') }) },
        }),
    },
    '/shares/{shareId}': {
        delete: op({
            tag: 'Sharing', params: [pathParam('shareId', 'The share’s id')],
            summary: 'Stop sharing, or remove someone’s schedule from my list',
            description: 'Works for both sides: the owner stops sharing, or the viewer removes it.',
            responses: { ...ok('Share ended'), ...errors.notFound },
        }),
    },
    '/shares/{ownerId}/shifts': {
        get: op({
            tag: 'Sharing', params: [pathParam('ownerId', 'Whose schedule')], query: share.sharedShiftsQuerySchema,
            summary: 'Someone else’s shifts (read-only)',
            description:
                'Only while they share with you; otherwise 404 — never 403, so it doesn’t reveal whether the person exists. ' +
                'At most two months per request. No pay, notes or locations.',
            responses: { ...ok('Owner and shifts', { type: 'object', properties: { owner: { type: 'object' }, shifts: { type: 'array', items: ref('SharedShift') } } }), ...errors.validation, ...errors.notFound },
        }),
    },
};
