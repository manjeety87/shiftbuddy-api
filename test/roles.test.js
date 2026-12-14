const { test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const roles = require('../src/services/roles.service');

const env = { OWNER_EMAILS: ['Owner@Example.com'], ADMIN_EMAILS: [] };
const now = new Date('2026-12-14T12:00:00Z');
const fakeDb = ({ users = [], roleRows = [], rolesTableMissing = false } = {}) => {
    const writes = [];
    const missing = () => {
        if (rolesTableMissing) throw Object.assign(new Error('The table `public.user_roles` does not exist'), { code: 'P2021' });
    };
    return {
        writes,
        user: {
            findUnique: async ({ where }) => users.find((user) => (where.id ? user.id === where.id : user.email === where.email)) ?? null,
            findMany: async ({ where }) => users.filter((user) => where.email.in.includes(user.email)),
        },
        userRole: {
            findMany: async ({ where }) => (missing(), roleRows.filter((row) => !where?.userId || row.userId === where.userId)),
            findUnique: async ({ where }) => roleRows.find((row) => row.userId === where.userId_role.userId && row.role === where.userId_role.role) ?? null,
            create: async (args) => (writes.push(['grant', args.data]), { id: 'r1', ...args.data }),
            delete: async (args) => (writes.push(['revoke', args.where]), {}),
        },
        adminAudit: {
            create: async (args) => (writes.push(['audit', args.data]), {}),
            findMany: async () => [],
            deleteMany: async (args) => (writes.push(['prune', args.where]), { count: 0 }),
        },
    };
};
const owner = { id: 'o1', email: 'owner@example.com', name: 'Owner', isEmailVerified: true, password: bcrypt.hashSync('Right123', 4) };
const friend = { id: 'f1', email: 'friend@example.com', name: 'Friend', isEmailVerified: true };

test('the owner comes from OWNER_EMAILS, only with a verified email; admins from the table', async () => {
    assert.deepEqual(await roles.rolesOf(owner, { db: fakeDb(), env }), ['owner']);
    assert.deepEqual(await roles.rolesOf({ ...owner, isEmailVerified: false }, { db: fakeDb(), env }), []);
    assert.deepEqual(await roles.rolesOf(friend, { db: fakeDb({ roleRows: [{ userId: 'f1', role: 'admin' }] }), env }), ['admin']);
    assert.deepEqual(await roles.rolesOf(friend, { db: fakeDb(), env }), []);
});

test('ADMIN_EMAILS still works as the old name for OWNER_EMAILS', async () => {
    assert.deepEqual(await roles.rolesOf(owner, { db: fakeDb(), env: { OWNER_EMAILS: [], ADMIN_EMAILS: ['owner@example.com'] } }), ['owner']);
});

test('before the migration (no table) the owner still works and nobody else is an admin', async () => {
    const db = fakeDb({ rolesTableMissing: true });
    assert.deepEqual(await roles.rolesOf(owner, { db, env }), ['owner']);
    assert.deepEqual(await roles.rolesOf(friend, { db, env }), []);
});

test('granting needs the owner’s password; a wrong one grants nothing', async () => {
    const db = fakeDb({ users: [owner, friend] });
    await assert.rejects(roles.grantAdmin(owner, { email: 'friend@example.com', password: 'wrong' }, { db, env, now }), (err) => err.statusCode === 403);
    assert.ok(!db.writes.some(([kind]) => kind === 'grant'));
});

test('an owner without a password must have signed in within 10 minutes', async () => {
    const google = { ...owner, password: null };
    const db = fakeDb({ users: [google, friend] });
    await assert.rejects(roles.grantAdmin(google, { email: 'friend@example.com' }, { db, env, now, signedInAt: new Date(now - 30 * 60000) }), (err) => err.statusCode === 403);
    await roles.grantAdmin(google, { email: 'friend@example.com' }, { db, env, now, signedInAt: new Date(now - 60000) });
    assert.ok(db.writes.some(([kind]) => kind === 'grant'));
});

test('only an existing, verified account can be made an admin; owners and admins can’t be again', async () => {
    const pending = { id: 'p1', email: 'pending@example.com', isEmailVerified: false };
    const db = fakeDb({ users: [owner, friend, pending], roleRows: [{ userId: 'f1', role: 'admin' }] });
    const grant = (email) => roles.grantAdmin(owner, { email, password: 'Right123' }, { db, env, now });
    await assert.rejects(grant('nobody@example.com'), (err) => err.statusCode === 404);
    await assert.rejects(grant('pending@example.com'), (err) => err.statusCode === 404);
    await assert.rejects(grant('Owner@Example.com'), (err) => err.statusCode === 409);
    await assert.rejects(grant('friend@example.com'), (err) => err.statusCode === 409);
});

test('a grant is saved with who gave it, and written to the history', async () => {
    const db = fakeDb({ users: [owner, friend] });
    await roles.grantAdmin(owner, { email: ' Friend@Example.com ', password: 'Right123' }, { db, env, now, ip: '1.2.3.4' });
    const [, grant] = db.writes.find(([kind]) => kind === 'grant');
    assert.deepEqual({ userId: grant.userId, role: grant.role, grantedById: grant.grantedById }, { userId: 'f1', role: 'admin', grantedById: 'o1' });
    const [, entry] = db.writes.find(([kind]) => kind === 'audit');
    assert.equal(entry.action, 'grant');
    assert.equal(entry.targetEmail, 'friend@example.com');
    assert.equal(entry.ip, '1.2.3.4');
});

test('removing: an admin can be removed; someone who isn’t one (an owner included) can’t', async () => {
    const db = fakeDb({ users: [owner, friend], roleRows: [{ userId: 'f1', role: 'admin' }] });
    await roles.revokeAdmin(owner, 'f1', { db, env });
    assert.ok(db.writes.some(([kind]) => kind === 'revoke'));
    await assert.rejects(roles.revokeAdmin(owner, 'o1', { db, env }), (err) => err.statusCode === 404);
});

test('a refused attempt is written once a minute per person and page, not on every retry', async () => {
    const db = fakeDb();
    await roles.recordDenied({ id: 'x1', email: 'x@example.com' }, '/api/admin/people', { db, now, ip: '9.9.9.9' });
    await roles.recordDenied({ id: 'x1', email: 'x@example.com' }, '/api/admin/people', { db, now: new Date(now.getTime() + 5000) });
    assert.equal(db.writes.filter(([kind]) => kind === 'audit').length, 1);
});

test('before the migration, the People page says what to do instead of failing', async () => {
    const db = fakeDb({ users: [owner], rolesTableMissing: true });
    await assert.rejects(roles.listPeople({ db, env }), (err) => err.statusCode === 503 && /migration/i.test(err.message));
});
