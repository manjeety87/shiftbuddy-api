const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { triagePending, sourceContext } = require('../src/services/errorTriage.service');

const now = new Date('2026-12-10T12:00:00Z');
const group = (extra = {}) => ({ id: 'g1', source: 'api', kind: 'crash', name: 'TypeError', message: "Cannot read properties of undefined (reading 'id')", where: 'PATCH /api/shifts/:shiftId', count: 3, hourCount: 3, hourStart: new Date(now.getTime() - 600000), firstSeen: now, lastSeen: now, verdict: null, triagedAt: null, regression: false, samples: [{ stack: 'TypeError: x\n at updateShift (src/services/shift.service.js:12:5)', release: 'abc1234' }], ...extra });
const fakeDb = (groups) => {
    const updates = [];
    return { updates, errorGroup: { findMany: async () => groups, update: async (args) => (updates.push(args), {}) } };
};
const bugAnswer = JSON.stringify({ verdict: 'bug', summary: 'Editing a shift without a job crashes', cause: 'job is null', fix: 'Check job in shift.service.js:12', confidence: 'high' });

test('known noise is settled by the rules, without asking the model', async () => {
    const db = fakeDb([group({ name: 'PrismaClientInitializationError', message: "Can't reach database server" })]);
    let asked = 0;
    await triagePending({ db, generate: async () => (asked++, bugAnswer), readSource: () => '', now });
    assert.equal(asked, 0);
    assert.equal(db.updates[0].data.verdict, 'noise');
    assert.match(db.updates[0].data.triage.summary, /Known noise/);
});

test('anything else goes to the agent, with the code around it, and its verdict is kept', async () => {
    const db = fakeDb([group()]);
    let prompt = '';
    await triagePending({ db, generate: async (text) => ((prompt = text), bugAnswer), readSource: () => 'src/services/shift.service.js:12\n12 | return job.id;', now });
    assert.match(prompt, /return job\.id/);
    assert.equal(db.updates[0].data.verdict, 'bug');
    assert.equal(db.updates[0].data.triage.fix, 'Check job in shift.service.js:12');
    assert.equal(db.updates[0].data.triagedAt.getTime(), now.getTime());
});

test('a busy model leaves it untriaged and stops the run (its quota is the assistant’s too)', async () => {
    const db = fakeDb([group({ id: 'a' }), group({ id: 'b' })]);
    let asked = 0;
    await triagePending({ db, generate: async () => { asked++; throw new Error('busy'); }, readSource: () => '', now });
    assert.equal(asked, 1);
    assert.equal(db.updates.length, 0);
});

test('an answer that can’t be read becomes watch, so it isn’t asked again every minute', async () => {
    const db = fakeDb([group()]);
    await triagePending({ db, generate: async () => 'no idea', readSource: () => '', now });
    assert.equal(db.updates[0].data.verdict, 'watch');
});

test('a watched error that hits 20 in an hour is looked at again, once that hour', async () => {
    const spiking = group({ verdict: 'watch', hourCount: 25, triagedAt: new Date(now.getTime() - 2 * 3600000) });
    const already = group({ id: 'g2', verdict: 'watch', hourCount: 25, triagedAt: new Date(now.getTime() - 60000) });
    const db = fakeDb([spiking, already]);
    const asked = [];
    await triagePending({ db, generate: async (text) => (asked.push(text), bugAnswer), readSource: () => '', now });
    assert.equal(asked.length, 1);
    assert.match(asked[0], /25 times in the last hour/);
});

test('at most 3 a run', async () => {
    const db = fakeDb([1, 2, 3, 4, 5].map((n) => group({ id: `g${n}` })));
    await triagePending({ db, generate: async () => bugAnswer, readSource: () => '', now });
    assert.equal(db.updates.length, 3);
});

test('sourceContext shows numbered lines around our frames, and nothing outside src/', () => {
    const text = sourceContext('at x (/opt/render/project/src/src/domain/errorTriage.js:5:3)\nat y (../../etc/passwd:1:1)', path.join(__dirname, '..'));
    assert.match(text, /src\/domain\/errorTriage\.js:5/);
    assert.match(text, /^\s*5 \|/m);
    assert.doesNotMatch(text, /passwd/);
});
