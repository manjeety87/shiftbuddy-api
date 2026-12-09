const prisma = require('../config/prisma');

/**
 * A shift of `userId`'s changed: every active share of their schedule is marked, and the
 * notifier emails the viewer once things are quiet (10 min after the last change, at most
 * an hour after the first). Never fails the change itself: the 6-hourly reconcile
 * catches a mark that didn't make it.
 */
const markScheduleChanged = (userId, at = new Date()) =>
    prisma.$executeRaw`
        UPDATE "share_grants"
        SET "changedAt" = ${at}, "firstChangedAt" = COALESCE("firstChangedAt", ${at}), "updatedAt" = NOW()
        WHERE "ownerId" = ${userId} AND "revokedAt" IS NULL AND ("expiresAt" IS NULL OR "expiresAt" > NOW())`
        .then(() => undefined)
        .catch((err) => console.error('Marking a schedule change failed:', err.message));

/** Wraps a service function whose first argument is the user: marks their shares once it has written. */
const marksChange =
    (write) =>
    async (userId, ...args) => {
        const result = await write(userId, ...args);
        await markScheduleChanged(userId);
        return result;
    };

module.exports = { markScheduleChanged, marksChange };
