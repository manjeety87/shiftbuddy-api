const { test } = require('node:test');
const assert = require('node:assert/strict');
const { recordError } = require('../src/services/errorLog.service');

const now = new Date('2026-12-10T12:00:00Z');
const fakeDb = (existing = null, { failWith } = {}) => {
    const calls = [];
    const fail = () => {
        if (failWith) throw failWith;
    };
    return {
        calls,
        errorGroup: {
            findUnique: async (args) => (fail(), calls.push(['findGroup', args]), existing),
            create: async (args) => (calls.push(['createGroup', args]), { id: 'g-new', ...args.data }),
            update: async (args) => (calls.push(['updateGroup', args]), { id: existing.id }),
        },
        errorSample: {
            create: async (args) => (calls.push(['createSample', args]), {}),
            findMany: async (args) => (calls.push(['findSamples', args]), [{ id: 's11' }, { id: 's12' }]),
            deleteMany: async (args) => (calls.push(['deleteSamples', args]), { count: 2 }),
        },
    };
};
const crash = () => Object.assign(new TypeError("Cannot read properties of undefined (reading 'id') for priya@gmail.com"), { stack: "TypeError: x\n    at updateShift (/opt/render/project/src/src/services/shift.service.js:120:17)" });

test('a new kind of error creates its group with the first sample, scrubbed', async () => {
    const db = fakeDb();
    await recordError({ source: 'api', kind: 'crash', error: crash(), where: 'PATCH /api/shifts/:shiftId', userId: 'u1', statusCode: 500 }, { db, now });
    const [, create] = db.calls.find(([name]) => name === 'createGroup');
    assert.equal(create.data.name, 'TypeError');
    assert.equal(create.data.topFrame, 'src/services/shift.service.js:120');
    assert.ok(!create.data.message.includes('priya@gmail.com'));
    assert.equal(create.data.samples.create.userId, 'u1');
});

test('the next one counts, within the hour and overall', async () => {
    const db = fakeDb({ id: 'g1', status: 'open', hourStart: new Date(now.getTime() - 10 * 60000), hourCount: 4 });
    await recordError({ source: 'api', kind: 'crash', error: crash(), where: 'x' }, { db, now });
    const [, update] = db.calls.find(([name]) => name === 'updateGroup');
    assert.deepEqual(update.data.count, { increment: 1 });
    assert.deepEqual(update.data.hourCount, { increment: 1 });
    assert.ok(db.calls.some(([name]) => name === 'createSample'));
    // Only the last 10 samples are kept
    const [, trim] = db.calls.find(([name]) => name === 'findSamples');
    assert.equal(trim.skip, 10);
    assert.deepEqual(db.calls.find(([name]) => name === 'deleteSamples')[1].where.id, { in: ['s11', 's12'] });
});

test('an hour later the hourly count starts again', async () => {
    const db = fakeDb({ id: 'g1', status: 'open', hourStart: new Date(now.getTime() - 61 * 60000), hourCount: 30 });
    await recordError({ source: 'api', kind: 'crash', error: crash(), where: 'x' }, { db, now });
    const [, update] = db.calls.find(([name]) => name === 'updateGroup');
    assert.equal(update.data.hourCount, 1);
    assert.equal(update.data.hourStart.getTime(), now.getTime());
});

test('a resolved error that comes back reopens as a regression, to be triaged and emailed again', async () => {
    const db = fakeDb({ id: 'g1', status: 'resolved', verdict: 'bug', hourStart: now, hourCount: 1 });
    await recordError({ source: 'api', kind: 'crash', error: crash(), where: 'x' }, { db, now });
    const [, update] = db.calls.find(([name]) => name === 'updateGroup');
    assert.equal(update.data.status, 'open');
    assert.equal(update.data.regression, true);
    assert.equal(update.data.verdict, null);
    assert.equal(update.data.emailedAt, null);
});

test('a muted error stays muted', async () => {
    const db = fakeDb({ id: 'g1', status: 'muted', hourStart: now, hourCount: 1 });
    await recordError({ source: 'api', kind: 'crash', error: crash(), where: 'x' }, { db, now });
    assert.equal(db.calls.find(([name]) => name === 'updateGroup')[1].data.status, undefined);
});

test('recording never throws, even when the database is down', async () => {
    const db = fakeDb(null, { failWith: new Error("Can't reach database server") });
    await assert.doesNotReject(recordError({ source: 'api', kind: 'crash', error: crash(), where: 'x' }, { db, now }));
});

test('past 100 new kinds of browser error in an hour, more new kinds are dropped (the report door is open)', async () => {
    const db = fakeDb();
    db.errorGroup.count = async () => 100;
    await recordError({ source: 'web', kind: 'crash', name: 'Error', message: 'random 1', where: '/x' }, { db, now });
    assert.ok(!db.calls.some(([name]) => name === 'createGroup'));
    // API errors are ours and always kept
    await recordError({ source: 'api', kind: 'crash', error: crash(), where: 'x' }, { db, now });
    assert.ok(db.calls.some(([name]) => name === 'createGroup'));
});
