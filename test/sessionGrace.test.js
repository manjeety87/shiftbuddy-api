const { test } = require('node:test');
const assert = require('node:assert/strict');
const { graceAllows, GRACE_MS } = require('../src/domain/sessionGrace');
const { rotateSession } = require('../src/services/session.service');
const { generateRefreshToken, hashToken } = require('../src/utils/token');

const now = new Date('2026-12-14T12:00:00Z');

test('the previous token works once, within 30 seconds, for that session only', () => {
    assert.equal(GRACE_MS, 30000);
    const rotation = { previousHash: 'old', rotatedAt: new Date(now.getTime() - 10000) };
    assert.equal(graceAllows({ rotation, presentedHash: 'old', now }), true);
    assert.equal(graceAllows({ rotation, presentedHash: 'older', now }), false);
    assert.equal(graceAllows({ rotation: { ...rotation, rotatedAt: new Date(now.getTime() - 31000) }, presentedHash: 'old', now }), false);
    assert.equal(graceAllows({ rotation: null, presentedHash: 'old', now }), false);
});

const user = { id: '11111111-1111-4111-8111-111111111111', email: 'a@test.local' };
const sessionId = '22222222-2222-4222-8222-222222222222';
const fakeDb = ({ currentHash, rotation, rotationsMissing = false }) => {
    const state = { currentHash, rotation, deleted: false };
    return {
        state,
        session: {
            findUnique: async () => ({ id: sessionId, userId: user.id, refreshTokenHash: state.currentHash, user }),
            updateMany: async ({ where, data }) => (where.refreshTokenHash === state.currentHash ? ((state.currentHash = data.refreshTokenHash), { count: 1 }) : { count: 0 }),
            deleteMany: async () => ((state.deleted = true), { count: 1 }),
        },
        sessionRotation: {
            findUnique: async () => {
                if (rotationsMissing) throw Object.assign(new Error('missing table'), { code: 'P2021' });
                return state.rotation;
            },
            upsert: async ({ update }) => {
                if (rotationsMissing) throw Object.assign(new Error('missing table'), { code: 'P2021' });
                state.rotation = update;
                return update;
            },
        },
    };
};

test('a refresh whose answer was lost: the old token, seconds later, gets a new pair instead of a sign-out', async () => {
    const first = generateRefreshToken(user, sessionId);
    const db = fakeDb({ currentHash: hashToken(first), rotation: null });
    const second = await rotateSession(first, {}, { db, now });
    // The browser never stored `second`; it presents `first` again 5 s later
    const third = await rotateSession(first, {}, { db, now: new Date(now.getTime() + 5000) });
    assert.ok(third.refreshToken && third.refreshToken !== second.refreshToken);
    assert.equal(db.state.deleted, false);
    assert.equal(db.state.currentHash, hashToken(third.refreshToken));
});

test('the old token is spent after its one grace use, and dead after 30 seconds: reuse still ends the session', async () => {
    const first = generateRefreshToken(user, sessionId);
    const db = fakeDb({ currentHash: hashToken(first), rotation: null });
    await rotateSession(first, {}, { db, now });
    await rotateSession(first, {}, { db, now: new Date(now.getTime() + 5000) });
    await assert.rejects(rotateSession(first, {}, { db, now: new Date(now.getTime() + 6000) }), (err) => err.statusCode === 401);
    assert.equal(db.state.deleted, true);

    const late = fakeDb({ currentHash: hashToken(first), rotation: null });
    await rotateSession(first, {}, { db: late, now });
    await assert.rejects(rotateSession(first, {}, { db: late, now: new Date(now.getTime() + 31000) }), (err) => err.statusCode === 401);
    assert.equal(late.state.deleted, true);
});

test('before the migration (no table): rotation works as before, with no grace', async () => {
    const first = generateRefreshToken(user, sessionId);
    const db = fakeDb({ currentHash: hashToken(first), rotation: null, rotationsMissing: true });
    await rotateSession(first, {}, { db, now });
    await assert.rejects(rotateSession(first, {}, { db, now: new Date(now.getTime() + 5000) }), (err) => err.statusCode === 401);
});

// Two page loads a moment apart (a reload during startup): their refreshes overlap.
// Before 2026-12-18 one of them was refused, or the session was ended as if a token was stolen.
const racingDb = (initialHash) => {
    const db = fakeDb({ currentHash: initialHash, rotation: null });
    const realUpdate = db.session.updateMany;
    let hold = null;
    db.session.updateMany = async (args) => {
        // Pause the first swap between "recorded the old token" and "swapped it"
        if (hold) {
            const release = hold;
            hold = null;
            await release();
        }
        return realUpdate(args);
    };
    return { db, pauseFirstSwap: (whilePaused) => (hold = whilePaused) };
};

test('two refreshes with the same token at once: both get a pair, nobody is signed out', async () => {
    const first = generateRefreshToken(user, sessionId);
    const { db, pauseFirstSwap } = racingDb(hashToken(first));
    let twin;
    // While the first refresh is between its two writes, the second arrives with the same token and swaps first
    pauseFirstSwap(async () => {
        twin = await rotateSession(first, {}, { db, now: new Date(now.getTime() + 100) });
    });
    const mine = await rotateSession(first, {}, { db, now });
    assert.ok(twin.refreshToken && mine.refreshToken && twin.refreshToken !== mine.refreshToken);
    assert.equal(db.state.deleted, false);
    assert.equal(db.state.currentHash, hashToken(mine.refreshToken));
});

test('a refresh that sees the new token also sees the grace: the old token works once, even mid-swap', async () => {
    const first = generateRefreshToken(user, sessionId);
    const db = fakeDb({ currentHash: hashToken(first), rotation: null });
    await rotateSession(first, {}, { db, now });
    // The record of the replaced token was written before the swap, so it's there as soon as the new token is
    assert.equal(db.state.rotation.previousHash, hashToken(first));
    const again = await rotateSession(first, {}, { db, now: new Date(now.getTime() + 300) });
    assert.ok(again.refreshToken);
    assert.equal(db.state.deleted, false);
});

test('a real reuse is still caught: an older token after the grace was spent ends the session', async () => {
    const first = generateRefreshToken(user, sessionId);
    const { db, pauseFirstSwap } = racingDb(hashToken(first));
    pauseFirstSwap(async () => {
        await rotateSession(first, {}, { db, now });
    });
    await rotateSession(first, {}, { db, now });
    // Both uses of `first` are spent (one swap, one grace); a third is reuse
    await assert.rejects(rotateSession(first, {}, { db, now: new Date(now.getTime() + 1000) }), (err) => err.statusCode === 401);
    assert.equal(db.state.deleted, true);
});
