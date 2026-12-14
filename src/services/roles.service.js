const bcrypt = require('bcryptjs');
const prisma = require('../config/prisma');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');
const { stepUpOk } = require('../domain/permissions');

// Who may do what. Owners: the verified accounts whose email is in OWNER_EMAILS (Render) —
// never stored, so no bug or click can remove them. Admins: rows in user_roles, added and
// removed by an owner. Every grant, removal and refused attempt goes into admin_audit.

const AUDIT_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;
const DENIED_GAP_MS = 60 * 1000;

const normal = (email) => String(email ?? '').trim().toLowerCase();

/** OWNER_EMAILS, or the old ADMIN_EMAILS while it's the only one set. */
const ownerEmails = (config = env) => (config.OWNER_EMAILS?.length ? config.OWNER_EMAILS : (config.ADMIN_EMAILS ?? [])).map(normal);

const isOwner = (user, config = env) => !!user?.isEmailVerified && ownerEmails(config).includes(normal(user.email));

/** A user's roles, read from the settings and the database on every call. No table yet (before the migration): no admins. */
const rolesOf = async (user, { db = prisma, env: config = env } = {}) => {
    const roles = isOwner(user, config) ? ['owner'] : [];
    try {
        const rows = await db.userRole.findMany({ where: { userId: user.id }, select: { role: true } });
        for (const { role } of rows) if (!roles.includes(role)) roles.push(role);
    } catch (err) {
        if (err.code !== 'P2021') throw err;
    }
    return roles;
};

/** A user's roles by id (null user: none), for the permission checks. */
const accessOf = async (userId, { db = prisma } = {}) => {
    const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, email: true, isEmailVerified: true } });
    return { user, roles: user ? await module.exports.rolesOf(user, { db }) : [] };
};

/** One line of history. Never throws: a missing history must not block the action. */
const audit = async (entry, { db = prisma } = {}) => {
    try {
        await db.adminAudit.create({ data: entry });
    } catch (err) {
        console.error('Admin history not written:', err.message);
    }
};

const lastDenied = new Map();
/** A refused attempt at an admin page: once a minute per person and path (a retrying page mustn't flood the history). */
const recordDenied = async (user, path, { db = prisma, now = new Date(), ip } = {}) => {
    const key = `${user?.id}|${path}`;
    if (now - (lastDenied.get(key) ?? 0) < DENIED_GAP_MS) return;
    lastDenied.set(key, now.getTime());
    await audit({ at: now, actorId: user?.id ?? null, actorEmail: user?.email ?? null, action: 'denied', detail: String(path).slice(0, 200), ip: ip ?? null }, { db });
};

const notSetUp = (err) => {
    if (err.code === 'P2021') throw new ApiError(503, 'Admins aren’t set up on this server yet — run the latest database migration (prisma migrate deploy).');
    throw err;
};

/** The People page: owners (from the settings), admins, and the latest history. */
const listPeople = (options) => listPeopleFrom(options).catch(notSetUp);
const listPeopleFrom = async ({ db = prisma, env: config = env } = {}) => {
    const emails = ownerEmails(config);
    const ownerAccounts = await db.user.findMany({ where: { email: { in: emails } }, select: { id: true, name: true, email: true, isEmailVerified: true } });
    const owners = emails.map((email) => {
        const account = ownerAccounts.find((user) => user.email === email);
        return { email, name: account?.name ?? null, userId: account?.id ?? null, active: !!account?.isEmailVerified };
    });
    const rows = await db.userRole.findMany({ where: { role: 'admin' }, orderBy: { createdAt: 'asc' }, select: { userId: true, createdAt: true, grantedById: true, user: { select: { name: true, email: true } } } });
    const granters = await db.user.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.grantedById).filter(Boolean))] } }, select: { id: true, name: true } }).catch(() => []);
    const admins = rows.map((row) => ({ userId: row.userId, name: row.user.name, email: row.user.email, since: row.createdAt, addedBy: granters.find((user) => user.id === row.grantedById)?.name ?? null }));
    const history = await db.adminAudit.findMany({ orderBy: { at: 'desc' }, take: 100 });
    return { owners, admins, history };
};

/**
 * An owner makes an existing, verified account an admin — after proving it's them: their
 * password, or (no password: Google/Apple sign-in) a sign-in in the last 10 minutes.
 */
const grantAdmin = async (actor, { email, password }, { db = prisma, env: config = env, now = new Date(), signedInAt, ip } = {}) => {
    const self = await db.user.findUnique({ where: { id: actor.id }, select: { id: true, email: true, password: true } });
    const hasPassword = !!self?.password;
    const passwordOk = hasPassword && !!password && (await bcrypt.compare(password, self.password));
    if (!stepUpOk({ hasPassword, passwordOk, signedInAt, now })) {
        throw new ApiError(403, hasPassword ? 'That password isn’t right' : 'For safety, sign out and sign in again, then add the admin within 10 minutes', { code: hasPassword ? 'WRONG_PASSWORD' : 'SIGN_IN_AGAIN' });
    }

    const target = await db.user.findUnique({ where: { email: normal(email) }, select: { id: true, email: true, isEmailVerified: true, deletionRequestedAt: true } });
    if (!target || !target.isEmailVerified || target.deletionRequestedAt) throw new ApiError(404, 'No verified ShiftBuddy account uses this email. They need to sign up and confirm their email first.', { code: 'NO_VERIFIED_ACCOUNT' });
    if (ownerEmails(config).includes(normal(target.email))) throw new ApiError(409, 'That’s an owner already', { code: 'ALREADY_OWNER' });
    if (await db.userRole.findUnique({ where: { userId_role: { userId: target.id, role: 'admin' } } }).catch(notSetUp)) throw new ApiError(409, 'They’re an admin already', { code: 'ALREADY_ADMIN' });

    await db.userRole.create({ data: { userId: target.id, role: 'admin', grantedById: actor.id } }).catch(notSetUp);
    await audit({ at: now, actorId: actor.id, actorEmail: actor.email, action: 'grant', targetUserId: target.id, targetEmail: target.email, role: 'admin', ip: ip ?? null }, { db });
};

/** An owner removes an admin. Owners aren't stored, so they can't be removed here. */
const revokeAdmin = async (actor, userId, { db = prisma, now = new Date(), ip } = {}) => {
    const row = await db.userRole.findUnique({ where: { userId_role: { userId, role: 'admin' } } }).catch(notSetUp);
    if (!row) throw new ApiError(404, 'That person isn’t an admin');
    const target = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
    await db.userRole.delete({ where: { userId_role: { userId, role: 'admin' } } });
    await audit({ at: now, actorId: actor.id, actorEmail: actor.email, action: 'revoke', targetUserId: userId, targetEmail: target?.email ?? null, role: 'admin', ip: ip ?? null }, { db });
};

/** History older than 180 days goes (the 6-hourly job). */
const pruneAudit = ({ db = prisma, now = new Date() } = {}) => db.adminAudit.deleteMany({ where: { at: { lt: new Date(now.getTime() - AUDIT_DAYS * DAY_MS) } } });

module.exports = { accessOf, ownerEmails, isOwner, rolesOf, audit, recordDenied, listPeople, grantAdmin, revokeAdmin, pruneAudit };
