const { test } = require('node:test');
const assert = require('node:assert/strict');
const { bugEmail } = require('../src/emails/bugEmail');
const { sendBugAlerts, pruneErrors } = require('../src/services/errorAlert.service');

const now = new Date('2026-12-10T12:00:00Z');
const bug = (id, extra = {}) => ({ id, verdict: 'bug', status: 'open', emailedAt: null, regression: false, name: 'TypeError', message: '<b>x</b> is undefined', where: 'PATCH /api/shifts/:shiftId', topFrame: 'src/services/shift.service.js:12', count: 3, hourCount: 3, firstSeen: now, lastSeen: now, triagedAt: now, triage: { summary: `Bug ${id}`, cause: 'job is null', fix: 'Check job first', confidence: 'high' }, samples: [{ stack: 'TypeError: x\n at a (src/services/shift.service.js:12:5)' }], ...extra });
const fakeDb = ({ waiting = [], emailedToday = 0 } = {}) => {
    const updates = [];
    return {
        updates,
        errorGroup: {
            count: async () => emailedToday,
            findMany: async () => waiting,
            update: async (args) => (updates.push(args), {}),
            deleteMany: async (args) => (updates.push(['delete', args]), { count: 2 }),
        },
    };
};

test('the bug email says what broke, where, how often, and the suggested fix', async () => {
    const email = await bugEmail({ group: bug('g1'), webUrl: 'https://app.example.com' });
    assert.equal(email.subject, 'Bug: Bug g1');
    assert.match(email.text, /PATCH \/api\/shifts\/:shiftId/);
    assert.match(email.text, /Suggested fix \(high confidence\)/);
    assert.match(email.text, /Check job first/);
    assert.match(email.html, /href="https:\/\/app\.example\.com\/admin\/errors\/g1"/);
    assert.match(email.html, /&lt;b&gt;x&lt;\/b&gt;/);
    const regression = await bugEmail({ group: bug('g2', { regression: true }), webUrl: 'https://x' });
    assert.match(regression.subject, /^Bug \(back again\): /);
});

test('at most 5 a day: the 6th waits for tomorrow', async () => {
    const sent = [];
    const db = fakeDb({ waiting: [1, 2, 3, 4, 5, 6].map((n) => bug(`g${n}`)) });
    const result = await sendBugAlerts({ db, send: async (email) => (sent.push(email), { id: 'e' }), now, to: 'mann@example.com' });
    assert.equal(result.sent, 5);
    assert.equal(sent.length, 5);
    assert.ok(sent.every((email) => email.to === 'mann@example.com' && email.idempotencyKey.startsWith('error-alert/')));
    assert.equal(db.updates.filter((update) => update.data?.emailedAt).length, 5);
});

test('emails already sent today count against the 5', async () => {
    const sent = [];
    await sendBugAlerts({ db: fakeDb({ waiting: [bug('g1'), bug('g2')], emailedToday: 4 }), send: async (email) => (sent.push(email), {}), now, to: 'm@x.com' });
    assert.equal(sent.length, 1);
});

test('an untriaged spike (the agent couldn’t look) is emailed too', async () => {
    const sent = [];
    await sendBugAlerts({ db: fakeDb({ waiting: [bug('g9', { verdict: null, triage: null, hourCount: 60 })] }), send: async (email) => (sent.push(email), {}), now, to: 'm@x.com' });
    assert.equal(sent.length, 1);
    assert.match(sent[0].subject, /not looked at yet/i);
});

test('no ALERT_EMAIL: nothing is sent', async () => {
    const result = await sendBugAlerts({ db: fakeDb({ waiting: [bug('g1')] }), send: async () => assert.fail('sent'), now, to: undefined });
    assert.equal(result.sent, 0);
});

test('a failed send is not marked, so it is tried again', async () => {
    const db = fakeDb({ waiting: [bug('g1')] });
    await sendBugAlerts({ db, send: async () => { throw new Error('resend down'); }, now, to: 'm@x.com' });
    assert.equal(db.updates.length, 0);
});

test('old groups that aren’t bugs are deleted after 30 days', async () => {
    const db = fakeDb();
    await pruneErrors({ db, now });
    const [, args] = db.updates.find((update) => update[0] === 'delete');
    assert.equal(args.where.lastSeen.lt.toISOString(), '2026-11-10T12:00:00.000Z');
    assert.deepEqual(args.where.OR, [{ verdict: null }, { verdict: { not: 'bug' } }]);
});

test('a long stack line wraps instead of widening the email on a phone', () => {
    const { codeBlock } = require('../src/emails/blocks');
    const { mjml } = codeBlock('at applyProposal (/opt/render/project/src/src/services/assistant.service.js:356:60)');
    assert.match(mjml, /white-space:pre-wrap/);
    assert.match(mjml, /overflow-wrap:anywhere/);
    assert.doesNotMatch(mjml, /white-space:pre;/);
});
