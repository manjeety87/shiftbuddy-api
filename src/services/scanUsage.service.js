const { DateTime } = require('luxon');
const prisma = require('../config/prisma');
const ApiError = require('../utils/ApiError');

// Everyone's scans go through one Gemini key, so each person gets their own share of it:
// one person can't use up the others'. In the database, not in memory like the rate
// limiters: a restart would hand everyone a new day. Different limits per plan go here.
const SCANS_PER_DAY = 20;

// The code may be live before the migration: scans then work as before, uncounted
const isTableMissing = (err) => err.code === 'P2021';

/** The person's own day, and when their next one starts. */
const dayOf = (now, timeZone) => {
    const local = DateTime.fromJSDate(now, { zone: timeZone });
    return { day: local.toISODate(), resetsAt: local.plus({ days: 1 }).startOf('day').toUTC().toISO() };
};

const describe = (count, resetsAt) => ({ limit: SCANS_PER_DAY, left: Math.max(0, SCANS_PER_DAY - count), resetsAt });

/** `{ limit, left, resetsAt }` for today, or null when scans aren't counted yet. */
const getScanUsage = async (userId, { timeZone, db = prisma, now = new Date() }) => {
    const { day, resetsAt } = dayOf(now, timeZone);
    try {
        const row = await db.scanUsage.findUnique({ where: { userId_day: { userId, day } } });
        return describe(row?.count ?? 0, resetsAt);
    } catch (err) {
        if (isTableMissing(err)) return null;
        throw err;
    }
};

/**
 * Counts one scan before it starts, so two at once can't both take the last one; 429
 * SCAN_LIMIT when there is none left. `giveBack` is for a scan that failed on our side,
 * and returns it to the day it came from, even past midnight.
 */
const takeScan = async (userId, { timeZone, db = prisma, now = new Date() }) => {
    const { day, resetsAt } = dayOf(now, timeZone);
    try {
        await db.scanUsage.createMany({ data: [{ userId, day, count: 0 }], skipDuplicates: true });
        const { count: taken } = await db.scanUsage.updateMany({ where: { userId, day, count: { lt: SCANS_PER_DAY } }, data: { count: { increment: 1 } } });
        if (taken === 0) {
            throw new ApiError(429, `You’ve used all ${SCANS_PER_DAY} scans for today. You get ${SCANS_PER_DAY} more at midnight.`, { code: 'SCAN_LIMIT', ...describe(SCANS_PER_DAY, resetsAt) });
        }
    } catch (err) {
        if (isTableMissing(err)) return { usage: null, giveBack: async () => {} };
        throw err;
    }

    let given = false;
    const giveBack = async () => {
        if (given) return;
        given = true;
        await db.scanUsage.updateMany({ where: { userId, day, count: { gt: 0 } }, data: { count: { decrement: 1 } } });
    };
    return { usage: await getScanUsage(userId, { timeZone, db, now }), giveBack };
};

module.exports = { SCANS_PER_DAY, getScanUsage, takeScan };
