const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DateTime } = require('luxon');
const svc = require('../src/services/lifecycle.service');

const now = new Date('2026-12-14T12:00:00Z');
const daysAgo = (n) => new Date(now.getTime() - n * 24 * 3600000);
const user = (extra = {}) => ({ id: 'u1', name: 'Priya', email: 'priya@test.local', isEmailVerified: true, createdAt: daysAgo(3), welcomedAt: daysAgo(3), features: {}, timeZone: 'America/Toronto', _count: { shifts: 0 }, sessions: [{ lastUsedAt: daysAgo(3) }], ...extra });
const fakeDb = ({ users = [], sent = [], firstShifts = [], shifts = [], missing = false } = {}) => {
    const created = [];
    const gone = () => {
        if (missing) throw Object.assign(new Error('no table'), { code: 'P2021' });
    };
    return {
        created,
        user: { findMany: async () => users },
        shift: { groupBy: async () => firstShifts, findMany: async () => shifts },
        lifecycleEmail: {
            findMany: async () => (gone(), sent),
            create: async (args) => (gone(), created.push(args.data), args.data),
        },
    };
};

test('a check-in goes once, is recorded, and carries its stop link', async () => {
    const sentMail = [];
    const db = fakeDb({ users: [user()] });
    const result = await svc.sendCheckIns({ db, send: async (mail) => (sentMail.push(mail), {}), now, webUrl: 'https://x' });
    assert.equal(result.sent, 1);
    assert.equal(db.created[0].kind, 'getStarted');
    assert.match(sentMail[0].text, /Stop these emails/);
    assert.equal(sentMail[0].idempotencyKey, 'lifecycle/u1/getStarted/once');
    assert.ok(sentMail[0].headers['List-Unsubscribe']);
});

test('the cap holds a second check-in back for 3 days', async () => {
    const db = fakeDb({ users: [user({ createdAt: daysAgo(8), welcomedAt: daysAgo(8) })], sent: [{ userId: 'u1', kind: 'getStarted', key: 'once', sentAt: daysAgo(1) }] });
    const result = await svc.sendCheckIns({ db, send: async () => assert.fail('sent'), now, webUrl: 'https://x' });
    assert.equal(result.sent, 0);
});

test('a user with a shift gets no getting-started emails', async () => {
    const db = fakeDb({ users: [user({ _count: { shifts: 2 } })], firstShifts: [{ userId: 'u1', _min: { createdAt: daysAgo(2) } }] });
    assert.equal((await svc.sendCheckIns({ db, send: async () => assert.fail('sent'), now, webUrl: 'https://x' })).sent, 0);
});

test('a failed send is not recorded (tried next run); a quota error stops the run', async () => {
    const db = fakeDb({ users: [user(), user({ id: 'u2', email: 'b@test.local' })] });
    let calls = 0;
    const result = await svc.sendCheckIns({ db, send: async () => { calls++; throw Object.assign(new Error('quota'), { resendName: 'daily_quota_exceeded' }); }, now, webUrl: 'https://x' });
    assert.equal(calls, 1);
    assert.equal(result.sent, 0);
    assert.equal(db.created.length, 0);
});

test('before the migration the jobs skip quietly', async () => {
    const db = fakeDb({ users: [user()], missing: true });
    assert.deepEqual(await svc.sendCheckIns({ db, send: async () => assert.fail('sent'), now, webUrl: 'https://x' }), { sent: 0 });
});

test('the week ahead goes on Sunday at its time, once, only with shifts next week', async () => {
    const zone = 'America/Toronto';
    const sundayEvening = DateTime.fromISO('2026-12-13T18:30', { zone }).toJSDate();
    const monday = DateTime.fromISO('2026-12-14T09:00', { zone });
    const job = { companyName: 'Boathouse', title: 'Sales', color: '#5B8A9A', hourlyRate: 18 };
    const shifts = [
        { startTime: monday.toJSDate(), endTime: monday.plus({ hours: 8 }).toJSDate(), job, userId: 'u1' },
        { startTime: monday.plus({ hours: 4 }).toJSDate(), endTime: monday.plus({ hours: 10 }).toJSDate(), job, userId: 'u1' },
    ];
    const sentMail = [];
    const db = fakeDb({ users: [user({ features: { pay: true }, _count: { shifts: 2 } })], shifts });
    await svc.sendWeekPreviews({ db, send: async (mail) => (sentMail.push(mail), {}), now: sundayEvening, webUrl: 'https://x' });
    assert.equal(sentMail.length, 1);
    assert.match(sentMail[0].subject, /2 shifts, 14 h/);
    assert.match(sentMail[0].text, /\$252\.00/);
    assert.match(sentMail[0].text, /1 clash/);
    assert.equal(db.created[0].key, '2026-12-14');
    // Already sent this week; and not before 6 PM
    const again = fakeDb({ users: [user({ _count: { shifts: 2 } })], shifts, sent: [{ userId: 'u1', kind: 'weekAhead', key: '2026-12-14', sentAt: sundayEvening }] });
    assert.equal((await svc.sendWeekPreviews({ db: again, send: async () => assert.fail('twice'), now: sundayEvening, webUrl: 'https://x' })).sent, 0);
    const early = DateTime.fromISO('2026-12-13T15:00', { zone }).toJSDate();
    assert.equal((await svc.sendWeekPreviews({ db: fakeDb({ users: [user()], shifts }), send: async () => assert.fail('early'), now: early, webUrl: 'https://x' })).sent, 0);
});

test('sign-in alerts: a device kind seen in the last 90 days is known (log out and in: no email); a new one alerts once', async () => {
    const chromeMac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Version/18.1 Mobile Safari/604.1';
    const rows = [];
    const db = {
        lifecycleEmail: {
            findMany: async () => rows.filter((row) => row.kind === 'knownDevice'),
            upsert: async ({ create, update, where }) => {
                const found = rows.find((row) => row.key === where.userId_kind_key.key);
                if (found) Object.assign(found, update);
                else rows.push({ ...create });
            },
        },
    };
    const mailbox = [];
    const send = async (message) => (mailbox.push(message), {});
    const user = { id: 'u1', email: 'p@test.local', isEmailVerified: true, features: {} };
    const signIn = (userAgent, at, others = []) => svc.sendSignInAlert({ user, userAgent, otherUserAgents: others, send, now: at, webUrl: 'https://x', db });

    await signIn(chromeMac, now); // the very first sign-in: remembered, no email
    await signIn(chromeMac, new Date(now.getTime() + 3600e3)); // logged out and in again
    await signIn(chromeMac, new Date(now.getTime() + 30 * 24 * 3600e3)); // a month later
    assert.equal(mailbox.length, 0);
    await signIn(iphone, new Date(now.getTime() + 31 * 24 * 3600e3)); // a new kind of device
    assert.equal(mailbox.length, 1);
    await signIn(iphone, new Date(now.getTime() + 32 * 24 * 3600e3));
    assert.equal(mailbox.length, 1);
    // Not seen for more than 90 days: new again
    await signIn(chromeMac, new Date(now.getTime() + 125 * 24 * 3600e3));
    assert.equal(mailbox.length, 2);
});

test('a sign-in alert only for a new kind of device, with the switch on, for a verified account', async () => {
    const sentMail = [];
    const noHistory = { lifecycleEmail: { findMany: async () => [], upsert: async () => ({}) } };
    const send = async (mail) => (sentMail.push(mail), {});
    const chrome = 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36';
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Version/18.1 Mobile Safari/604.1';
    const base = { id: 'u1', email: 'p@test.local', isEmailVerified: true, features: {} };
    await svc.sendSignInAlert({ user: base, userAgent: chrome, otherUserAgents: [iphone], send, now, webUrl: 'https://x', db: noHistory });
    assert.equal(sentMail.length, 1);
    assert.match(sentMail[0].text, /Chrome on Windows/);
    await svc.sendSignInAlert({ user: base, userAgent: chrome, otherUserAgents: [chrome], send, now, webUrl: 'https://x', db: noHistory });
    await svc.sendSignInAlert({ user: { ...base, features: { signInAlerts: false } }, userAgent: chrome, otherUserAgents: [iphone], send, now, webUrl: 'https://x', db: noHistory });
    await svc.sendSignInAlert({ user: { ...base, isEmailVerified: false }, userAgent: chrome, otherUserAgents: [iphone], send, now, webUrl: 'https://x', db: noHistory });
    assert.equal(sentMail.length, 1);
});
