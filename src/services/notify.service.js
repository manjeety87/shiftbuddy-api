const { DateTime } = require('luxon');
const prisma = require('../config/prisma');
const env = require('../config/env');
const { send } = require('./email.service');
const { changeEmail } = require('../emails/changeEmail');
const { inviteEmail, inviteAudience } = require('../emails/inviteEmail');
const { reminderEmail } = require('../emails/reminderEmail');
const { reminderSlot, nextWeekRange, isNorthAmerica } = require('../domain/reminder');
const { createHash } = require('node:crypto');
const { snapshotOf, diffSnapshots, isDue, nextAttemptAfter } = require('../domain/scheduleDiff');
const { resolveFeatures } = require('../domain/features');
const { stopToken } = require('../utils/emailTokens');
const { recordErrorAsync } = require('./errorLog.service');
const { triagePending } = require('./errorTriage.service');
const { sendBugAlerts, pruneErrors } = require('./errorAlert.service');
const { pruneAudit } = require('./roles.service');
const { sendCheckIns, sendWeekPreviews, previewWindow } = require('./lifecycle.service');

// Change emails to the people a schedule is shared with. State, not events: each share
// keeps the view its viewer last received (notifiedSnapshot), and a run emails the
// difference from the schedule now. A failed or missed run is caught by the next one;
// a lease and Resend's idempotency key stop the same email going twice.

const LEASE_MS = 2 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const FALLBACK_ZONE = 'America/Toronto';
const INVITES_PER_DAY = 10; // per owner: nobody can spend the shared daily quota on invites
const DAY_MS = 24 * 60 * 60 * 1000;
const QUOTA_ERRORS = new Set(['daily_quota_exceeded', 'monthly_quota_exceeded', 'rate_limit_exceeded']);

/** Resend's quota is used up: stop this run; everything stays marked for the next. */
class QuotaError extends Error {}

/** A short fingerprint of what an email says. */
const contentHash = ({ subject, text }) => createHash('sha256').update(`${subject}\n${text}`).digest('hex').slice(0, 16);

const stopUrlFor = (userId, feature) => `${env.WEB_APP_URL}/api/emails/stop?token=${stopToken(userId, feature, env.JWT_ACCESS_SECRET)}`;

/** One-click unsubscribe (RFC 8058): mail apps POST to the link. */
const unsubscribeHeaders = (url) => ({ 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });

/** Shares with something waiting: active, a verified viewer, an owner who isn't leaving, not leased, not backing off. */
const dueGrantFilter = (now) => ({
    revokedAt: null,
    changedAt: { not: null },
    granteeId: { not: null },
    grantee: { isEmailVerified: true, deletionRequestedAt: null },
    owner: { deletionRequestedAt: null },
    AND: [
        { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        { OR: [{ sendingUntil: null }, { sendingUntil: { lt: now } }] },
        { OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
    ],
});

const grantInclude = {
    owner: { select: { id: true, name: true, timeZone: true } },
    grantee: { select: { id: true, email: true, features: true, timeZone: true } },
};

/** The owner's schedule as the viewer sees it: every future shift. */
const currentSnapshot = async (db, ownerId, now) =>
    snapshotOf(await db.shift.findMany({ where: { userId: ownerId, startTime: { gte: now } }, select: { id: true, startTime: true, endTime: true, jobId: true, missedReason: true } }), now);

/**
 * One share: claim it, compare, and email the difference (or settle it quietly).
 * Returns 'busy' | 'baseline' | 'clean' | 'off' | 'sent' | 'failed'; throws QuotaError.
 */
const processGrant = async (grant, { db = prisma, send: sendEmail = send, now = new Date() } = {}) => {
    // Claimed only while still active: a share revoked since this run started gets nothing
    const claimed = await db.shareGrant.updateMany({
        where: { id: grant.id, revokedAt: null, AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, { OR: [{ sendingUntil: null }, { sendingUntil: { lt: now } }] }] },
        data: { sendingUntil: new Date(now.getTime() + LEASE_MS) },
    });
    if (claimed.count === 0) return 'busy';

    const current = await currentSnapshot(db, grant.owner.id, now);
    // Settled: the viewer now has this view; the change mark goes only if no newer change came in meanwhile
    const settle = async () => {
        await db.shareGrant.update({ where: { id: grant.id }, data: { notifiedSnapshot: current, notifiedAt: now, sendingUntil: null, sendAttempts: 0, nextAttemptAt: null, lastSendError: null } });
        await db.shareGrant.updateMany({ where: { id: grant.id, changedAt: { lte: grant.changedAt } }, data: { changedAt: null, firstChangedAt: null } });
        // A change that came in meanwhile is a new burst: its hour cap starts now, not with the old burst
        await db.shareGrant.updateMany({ where: { id: grant.id, changedAt: { gt: grant.changedAt } }, data: { firstChangedAt: now } });
    };

    // A share from before these emails (or its baseline failed): this is where the viewer starts
    if (!grant.notifiedSnapshot) return settle().then(() => 'baseline');

    const changes = diffSnapshots(grant.notifiedSnapshot, current, now);
    if (changes.length === 0) return settle().then(() => 'clean');
    // Turned off: they don't get it, and turning it back on won't send old news
    if (!resolveFeatures(grant.grantee.features).shareChangeEmails) return settle().then(() => 'off');

    const jobIds = [...new Set(changes.flatMap((change) => [change.shift.j, change.was?.j].filter(Boolean)))];
    const jobs = await db.job.findMany({ where: { id: { in: jobIds } }, select: { id: true, companyName: true, title: true, color: true } });
    const stopUrl = stopUrlFor(grant.grantee.id, 'shareChangeEmails');
    const email = await changeEmail({
        ownerName: grant.owner.name,
        changes,
        jobsById: Object.fromEntries(jobs.map((job) => [job.id, job])),
        timeZone: grant.grantee.timeZone ?? grant.owner.timeZone ?? FALLBACK_ZONE,
        webUrl: env.WEB_APP_URL,
        stopUrl,
    });

    try {
        await sendEmail({
            to: grant.grantee.email,
            ...email,
            // The baseline is in the key (the same difference after a revert is news again), and so
            // is what the email says: Resend refuses a reused key with a different body for 24 hours
            idempotencyKey: `share-change/${grant.id}/${grant.notifiedAt?.toISOString() ?? 'none'}/${contentHash(email)}`,
            headers: unsubscribeHeaders(stopUrl),
        });
    } catch (err) {
        if (QUOTA_ERRORS.has(err.resendName)) {
            await db.shareGrant.update({ where: { id: grant.id }, data: { sendingUntil: null } });
            throw new QuotaError(err.message);
        }
        const attempts = (grant.sendAttempts ?? 0) + 1;
        const givingUp = attempts >= MAX_ATTEMPTS && err.resendName === 'validation_error';
        await db.shareGrant.update({
            where: { id: grant.id },
            data: { sendingUntil: null, sendAttempts: attempts, nextAttemptAt: nextAttemptAfter(attempts, now), lastSendError: String(err.message).slice(0, 500), ...(givingUp && { changedAt: null, firstChangedAt: null }) },
        });
        console.error(`Change email for share ${grant.id} failed (attempt ${attempts}):`, err.message);
        return 'failed';
    }
    await settle();
    return 'sent';
};

/** Every share whose wait is over, one at a time. A quota error ends the run. */
const sendChangeEmails = async (now = new Date(), deps = {}) => {
    const db = deps.db ?? prisma;
    const waiting = await db.shareGrant.findMany({ where: dueGrantFilter(now), include: grantInclude, orderBy: { changedAt: 'asc' } });
    const tally = { sent: 0, clean: 0, failed: 0, quota: false };
    for (const grant of waiting.filter((item) => isDue(item, now))) {
        try {
            const result = await processGrant(grant, { ...deps, db, now });
            if (result === 'sent') tally.sent++;
            else if (result === 'failed') tally.failed++;
            else tally.clean++;
        } catch (err) {
            if (err instanceof QuotaError) {
                tally.quota = true;
                console.warn('Resend quota reached: the rest of the change emails wait for the next run.');
                break;
            }
            // Failed before the send (database, rendering): back off like a failed send, not every minute
            tally.failed++;
            console.error(`Change email for share ${grant.id} failed:`, err.message);
            const attempts = (grant.sendAttempts ?? 0) + 1;
            await db.shareGrant
                .update({ where: { id: grant.id }, data: { sendingUntil: null, sendAttempts: attempts, nextAttemptAt: nextAttemptAfter(attempts, now), lastSendError: String(err.message).slice(0, 500) } })
                .catch((saveErr) => console.error(`Recording the failure for share ${grant.id} failed:`, saveErr.message));
        }
    }
    if (tally.sent) console.info(`Change emails sent: ${tally.sent}`);
    return tally;
};

/** Where a new share's viewer starts: the schedule as it is now (so the first email lists only real changes). */
const takeBaseline = async (grantId, ownerId, now = new Date()) => {
    const current = await currentSnapshot(prisma, ownerId, now);
    await prisma.shareGrant.update({ where: { id: grantId }, data: { notifiedSnapshot: current, notifiedAt: now } });
};

/**
 * The invite for a share that just started. At most INVITES_PER_DAY per owner; a share
 * is created whether or not its invite goes. Returns whether it was sent.
 */
const sendInvite = async ({ grantId, ownerId, ownerName, email, hasAccount, duration, expiresAt }, now = new Date()) => {
    const sentToday = await prisma.shareGrant.count({ where: { ownerId, inviteSentAt: { gte: new Date(now.getTime() - DAY_MS) } } });
    if (sentToday >= INVITES_PER_DAY) {
        console.warn(`Invite for share ${grantId} not sent: ${INVITES_PER_DAY} invites already today`);
        return false;
    }
    const built = await inviteEmail({ ownerName, hasAccount, duration, expiresAt, email, webUrl: env.WEB_APP_URL });
    await send({ to: email, ...built, idempotencyKey: `share-invite/${grantId}` });
    await prisma.shareGrant.update({ where: { id: grantId }, data: { inviteSentAt: now } });
    return true;
};

/**
 * Tuesday's (and Wednesday's) "next week is still empty", for everyone whose time has
 * come where they are. Only people who use the app (a job, and a shift in the last 28
 * days), in North America, with a stored zone and the reminder on. Each day once.
 */
const sendReminders = async (now = new Date()) => {
    const users = await prisma.user.findMany({
        where: {
            isEmailVerified: true,
            deletionRequestedAt: null,
            timeZone: { not: null },
            jobs: { some: { isActive: true } },
            shifts: { some: { startTime: { gte: new Date(now.getTime() - 28 * DAY_MS) } } },
        },
        select: { id: true, email: true, timeZone: true, features: true, remindedFor: true },
    });
    let sent = 0;
    for (const user of users) {
        if (!isNorthAmerica(user.timeZone) || !resolveFeatures(user.features).weekReminder) continue;
        const dayStart = DateTime.fromJSDate(now, { zone: user.timeZone }).startOf('day');
        const shiftsToday = await prisma.shift.findMany({
            where: { userId: user.id, missedReason: null, startTime: { lt: dayStart.plus({ days: 1 }).toJSDate() }, endTime: { gt: dayStart.toJSDate() } },
            select: { startTime: true, endTime: true },
        });
        const slot = reminderSlot({ timeZone: user.timeZone, now, shiftsToday });
        if (!slot || now < slot.at) continue;
        const range = nextWeekRange(user.timeZone, now);
        const before = user.remindedFor?.weekStart === range.weekStart ? user.remindedFor.days ?? [] : [];
        if (before.includes(slot.day)) continue;
        if (await prisma.shift.count({ where: { userId: user.id, startTime: { gte: range.from, lt: range.to } } })) continue;

        const stopUrl = stopUrlFor(user.id, 'weekReminder');
        try {
            await send({ to: user.email, ...(await reminderEmail({ range, webUrl: env.WEB_APP_URL, stopUrl })), idempotencyKey: `week-reminder/${user.id}/${range.weekStart}/${slot.day}`, headers: unsubscribeHeaders(stopUrl) });
        } catch (err) {
            if (QUOTA_ERRORS.has(err.resendName)) {
                console.warn('Resend quota reached: the rest of the reminders wait for the next run.');
                break;
            }
            console.error(`Reminder for ${user.id} failed:`, err.message);
            continue;
        }
        await prisma.user.update({ where: { id: user.id }, data: { remindedFor: { weekStart: range.weekStart, days: [...before, slot.day] } } });
        sent++;
    }
    if (sent) console.info(`Weekly reminders sent: ${sent}`);
    return { sent };
};

/** The share's length as it was chosen, from its dates (7 days = a week, 30 = a month). */
const durationOf = (createdAt, expiresAt) => {
    if (!expiresAt) return 'forever';
    return expiresAt - createdAt <= 8 * DAY_MS ? 'week' : 'month';
};

/** Shares from the last 7 days whose invite didn't go (quota, a failed send): tried again each run. */
const pendingInviteFilter = (now) => ({
    inviteSentAt: null,
    revokedAt: null,
    createdAt: { gte: new Date(now.getTime() - 7 * DAY_MS) },
    owner: { deletionRequestedAt: null },
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
});

const sendPendingInvites = async (now = new Date()) => {
    const grants = await prisma.shareGrant.findMany({ where: pendingInviteFilter(now), include: { owner: { select: { id: true, name: true } } }, orderBy: { createdAt: 'asc' } });
    let sent = 0;
    for (const grant of grants) {
        const account = await prisma.user.findUnique({ where: { email: grant.inviteEmail }, select: { id: true } });
        try {
            const went = await sendInvite({ grantId: grant.id, ownerId: grant.ownerId, ownerName: grant.owner.name, email: grant.inviteEmail, hasAccount: inviteAudience(account) === 'account', duration: durationOf(grant.createdAt, grant.expiresAt), expiresAt: grant.expiresAt }, now);
            if (went) sent++;
        } catch (err) {
            if (QUOTA_ERRORS.has(err.resendName)) return { sent, quota: true };
            console.error(`Invite for share ${grant.id} failed:`, err.message);
        }
    }
    return { sent, quota: false };
};

/**
 * The safety net: every active, linked share whose viewer's view differs from the
 * schedule (or that has no view yet) is marked as if changed 10 minutes ago, so the
 * next run settles it. Catches a change whose mark never made it.
 */
const reconcileAll = async (now = new Date()) => {
    const grants = await prisma.shareGrant.findMany({
        where: { revokedAt: null, changedAt: null, granteeId: { not: null }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        select: { id: true, ownerId: true, notifiedSnapshot: true },
    });
    const byOwner = new Map();
    let marked = 0;
    for (const grant of grants) {
        if (!byOwner.has(grant.ownerId)) byOwner.set(grant.ownerId, await currentSnapshot(prisma, grant.ownerId, now));
        const stale = !grant.notifiedSnapshot || diffSnapshots(grant.notifiedSnapshot, byOwner.get(grant.ownerId), now).length > 0;
        if (!stale) continue;
        const at = new Date(now.getTime() - 10 * 60 * 1000);
        await prisma.shareGrant.updateMany({ where: { id: grant.id, changedAt: null }, data: { changedAt: at, firstChangedAt: at } });
        marked++;
    }
    if (marked) console.info(`Reconcile: ${marked} share(s) out of date, queued`);
    return marked;
};

// ── Running it ─────────────────────────────────────────────────────────────

const RECONCILE_EVERY_MS = 6 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
let running = null;
let lastReconcile = 0;
const CHECK_INS_EVERY_MS = 15 * 60 * 1000;
let lastCheckIns = 0;

/** Tuesday 23:00 UTC to Thursday 09:00 UTC: some North American evening is a reminder evening (Alaska's 11:30 PM is 08:30 UTC). */
const reminderWindow = (now) => {
    const hours = ((now.getUTCDay() + 6) % 7) * 24 + now.getUTCHours(); // hours since Monday 00:00 UTC
    return hours >= 24 + 23 && hours < 3 * 24 + 9;
};

/**
 * One pass: change emails, then (on reminder evenings) reminders, then every 6 hours the
 * reconcile. One at a time: a tick that arrives mid-run joins the run in progress.
 */
const runEmailJobs = (now = new Date()) => {
    running ??= (async () => {
        try {
            const changes = await sendChangeEmails(now);
            const invites = changes.quota ? { quota: true } : await sendPendingInvites(now);
            // Errors: the agent looks at new kinds, then real bugs are emailed to Mann (≤5 a day).
            // Their own failures are logged, never recorded (an error loop must not feed itself).
            await triagePending({ now }).catch((err) => console.error('Error triage failed:', err.message));
            if (!invites.quota) await sendBugAlerts({ now }).catch((err) => console.error('Bug emails failed:', err.message));
            if (!invites.quota && reminderWindow(now)) await sendReminders(now);
            // Lifecycle emails: the Sunday preview in its window; check-ins every 15 minutes
            if (!invites.quota && previewWindow(now)) await sendWeekPreviews({ now }).catch((err) => console.error('Week previews failed:', err.message));
            if (!invites.quota && now - lastCheckIns >= CHECK_INS_EVERY_MS) {
                lastCheckIns = now.getTime();
                await sendCheckIns({ now }).catch((err) => console.error('Check-ins failed:', err.message));
            }
            if (now - lastReconcile >= RECONCILE_EVERY_MS) {
                lastReconcile = now.getTime();
                await reconcileAll(now);
                await pruneErrors({ now }).catch((err) => console.error('Pruning errors failed:', err.message));
                await pruneAudit({ now }).catch((err) => console.error('Pruning the admin history failed:', err.message));
            }
        } finally {
            running = null;
        }
    })();
    return running;
};

/** At start and every minute, when EMAIL_JOBS is on (production by default). */
const scheduleEmails = () => {
    if (!env.emailJobsOn) return;
    const run = () =>
        runEmailJobs().catch((err) => {
            console.error('Email jobs failed:', err.message);
            recordErrorAsync({ source: 'api', kind: 'crash', error: err, where: 'background: email jobs' });
        });
    run();
    setInterval(run, MINUTE).unref();
};

module.exports = { runEmailJobs, scheduleEmails, reminderWindow, durationOf, pendingInviteFilter, sendPendingInvites, dueGrantFilter, processGrant, sendChangeEmails, takeBaseline, sendInvite, sendReminders, reconcileAll, QuotaError, stopUrlFor, unsubscribeHeaders };
