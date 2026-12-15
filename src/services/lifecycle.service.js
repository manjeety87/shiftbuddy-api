const { DateTime } = require('luxon');
const prisma = require('../config/prisma');
const env = require('../config/env');
const { send: sendEmail } = require('./email.service');
const { resolveFeatures } = require('../domain/features');
const { dueCheckIn, previewSlot, deviceOf, isNewDevice } = require('../domain/lifecycle');
const { nextWeekRange, isNorthAmerica } = require('../domain/reminder');
const { span, dayParts } = require('../emails/format');
const { stopToken } = require('../utils/emailTokens');
const mail = require('../emails/lifecycleEmails');

// Sends the lifecycle emails (domain/lifecycle.js decides). Each is recorded in
// lifecycle_emails so it never goes twice; a failed send isn't recorded (tried next run),
// a quota error ends the run. Before the table exists (migration not run) nothing is sent.

const PER_RUN = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_INS = ['confirmEmail', 'getStarted', 'lastNudge', 'question', 'winBack'];
const QUOTA = new Set(['daily_quota_exceeded', 'monthly_quota_exceeded', 'rate_limit_exceeded']);

const stopUrl = (userId, feature, webUrl) => `${webUrl}/api/emails/stop?token=${stopToken(userId, feature, env.JWT_ACCESS_SECRET)}`;
const unsubscribe = (url) => ({ 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
const tableMissing = (err) => err?.code === 'P2021';

/** Send one, then record it. Returns 'sent' | 'failed' | 'quota'. */
const deliver = async ({ db, send, userId, kind, key, email, to, stop, replyTo }) => {
    try {
        await send({ to, ...email, idempotencyKey: `lifecycle/${userId}/${kind}/${key}`, ...(stop && { headers: unsubscribe(stop) }), ...(replyTo && { replyTo }) });
    } catch (err) {
        if (QUOTA.has(err.resendName)) return 'quota';
        console.error(`Lifecycle email ${kind} for ${userId} not sent:`, err.message);
        return 'failed';
    }
    await db.lifecycleEmail.create({ data: { userId, kind, key } }).catch((err) => err.code === 'P2002' || console.error('Lifecycle email not recorded:', err.message));
    return 'sent';
};

const BUILD = {
    confirmEmail: ({ user, webUrl }) => mail.confirmEmail({ name: user.name, webUrl }),
    getStarted: ({ user, webUrl, stop }) => mail.getStarted({ name: user.name, webUrl, stopUrl: stop }),
    lastNudge: ({ user, webUrl, stop }) => mail.lastNudge({ name: user.name, webUrl, stopUrl: stop }),
    question: ({ user, webUrl, stop }) => mail.question({ name: user.name, webUrl, stopUrl: stop }),
    winBack: ({ user, webUrl, stop }) => mail.winBack({ name: user.name, shiftCount: user._count.shifts, webUrl, stopUrl: stop }),
};

/** Getting started, the question, win-back, and the confirm reminder: at most one per person every 3 days. */
const sendCheckIns = async ({ db = prisma, send = sendEmail, now = new Date(), webUrl = env.WEB_APP_URL } = {}) => {
    try {
        const users = await db.user.findMany({
            where: { deletionRequestedAt: null, OR: [{ isEmailVerified: true }, { createdAt: { gte: new Date(now.getTime() - 14 * DAY_MS) } }] },
            select: { id: true, name: true, email: true, isEmailVerified: true, createdAt: true, welcomedAt: true, features: true, _count: { select: { shifts: true } }, sessions: { select: { lastUsedAt: true }, orderBy: { lastUsedAt: 'desc' }, take: 1 } },
            take: 1000,
        });
        if (!users.length) return { sent: 0 };
        const ids = users.map((user) => user.id);
        const [sentRows, firstShifts] = await Promise.all([
            db.lifecycleEmail.findMany({ where: { userId: { in: ids } }, select: { userId: true, kind: true, key: true, sentAt: true } }),
            db.shift.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _min: { createdAt: true } }),
        ]);

        let sent = 0;
        for (const user of users) {
            if (sent >= PER_RUN) break;
            const mine = sentRows.filter((row) => row.userId === user.id);
            const checkIns = mine.filter((row) => CHECK_INS.includes(row.kind));
            const due = dueCheckIn(
                {
                    isEmailVerified: user.isEmailVerified,
                    createdAt: user.createdAt,
                    verifiedAt: user.welcomedAt ?? user.createdAt,
                    shiftCount: user._count.shifts,
                    firstShiftAt: firstShifts.find((row) => row.userId === user.id)?._min.createdAt ?? null,
                    lastActiveAt: user.sessions[0]?.lastUsedAt ?? user.createdAt,
                    sent: Object.fromEntries(mine.map((row) => [row.kind, row.key])),
                    lastCheckInAt: checkIns.length ? new Date(Math.max(...checkIns.map((row) => new Date(row.sentAt).getTime()))) : null,
                    tips: resolveFeatures(user.features).tipsEmails,
                    canAskQuestion: !!env.FEEDBACK_REPLY_TO,
                },
                now
            );
            if (!due) continue;
            const stop = due.kind === 'confirmEmail' ? null : stopUrl(user.id, 'tipsEmails', webUrl);
            const email = await BUILD[due.kind]({ user, webUrl, stop });
            const outcome = await deliver({ db, send, userId: user.id, ...due, email, to: user.email, stop, replyTo: due.kind === 'question' ? env.FEEDBACK_REPLY_TO : null });
            if (outcome === 'quota') break;
            if (outcome === 'sent') sent++;
        }
        if (sent) console.info(`Lifecycle check-ins sent: ${sent}`);
        return { sent };
    } catch (err) {
        if (tableMissing(err)) return { sent: 0 };
        throw err;
    }
};

const money = (amount) => `$${amount.toFixed(2)}`;
const minutesOf = (shift) => Math.round((new Date(shift.endTime) - new Date(shift.startTime)) / 60000);
const clashCount = (shifts) => {
    let count = 0;
    for (let i = 0; i < shifts.length; i++) for (let j = i + 1; j < shifts.length; j++) if (shifts[i].startTime < shifts[j].endTime && shifts[j].startTime < shifts[i].endTime) count++;
    return count;
};

/** Sunday evening where they are: next week's shifts, hours, pay (with the pay feature) and clashes. Once a week. */
const sendWeekPreviews = async ({ db = prisma, send = sendEmail, now = new Date(), webUrl = env.WEB_APP_URL } = {}) => {
    try {
        const users = await db.user.findMany({
            where: { isEmailVerified: true, deletionRequestedAt: null, timeZone: { not: null } },
            select: { id: true, name: true, email: true, features: true, timeZone: true },
            take: 1000,
        });
        const ready = users.filter((user) => isNorthAmerica(user.timeZone) && resolveFeatures(user.features).weeklyPreview);
        if (!ready.length) return { sent: 0 };
        const sentRows = await db.lifecycleEmail.findMany({ where: { userId: { in: ready.map((user) => user.id) }, kind: 'weekAhead' }, select: { userId: true, key: true } });

        let sent = 0;
        for (const user of ready) {
            if (sent >= PER_RUN) break;
            const range = nextWeekRange(user.timeZone, now);
            if (sentRows.some((row) => row.userId === user.id && row.key === range.weekStart)) continue;
            const today = DateTime.fromJSDate(now, { zone: user.timeZone }).startOf('day');
            const nearby = await db.shift.findMany({
                where: { userId: user.id, missedReason: null, startTime: { gte: today.toJSDate(), lt: range.to } },
                select: { startTime: true, endTime: true, job: { select: { companyName: true, title: true, color: true, hourlyRate: true } } },
                orderBy: { startTime: 'asc' },
            });
            const shiftsToday = nearby.filter((shift) => new Date(shift.startTime) < today.plus({ days: 1 }).toJSDate());
            const slot = previewSlot({ timeZone: user.timeZone, now, shiftsToday });
            if (!slot || now < slot) continue;
            const week = nearby.filter((shift) => new Date(shift.startTime) >= range.from);
            if (!week.length) continue;

            const totalMinutes = week.reduce((sum, shift) => sum + minutesOf(shift), 0);
            const features = resolveFeatures(user.features);
            const rated = week.filter((shift) => Number(shift.job.hourlyRate) > 0);
            const pay = features.pay && rated.length ? money(rated.reduce((sum, shift) => sum + (minutesOf(shift) / 60) * Number(shift.job.hourlyRate), 0)) : null;
            const first = DateTime.fromJSDate(range.from, { zone: user.timeZone });
            const last = first.plus({ days: 6 });
            const rangeLabel = first.month === last.month ? `${first.day}–${last.day} ${last.toFormat('LLLL')}` : `${first.day} ${first.toFormat('LLLL')} – ${last.day} ${last.toFormat('LLLL')}`;
            const days = week.map((shift) => ({ ...dayParts(shift.startTime, user.timeZone), time: span(shift.startTime, shift.endTime, user.timeZone), job: shift.job.companyName, jobColor: shift.job.color }));
            const stop = stopUrl(user.id, 'weeklyPreview', webUrl);
            const email = await mail.weekAhead({ rangeLabel, days, totalMinutes, pay, clashes: clashCount(week), webUrl, stopUrl: stop });
            const outcome = await deliver({ db, send, userId: user.id, kind: 'weekAhead', key: range.weekStart, email, to: user.email, stop });
            if (outcome === 'quota') break;
            if (outcome === 'sent') sent++;
        }
        if (sent) console.info(`Week-ahead previews sent: ${sent}`);
        return { sent };
    } catch (err) {
        if (tableMissing(err)) return { sent: 0 };
        throw err;
    }
};

/** Sunday 20:00 UTC to Monday 05:00 UTC: 6 PM (or after an evening shift) somewhere from Newfoundland to Alaska. */
const previewWindow = (now) => {
    const day = now.getUTCDay();
    const hour = now.getUTCHours();
    return (day === 0 && hour >= 20) || (day === 1 && hour < 5);
};

const KNOWN_FOR_MS = 90 * DAY_MS;

/**
 * A sign-in from a kind of device ("Chrome on Mac") this account hasn't used in 90 days:
 * tell its owner. Every sign-in refreshes its device kind, so signing out and back in on
 * the same browser is never news; the very first sign-in isn't either. Device kinds are
 * kept as 'knownDevice' rows in lifecycle_emails (key: the kind, sentAt: last seen).
 * Before that table exists: compared with the devices signed in now. Never throws.
 */
const sendSignInAlert = async ({ user, userAgent, otherUserAgents = [], send = sendEmail, now = new Date(), webUrl = env.WEB_APP_URL, db = prisma }) => {
    try {
        const device = deviceOf(userAgent);
        let isNew;
        try {
            const known = await db.lifecycleEmail.findMany({ where: { userId: user.id, kind: 'knownDevice' }, select: { key: true, sentAt: true } });
            const seenRecently = known.some((row) => row.key === device && now - new Date(row.sentAt) < KNOWN_FOR_MS) || otherUserAgents.some((other) => deviceOf(other) === device);
            const firstEver = known.length === 0 && otherUserAgents.length === 0;
            isNew = !seenRecently && !firstEver;
            await db.lifecycleEmail.upsert({ where: { userId_kind_key: { userId: user.id, kind: 'knownDevice', key: device } }, create: { userId: user.id, kind: 'knownDevice', key: device, sentAt: now }, update: { sentAt: now } });
        } catch (err) {
            if (!tableMissing(err)) throw err;
            isNew = isNewDevice(userAgent, otherUserAgents);
        }
        if (!isNew || !user?.isEmailVerified || !resolveFeatures(user.features).signInAlerts) return;
        const stop = stopUrl(user.id, 'signInAlerts', webUrl);
        const when = DateTime.fromJSDate(now, { zone: user.timeZone || 'America/Toronto' }).toFormat('LLL d, h:mm a ZZZZ');
        const email = await mail.newSignIn({ device, when, webUrl, stopUrl: stop });
        await send({ to: user.email, ...email, headers: unsubscribe(stop) });
    } catch (err) {
        console.error('Sign-in alert not sent:', err.message);
    }
};

module.exports = { sendCheckIns, sendWeekPreviews, previewWindow, sendSignInAlert };
