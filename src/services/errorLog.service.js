const prisma = require('../config/prisma');
const { scrub, topFrameOf, fingerprintOf } = require('../domain/errorFingerprint');

// Keeps every unexpected error, grouped by kind (fingerprint), with its last few
// occurrences. The triage agent (errorTriage.service.js) reads the groups. Recording must
// never throw or slow a response: a failure here is logged (at most once a minute) and dropped.

const MAX_SAMPLES = 10;
const MAX_NEW_WEB_KINDS_PER_HOUR = 100;
const HOUR_MS = 60 * 60 * 1000;
const RELEASE = process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null;

let lastFailureLog = 0;
const logFailure = (err) => {
    if (Date.now() - lastFailureLog < 60000) return;
    lastFailureLog = Date.now();
    console.error('Recording an error failed (not kept):', err.message);
};

/** The parts of an error worth keeping, scrubbed. */
const describe = (input) => {
    const error = input.error ?? {};
    const name = String(input.name ?? error.name ?? 'Error').slice(0, 100);
    const message = scrub(input.message ?? error.message ?? String(input.error ?? 'Unknown error'), 500);
    const rawStack = input.stack ?? error.stack ?? '';
    const stack = scrub(rawStack, 4000) || null;
    const where = String(input.where ?? 'unknown').slice(0, 200);
    const topFrame = topFrameOf(rawStack);
    return { source: input.source, kind: input.kind ?? 'crash', name, message, stack, where, topFrame };
};

/**
 * One occurrence: its group is created or counted, a sample is kept, samples past the
 * last 10 go. A resolved group that happens again reopens as a regression (triaged and
 * emailed again); a muted one stays muted.
 */
const recordError = async (input, { db = prisma, now = new Date() } = {}) => {
    try {
        const facts = describe(input);
        const fingerprint = fingerprintOf(facts);
        const sample = { at: now, stack: facts.stack, userId: input.userId ?? null, release: input.release ?? RELEASE, userAgent: input.userAgent ? String(input.userAgent).slice(0, 300) : null, statusCode: input.statusCode ?? null };

        const existing = await db.errorGroup.findUnique({ where: { fingerprint }, select: { id: true, status: true, hourStart: true, hourCount: true } });
        if (!existing) {
            // Anyone can report from a browser: a flood of made-up kinds must not fill the free database
            if (facts.source === 'web' && (await db.errorGroup.count({ where: { source: 'web', createdAt: { gte: new Date(now.getTime() - HOUR_MS) } } })) >= MAX_NEW_WEB_KINDS_PER_HOUR) return;
            await db.errorGroup.create({
                data: { fingerprint, source: facts.source, kind: facts.kind, name: facts.name, message: facts.message, where: facts.where, topFrame: facts.topFrame, firstSeen: now, lastSeen: now, hourStart: now, samples: { create: sample } },
            });
            return;
        }

        const newHour = now - new Date(existing.hourStart) > HOUR_MS;
        const reopened = existing.status === 'resolved' ? { status: 'open', regression: true, verdict: null, triage: null, triagedAt: null, emailedAt: null } : {};
        await db.errorGroup.update({
            where: { id: existing.id },
            data: { count: { increment: 1 }, lastSeen: now, ...(newHour ? { hourStart: now, hourCount: 1 } : { hourCount: { increment: 1 } }), ...reopened },
        });
        await db.errorSample.create({ data: { groupId: existing.id, ...sample } });
        const old = await db.errorSample.findMany({ where: { groupId: existing.id }, orderBy: { at: 'desc' }, skip: MAX_SAMPLES, select: { id: true } });
        if (old.length) await db.errorSample.deleteMany({ where: { id: { in: old.map((row) => row.id) } } });
    } catch (err) {
        // Two first occurrences at once: the other one created the group; count this one
        if (err.code === 'P2002' && !input.retried) return recordError({ ...input, retried: true }, { db, now });
        logFailure(err);
    }
};

/** Fire-and-forget, for request handlers and crash hooks. */
const recordErrorAsync = (input) => {
    recordError(input).catch(logFailure);
};

module.exports = { recordError, recordErrorAsync };
