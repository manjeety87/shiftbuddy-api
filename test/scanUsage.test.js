const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SCANS_PER_DAY, getScanUsage, takeScan } = require('../src/services/scanUsage.service');

// The table, with its primary key (userId, day). updateMany is one step, as in Postgres.
const fakeDb = ({ missing = false } = {}) => {
    const rows = new Map();
    const gone = () => {
        if (missing) throw Object.assign(new Error('no table'), { code: 'P2021' });
    };
    const id = ({ userId, day }) => `${userId}:${day}`;
    return {
        rows,
        scanUsage: {
            findUnique: async ({ where }) => (gone(), rows.get(id(where.userId_day)) ?? null),
            createMany: async ({ data: [row] }) => (gone(), rows.has(id(row)) ? { count: 0 } : (rows.set(id(row), { ...row }), { count: 1 })),
            updateMany: async ({ where, data }) => {
                gone();
                const row = rows.get(id(where));
                if (!row || (where.count.lt !== undefined && row.count >= where.count.lt) || (where.count.gt !== undefined && row.count <= where.count.gt)) return { count: 0 };
                row.count += data.count.increment ?? -data.count.decrement;
                return { count: 1 };
            },
        },
    };
};
const at = (iso, db, timeZone = 'America/Toronto') => ({ db, timeZone, now: new Date(iso) });

test('a person gets 20 scans a day, and the 21st says when there are more', async () => {
    const db = fakeDb();
    const today = at('2026-12-19T15:00:00Z', db);
    for (let n = 1; n <= SCANS_PER_DAY; n++) assert.equal((await takeScan('u1', today)).usage.left, SCANS_PER_DAY - n);
    await assert.rejects(takeScan('u1', today), (err) => err.statusCode === 429 && err.details.code === 'SCAN_LIMIT' && err.details.left === 0 && err.details.resetsAt === '2026-12-20T05:00:00.000Z');
    assert.equal((await takeScan('u2', today)).usage.left, SCANS_PER_DAY - 1); // someone else's are their own
});

test('two at once on the last one: only one gets it', async () => {
    const db = fakeDb();
    const today = at('2026-12-19T15:00:00Z', db);
    db.rows.set('u1:2026-12-19', { userId: 'u1', day: '2026-12-19', count: SCANS_PER_DAY - 1 });
    const results = await Promise.allSettled([takeScan('u1', today), takeScan('u1', today)]);
    assert.deepEqual(results.map((result) => result.status).sort(), ['fulfilled', 'rejected']);
});

test('the day is the person’s own: it turns at their midnight', async () => {
    const db = fakeDb();
    await takeScan('u1', at('2026-12-20T04:59:00Z', db)); // 11:59 PM in Toronto
    assert.equal((await getScanUsage('u1', at('2026-12-20T04:59:30Z', db))).left, SCANS_PER_DAY - 1);
    assert.equal((await getScanUsage('u1', at('2026-12-20T05:00:00Z', db))).left, SCANS_PER_DAY);
});

test('a scan given back goes to the day it came from, once', async () => {
    const db = fakeDb();
    const { giveBack } = await takeScan('u1', at('2026-12-20T04:59:59Z', db));
    await giveBack();
    await giveBack();
    assert.equal(db.rows.get('u1:2026-12-19').count, 0);
});

test('before the migration: scans work, with nothing to show', async () => {
    const db = fakeDb({ missing: true });
    const { usage, giveBack } = await takeScan('u1', at('2026-12-19T15:00:00Z', db));
    await giveBack();
    assert.equal(usage, null);
    assert.equal(await getScanUsage('u1', at('2026-12-19T15:00:00Z', db)), null);
});
