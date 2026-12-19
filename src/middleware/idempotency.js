const { createHash } = require('crypto');
const prisma = require('../config/prisma');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');

// A save that answers after the app gave up waiting still went through; pressing Save
// again must not make a second one. The app sends the same `Idempotency-Key` for every
// try of one save, and a repeat gets the first one's answer (Stripe's pattern; the IETF
// draft draft-ietf-httpapi-idempotency-key-header). Without the header nothing changes.

const KEY_PATTERN = /^[\w-]{16,64}$/;
/** How long an answer is kept for a repeat */
const KEEP_MS = 24 * 60 * 60 * 1000;
/** A save with no answer after this long died with its server: a repeat may run */
const ABANDONED_MS = 60 * 1000;
/** A repeat that arrives while the first is still saving waits for it (under the apps' own 15 s) */
const WAIT_MS = 10 * 1000;
const POLL_MS = 250;
const HOUR_MS = 60 * 60 * 1000;

/** What was asked: the same key with anything else in it is not a repeat */
const fingerprintOf = (req) => createHash('sha256').update(JSON.stringify([req.method, req.originalUrl, req.body ?? null])).digest('hex');

// The code may be live before the migration: saves then work as before, unprotected
const isTableMissing = (err) => err.code === 'P2021';

const inProgress = () => new ApiError(409, 'Your first save is still going through. Wait a few seconds, then try again.', { code: 'SAVE_IN_PROGRESS' });
const alreadySaved = () => new ApiError(422, 'Your first save went through, before these changes. Close this and open it from your list to change it.', { code: 'ALREADY_SAVED' });

/** Takes the key for this request. Resolves to the earlier answer when there is one, or null when this request should run. */
const claim = async (db, { userId, key, fingerprint }, { waitMs, pollMs }) => {
    const giveUpAt = Date.now() + waitMs;
    for (;;) {
        // One insert decides who runs: the primary key lets a single request in
        const { count } = await db.idempotencyKey.createMany({ data: [{ userId, key, fingerprint }], skipDuplicates: true });
        if (count === 1) return null;

        const first = await db.idempotencyKey.findUnique({ where: { userId_key: { userId, key } } });
        if (!first) continue; // it failed and let go of the key just now: try to take it
        if (first.statusCode) {
            if (first.fingerprint !== fingerprint) throw alreadySaved();
            return first;
        }
        if (Date.now() - first.createdAt.getTime() > ABANDONED_MS) {
            await db.idempotencyKey.deleteMany({ where: { userId, key, statusCode: null, createdAt: first.createdAt } });
            continue;
        }
        if (Date.now() >= giveUpAt) throw inProgress();
        await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
};

/**
 * Goes after auth and validation, on routes that create something. Only a success is
 * kept: a refusal (a clash, a missing job) saved nothing, so the same form may try again
 * with the same key, changed or not.
 */
const createIdempotent = ({ db = prisma, waitMs = WAIT_MS, pollMs = POLL_MS } = {}) =>
    asyncHandler(async (req, res, next) => {
        const key = req.get('Idempotency-Key');
        if (!key) return next();
        if (!KEY_PATTERN.test(key)) throw new ApiError(400, 'Idempotency-Key must be 16–64 letters, digits, - or _');

        const userId = req.user.id;
        let earlier;
        try {
            earlier = await claim(db, { userId, key, fingerprint: fingerprintOf(req) }, { waitMs, pollMs });
        } catch (err) {
            if (isTableMissing(err)) return next();
            throw err;
        }
        if (earlier) return res.status(earlier.statusCode).set('Idempotent-Replayed', 'true').json(earlier.body);

        // Kept before it is sent, so a repeat can't arrive in between. It runs even when the
        // app has stopped listening: that is the very case this is for.
        const send = res.json.bind(res);
        res.json = (body) => {
            const where = { userId, key };
            const ok = res.statusCode >= 200 && res.statusCode < 300;
            const kept = ok
                ? db.idempotencyKey.updateMany({ where, data: { statusCode: res.statusCode, body: JSON.parse(JSON.stringify(body)) } })
                : db.idempotencyKey.deleteMany({ where });
            kept.catch((err) => console.error('Idempotency key not updated:', err.message)).then(() => send(body));
            return res;
        };
        next();
    });

const purgeIdempotencyKeys = async (db = prisma) => {
    const { count } = await db.idempotencyKey.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - KEEP_MS) } } });
    return count;
};

/** At start and every hour; safe with several servers. */
const scheduleIdempotencyPurge = () => {
    const run = () => purgeIdempotencyKeys().catch((err) => !isTableMissing(err) && console.error('Idempotency key purge failed:', err.message));
    run();
    setInterval(run, HOUR_MS).unref();
};

module.exports = { idempotent: createIdempotent(), createIdempotent, purgeIdempotencyKeys, scheduleIdempotencyPurge, KEEP_MS, ABANDONED_MS };
