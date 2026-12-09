const { test } = require('node:test');
const assert = require('node:assert/strict');
const { changeEmail } = require('../src/emails/changeEmail');
const { dueGrantFilter, processGrant, sendChangeEmails, QuotaError } = require('../src/services/notify.service');
const { snapshotOf } = require('../src/domain/scheduleDiff');

const now = new Date('2026-12-09T15:00:00Z');
const boathouse = { id: 'boathouse', companyName: 'Boathouse', title: 'Retail Sales Supervisor', color: '#5B8A9A' };
const thuEvening = { s: '2026-12-11T23:00:00.000Z', e: '2026-12-12T02:00:00.000Z', j: 'boathouse' }; // Thu 6–9 PM Toronto
const changed = { kind: 'changed', shift: { ...thuEvening, s: '2026-12-11T22:30:00.000Z' }, was: thuEvening };
const added = { kind: 'added', shift: { s: '2026-12-13T16:45:00.000Z', e: '2026-12-14T01:15:00.000Z', j: 'boathouse' } };

test('changeEmail lists days in order, in the viewer\'s zone', async () => {
    const email = await changeEmail({ ownerName: 'Mann', changes: [changed, added], jobsById: { boathouse }, timeZone: 'America/Toronto', webUrl: 'https://app.example.com', stopUrl: 'https://app.example.com/api/emails/stop?token=t' });
    assert.equal(email.subject, 'Mann changed 2 shifts');
    assert.match(email.text, /Fri 11 Dec: 6–9 PM → 5:30–9 PM \(Boathouse\)[\s\S]*Sun 13 Dec: added, 11:45 AM–8:15 PM \(Boathouse\)/);
    assert.match(email.html, /href="https:\/\/app\.example\.com\/sharing"/);
    // Regina keeps UTC−6 all year (Vancouver's rules changed in 2026: a zone without DST keeps this test stable)
    const pacific = await changeEmail({ ownerName: 'Mann', changes: [changed], jobsById: { boathouse }, timeZone: 'America/Regina', webUrl: 'https://x', stopUrl: 'https://x/s' });
    assert.match(pacific.text, /Fri 11 Dec: 5–8 PM → 4:30–8 PM/);
    assert.equal(pacific.subject, 'Mann changed a shift');
});

test('dueGrantFilter excludes revoked and expired', () => {
    const where = dueGrantFilter(now);
    assert.equal(where.revokedAt, null);
    assert.ok(JSON.stringify(where).includes('"expiresAt":null'));
    assert.deepEqual(where.changedAt, { not: null });
    assert.deepEqual(where.grantee, { isEmailVerified: true, deletionRequestedAt: null });
});

/** A stand-in for Prisma that records every write. */
const fakeDb = ({ shifts = [], leaseFree = true, jobs = [boathouse], grants = [], shiftError = null } = {}) => {
    const writes = [];
    return {
        writes,
        shareGrant: {
            updateMany: async (args) => (writes.push(['updateMany', args]), { count: leaseFree ? 1 : 0 }),
            update: async (args) => (writes.push(['update', args]), {}),
            findMany: async () => grants,
        },
        shift: {
            findMany: async () => {
                if (shiftError) throw shiftError;
                return shifts;
            },
        },
        job: { findMany: async () => jobs },
    };
};
const thursdayShift = { id: 'a', startTime: new Date(thuEvening.s), endTime: new Date(thuEvening.e), jobId: 'boathouse', missedReason: null };
const grant = (extra = {}) => ({
    id: 'g1',
    changedAt: new Date(now.getTime() - 11 * 60000),
    firstChangedAt: new Date(now.getTime() - 11 * 60000),
    notifiedAt: new Date('2026-12-01T00:00:00Z'),
    notifiedSnapshot: {},
    sendAttempts: 0,
    owner: { id: 'o1', name: 'Mann', timeZone: 'America/Toronto' },
    grantee: { id: 'v1', email: 'priya@gmail.com', features: {}, timeZone: null },
    ...extra,
});
const snapshotWrites = (db) => db.writes.filter(([, args]) => args.data && 'notifiedSnapshot' in args.data);

test('a quota error leaves the grant changed', async () => {
    const db = fakeDb({ shifts: [thursdayShift] });
    const send = async () => {
        throw Object.assign(new Error('quota'), { resendName: 'daily_quota_exceeded' });
    };
    await assert.rejects(processGrant(grant(), { db, send, now }), QuotaError);
    assert.equal(snapshotWrites(db).length, 0);
    assert.ok(!db.writes.some(([, args]) => args.data && args.data.changedAt === null));
});

test('a sent email moves the snapshot on, and clears the mark only if nothing newer came in', async () => {
    const db = fakeDb({ shifts: [thursdayShift] });
    const sent = [];
    const result = await processGrant(grant(), { db, send: async (email) => (sent.push(email), { id: 'e1' }), now });
    assert.equal(result, 'sent');
    assert.equal(sent.length, 1);
    assert.match(sent[0].idempotencyKey, /^share-change\/g1\/2026-12-01T00:00:00\.000Z\/[0-9a-f]{16}$/);
    assert.ok(sent[0].headers['List-Unsubscribe']);
    assert.deepEqual(snapshotWrites(db)[0][1].data.notifiedSnapshot, snapshotOf([thursdayShift], now));
    const clear = db.writes.find(([, args]) => args.data && args.data.changedAt === null);
    assert.deepEqual(clear[1].where.changedAt, { lte: grant().changedAt });
});

test('no difference: no email, the mark is cleared', async () => {
    const db = fakeDb({ shifts: [thursdayShift] });
    let sends = 0;
    const result = await processGrant(grant({ notifiedSnapshot: snapshotOf([thursdayShift], now) }), { db, send: async () => sends++, now });
    assert.equal(result, 'clean');
    assert.equal(sends, 0);
});

test('a share with no snapshot yet gets a baseline, not an email', async () => {
    const db = fakeDb({ shifts: [thursdayShift] });
    let sends = 0;
    assert.equal(await processGrant(grant({ notifiedSnapshot: null }), { db, send: async () => sends++, now }), 'baseline');
    assert.equal(sends, 0);
    assert.equal(snapshotWrites(db).length, 1);
});

test('another run holds the lease: skipped', async () => {
    const db = fakeDb({ shifts: [thursdayShift], leaseFree: false });
    assert.equal(await processGrant(grant(), { db, send: async () => assert.fail('sent'), now }), 'busy');
});

test('the viewer turned these emails off: the snapshot moves on silently', async () => {
    const db = fakeDb({ shifts: [thursdayShift] });
    const result = await processGrant(grant({ grantee: { id: 'v1', email: 'p@gmail.com', features: { shareChangeEmails: false }, timeZone: null } }), { db, send: async () => assert.fail('sent'), now });
    assert.equal(result, 'off');
    assert.equal(snapshotWrites(db).length, 1);
});

const { inviteEmail } = require('../src/emails/inviteEmail');

test('invite never lists shifts', async () => {
    const email = await inviteEmail({ ownerName: 'Mann', hasAccount: true, duration: 'month', expiresAt: new Date('2027-01-08T12:00:00Z'), email: 'priya@gmail.com', webUrl: 'https://app.example.com' });
    assert.equal(email.subject, 'Mann shared their schedule with you');
    assert.match(email.text, /For: 1 month, until 8 Jan/);
    assert.match(email.html, /href="https:\/\/app\.example\.com\/sharing"/);
    assert.ok(!/AM|PM|Boathouse/.test(email.text), 'no shift details in an invite');
});

test('invite for someone without an account says to sign up with this address and links to /register?email=', async () => {
    const email = await inviteEmail({ ownerName: 'Mann', hasAccount: false, duration: 'week', expiresAt: new Date('2026-12-16T12:00:00Z'), email: 'priya+work@gmail.com', webUrl: 'https://app.example.com' });
    assert.match(email.html, /Create your account/);
    assert.match(email.html, /href="https:\/\/app\.example\.com\/register\?email=priya%2Bwork%40gmail\.com"/);
    assert.match(email.text, /Use this address, priya\+work@gmail\.com, so the schedule finds you/);
});

test('invite shows "Until <owner> stops sharing" when it never expires', async () => {
    const email = await inviteEmail({ ownerName: 'Mann', hasAccount: true, duration: 'forever', expiresAt: null, email: 'p@gmail.com', webUrl: 'https://x' });
    assert.match(email.text, /For: Until Mann stops sharing/);
});

const { durationOf, pendingInviteFilter } = require('../src/services/notify.service');
const { inviteAudience } = require('../src/emails/inviteEmail');

test('the claim re-checks that the share is still active', async () => {
    const db = fakeDb({ shifts: [thursdayShift] });
    await processGrant(grant(), { db, send: async () => ({}), now });
    const claim = db.writes.find(([kind, args]) => kind === 'updateMany' && args.data.sendingUntil)[1];
    assert.equal(claim.where.revokedAt, null);
    assert.ok(JSON.stringify(claim.where).includes('"expiresAt":null'));
});

test('invites that didn\'t go are retried: shares from the last 7 days with no invite yet', () => {
    const where = pendingInviteFilter(now);
    assert.deepEqual(where.inviteSentAt, null);
    assert.equal(where.revokedAt, null);
    assert.equal(where.createdAt.gte.toISOString(), '2026-12-02T15:00:00.000Z');
    const created = new Date('2026-12-01T00:00:00Z');
    assert.equal(durationOf(created, new Date('2026-12-08T00:00:00Z')), 'week');
    assert.equal(durationOf(created, new Date('2026-12-31T00:00:00Z')), 'month');
    assert.equal(durationOf(created, null), 'forever');
});

test('an address with an unverified account is told to sign in, not to create an account', () => {
    assert.equal(inviteAudience(null), 'new');
    assert.equal(inviteAudience({ isEmailVerified: false }), 'account');
    assert.equal(inviteAudience({ isEmailVerified: true }), 'account');
});

test('a change that lands during the send starts its own hour cap, not the old one', async () => {
    const db = fakeDb({ shifts: [thursdayShift] });
    await processGrant(grant(), { db, send: async () => ({ id: 'e1' }), now });
    const restart = db.writes.find(([, args]) => args.where?.changedAt?.gt);
    assert.ok(restart, 'expected a write for a newer change');
    assert.deepEqual(restart[1].where.changedAt, { gt: grant().changedAt });
    assert.deepEqual(restart[1].data, { firstChangedAt: now });
});

test('the idempotency key follows what the email says: a renamed job is a new email', async () => {
    const keys = [];
    for (const jobs of [[boathouse], [{ ...boathouse, companyName: 'Boathouse Kitsilano' }]]) {
        const db = fakeDb({ shifts: [thursdayShift], jobs });
        await processGrant(grant(), { db, send: async (email) => (keys.push(email.idempotencyKey), { id: 'e1' }), now });
    }
    assert.notEqual(keys[0], keys[1]);
});

test('an error before the send backs off instead of retrying every run', async () => {
    const db = fakeDb({ grants: [grant()], shiftError: new Error('connection reset') });
    const tally = await sendChangeEmails(now, { db, send: async () => ({ id: 'e1' }) });
    assert.equal(tally.failed, 1);
    const backoff = db.writes.find(([, args]) => args.data && args.data.sendAttempts === 1);
    assert.ok(backoff, 'expected the attempt to be recorded');
    assert.equal(backoff[1].data.nextAttemptAt.toISOString(), new Date(now.getTime() + 60000).toISOString());
    assert.equal(backoff[1].data.sendingUntil, null);
    assert.match(backoff[1].data.lastSendError, /connection reset/);
});
