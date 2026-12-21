const crypto = require('crypto');
const prisma = require('../config/prisma');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');
const { readEmail } = require('../domain/emailSchedules');
const { normalizeScannedShifts, suggestJobId } = require('../domain/scannedShifts');

/**
 * Shifts from email. Each person has a private address (`<token>@INBOUND_EMAIL_DOMAIN`);
 * a Gmail filter forwards their employer's schedule emails there, Resend receives them and
 * calls the webhook, and what is read waits on Home for the person to review. Nothing is
 * saved as a shift here: the app saves them with POST /shifts/bulk, as after a scan.
 * The email's body is never stored or logged.
 */

const EMAILS_PER_DAY = 30; // per inbox: a forwarding loop or a stranger can't flood it
const AI_READS_PER_DAY = 10; // per person, apart from their 20 photo scans
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_TEXT = 1024 * 1024;
const EMAIL_READ_LIMITS = { hedgeMs: 8000, deadlineMs: 25000 };
const TOKEN_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

const isOn = () => Boolean(env.INBOUND_EMAIL_DOMAIN && env.RESEND_WEBHOOK_SECRET);

/** 20 characters of base32: 100 random bits, short enough to type */
const newToken = () => [...crypto.randomBytes(20)].map((byte) => TOKEN_ALPHABET[byte % 32]).join('');

const addressOf = (inbox) => (inbox && env.INBOUND_EMAIL_DOMAIN ? `${inbox.token}@${env.INBOUND_EMAIL_DOMAIN}` : null);

const PUBLIC_IMPORT = { id: true, receivedAt: true, fromAddress: true, subject: true, reader: true, periodStart: true, periodEnd: true, shifts: true, status: true };

// The code may be live before its migration: Home asks on every visit, so that is "off", not a 500
const isTableMissing = (err) => err.code === 'P2021';
const OFF = { enabled: false, address: null, confirmation: null, lastEmailAt: null, imports: [] };

/** The person's address, Gmail's confirmation (if one came), and the imports waiting for them. */
const getEmailImport = async (userId, { db = prisma } = {}) => {
    let inbox, imports, jobs;
    try {
        [inbox, imports, jobs] = await Promise.all([
            db.mailInbox.findUnique({ where: { userId } }),
            db.emailImport.findMany({ where: { userId, status: 'PENDING' }, orderBy: { receivedAt: 'desc' }, take: 20, select: PUBLIC_IMPORT }),
            db.job.findMany({ where: { userId, isActive: true }, select: { id: true, companyName: true, title: true, matchKeywords: true } }),
        ]);
    } catch (err) {
        if (isTableMissing(err)) return OFF;
        throw err;
    }
    return {
        enabled: isOn(),
        address: addressOf(inbox),
        confirmation: inbox?.confirmUrl || inbox?.confirmCode ? { url: inbox.confirmUrl, code: inbox.confirmCode, receivedAt: inbox.confirmAt } : null,
        lastEmailAt: inbox?.lastEmailAt ?? null,
        imports: imports.map((item) => ({ ...item, shifts: (Array.isArray(item.shifts) ? item.shifts : []).map((shift) => ({ ...shift, suggestedJobId: suggestJobId(shift, jobs) })) })),
    };
};

/** Hands out the address, or a new one (`rotate`): the old one stops working at once. */
const ensureAddress = async (userId, { rotate = false, db = prisma } = {}) => {
    if (!isOn()) throw new ApiError(503, 'Shifts from email isn’t switched on yet');
    const existing = await db.mailInbox.findUnique({ where: { userId } });
    if (existing && !rotate) return getEmailImport(userId, { db });
    const token = newToken();
    // A new address needs Gmail's confirmation again
    const fresh = { token, confirmUrl: null, confirmCode: null, confirmAt: null };
    await db.mailInbox.upsert({ where: { userId }, create: { userId, ...fresh }, update: fresh });
    return getEmailImport(userId, { db });
};

/** Reviewed: its shifts were added, or the person waved it away. */
const setImportStatus = async (userId, id, status, { db = prisma } = {}) => {
    const { count } = await db.emailImport.updateMany({ where: { id, userId }, data: { status } });
    if (!count) throw new ApiError(404, 'That email isn’t here any more');
    return { id, status };
};

/** The tokens an email was sent to, from its recipients on our domain. */
const tokensIn = (addresses) => {
    const domain = (env.INBOUND_EMAIL_DOMAIN ?? '').toLowerCase();
    return [...new Set(addresses
        .map((value) => String(value).toLowerCase().match(/[\w.+-]+@[\w.-]+/)?.[0])
        .filter((address) => address && address.endsWith(`@${domain}`))
        .map((address) => address.split('@')[0].split('+')[0]))];
};

/**
 * One received email, from the webhook. `fetchEmail(id)` returns Resend's received email
 * ({ to, received_for, from, subject, text, html }); `readWithAi(text, user)` the AI's shifts.
 * Returns what happened, for the tests; the webhook answers 200 whatever it is.
 */
const receiveEmail = async (emailId, { fetchEmail, readWithAi, db = prisma, now = new Date() }) => {
    if (await db.emailImport.findUnique({ where: { resendEmailId: emailId }, select: { id: true } })) return { outcome: 'duplicate' };

    const email = await fetchEmail(emailId);
    const tokens = tokensIn([...(email.to ?? []), ...(email.received_for ?? [])]);
    if (!tokens.length) return { outcome: 'not-ours' };
    // Each API holds its own people's tokens: one it doesn't know is the other API's, or nobody's
    const inbox = await db.mailInbox.findFirst({ where: { token: { in: tokens } }, include: { user: { select: { id: true, name: true, timeZone: true } } } });
    if (!inbox) return { outcome: 'unknown-address' };
    const { user } = inbox;

    const since = new Date(now.getTime() - DAY_MS);
    if ((await db.emailImport.count({ where: { userId: user.id, receivedAt: { gte: since } } })) >= EMAILS_PER_DAY) return { outcome: 'over-limit' };

    const text = (email.text ?? '').slice(0, MAX_TEXT);
    const html = (email.html ?? '').slice(0, MAX_TEXT);
    const aiLeft = (await db.emailImport.count({ where: { userId: user.id, reader: 'ai', receivedAt: { gte: since } } })) < AI_READS_PER_DAY;
    const timeZone = user.timeZone || 'America/Toronto';
    const read = await readEmail({ from: email.from, subject: email.subject, text, html }, aiLeft && readWithAi ? (body) => readWithAi(body, { employeeName: user.name, timeZone, limits: EMAIL_READ_LIMITS }) : null);

    if (read.kind === 'gmailConfirm') {
        await db.mailInbox.update({ where: { id: inbox.id }, data: { confirmUrl: read.url, confirmCode: read.code, confirmAt: now } });
        return { outcome: 'gmail-confirmation' };
    }
    await db.mailInbox.update({ where: { id: inbox.id }, data: { lastEmailAt: now } });
    if (read.kind !== 'schedule') return { outcome: 'ignored' };

    const shifts = normalizeScannedShifts(read.shifts, timeZone);
    try {
        await db.emailImport.create({
            data: { userId: user.id, resendEmailId: emailId, receivedAt: now, fromAddress: read.sender.slice(0, 200), subject: read.subject.slice(0, 300), reader: read.reader, periodStart: read.periodStart ?? null, periodEnd: read.periodEnd ?? null, shifts },
        });
    } catch (err) {
        if (err.code === 'P2002') return { outcome: 'duplicate' }; // the same delivery, twice at once
        throw err;
    }
    return { outcome: 'imported', shifts: shifts.length };
};

module.exports = { getEmailImport, ensureAddress, setImportStatus, receiveEmail, tokensIn, isOn, EMAILS_PER_DAY, AI_READS_PER_DAY };
