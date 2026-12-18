const crypto = require('crypto');
const prisma = require('../config/prisma');
const ApiError = require('../utils/ApiError');
const { generateAccessToken, generateRefreshToken, verifyRefreshToken, expiryOf, hashToken } = require('../utils/token');
const { graceAllows } = require('../domain/sessionGrace');
const { sendSignInAlert } = require('./lifecycle.service');

// A session = one signed-in device or browser. Signing in starts one, every
// refresh swaps its refresh token for a new one (rotation), signing out ends it.
// All token issuing goes through here.

const USER_AGENT_MAX = 255;

const issueTokens = (user, sessionId) => {
    const refreshToken = generateRefreshToken(user, sessionId);
    return {
        accessToken: generateAccessToken(user, sessionId),
        refreshToken,
        stored: { refreshTokenHash: hashToken(refreshToken), expiresAt: expiryOf(refreshToken) },
    };
};

/** Signs `user` in on one more device. `context.userAgent` labels the device. */
const startSession = async (user, context = {}) => {
    const id = crypto.randomUUID();
    const { stored, ...tokens } = issueTokens(user, id);
    // Devices already signed in, for the "new sign-in" email (a new kind of device only)
    const others = await prisma.session.findMany({ where: { userId: user.id, expiresAt: { gt: new Date() } }, select: { userAgent: true } }).catch(() => []);

    await prisma.$transaction([
        // Housekeeping while we're here: sessions nobody refreshed before they ran out
        prisma.session.deleteMany({ where: { userId: user.id, expiresAt: { lt: new Date() } } }),
        prisma.session.create({ data: { id, userId: user.id, userAgent: context.userAgent?.slice(0, USER_AGENT_MAX), ...stored } }),
    ]);
    // Not awaited: signing in never waits on an email
    void sendSignInAlert({ user, userAgent: context.userAgent, otherUserAgents: others.map((session) => session.userAgent).filter(Boolean) });
    return tokens;
};

/**
 * Phones signed in before sessions existed hold a token with no session id,
 * checked against users.refreshToken. The first refresh moves them into a real
 * session, so nobody is signed out by the upgrade. Remove with that column.
 */
const adoptLegacyToken = async (decoded, refreshToken, context) => {
    const user = await prisma.user.findUnique({ where: { id: decoded.userId } });
    if (!user?.refreshToken || user.refreshToken !== hashToken(refreshToken)) {
        throw new ApiError(401, 'Session expired — please log in again');
    }
    await prisma.user.update({ where: { id: user.id }, data: { refreshToken: null } });
    return { user, ...(await startSession(user, context)) };
};

/**
 * The swap: a new pair, if the stored token is still `expectedHash`.
 *
 * Which token is being replaced is written first, then the token itself: so any refresh
 * that sees the new token also sees the one it replaced, and the 30 s grace applies to it
 * (written the other way round, a refresh landing between the two writes looked like reuse
 * and ended the session). Two refreshes racing with the same token can't both swap: the
 * one that loses is its twin (two page loads a moment apart), not a thief, so it re-checks
 * the grace and gets a pair of its own, once.
 */
const swap = async (db, session, expectedHash, now, { retried = false } = {}) => {
    const { stored, ...tokens } = issueTokens(session.user, session.id);
    // The token about to be swapped stays usable once, for 30 s (domain/sessionGrace.js). No table yet: no grace.
    await db.sessionRotation
        .upsert({ where: { sessionId: session.id }, create: { sessionId: session.id, previousHash: expectedHash, rotatedAt: now }, update: { previousHash: expectedHash, rotatedAt: now } })
        .catch((err) => err.code === 'P2021' || console.error('Session grace not kept:', err.message));
    const { count } = await db.session.updateMany({ where: { id: session.id, refreshTokenHash: expectedHash }, data: { ...stored, lastUsedAt: now } });
    if (count === 1) return { user: session.user, ...tokens };

    if (!retried) {
        const current = await db.session.findUnique({ where: { id: session.id }, include: { user: true } });
        const rotation = await db.sessionRotation.findUnique({ where: { sessionId: session.id } }).catch(() => null);
        if (current && graceAllows({ rotation, presentedHash: expectedHash, now })) return swap(db, current, current.refreshTokenHash, now, { retried: true });
    }
    throw new ApiError(401, 'Session invalid — please log in again');
};

/**
 * Trades a refresh token for a new pair; the old one stops working. The token swapped
 * just before is accepted once within 30 s (its answer was lost); any other old token is
 * reuse — it may have been copied — and ends the session.
 */
const rotateSession = async (refreshToken, context = {}, { db = prisma, now = new Date() } = {}) => {
    let decoded;
    try {
        decoded = verifyRefreshToken(refreshToken);
    } catch {
        throw new ApiError(401, 'Invalid or expired refresh token');
    }
    if (!decoded.sid) return adoptLegacyToken(decoded, refreshToken, context);

    const session = await db.session.findUnique({ where: { id: decoded.sid }, include: { user: true } });
    if (!session || session.userId !== decoded.userId) {
        throw new ApiError(401, 'Session expired — please log in again');
    }

    const presentedHash = hashToken(refreshToken);
    if (session.refreshTokenHash === presentedHash) return swap(db, session, presentedHash, now);

    const rotation = await db.sessionRotation.findUnique({ where: { sessionId: session.id } }).catch(() => null);
    if (graceAllows({ rotation, presentedHash, now })) {
        // The browser never got the last pair: a new one replaces it, and this old token is spent
        return swap(db, session, session.refreshTokenHash, now);
    }
    await db.session.deleteMany({ where: { id: session.id } });
    throw new ApiError(401, 'Session invalid — please log in again');
};

/** Sign out of one place. Tokens from before sessions existed carry no id: clear the old single token instead. */
const endSession = async (userId, sessionId) => {
    if (sessionId) {
        await prisma.session.deleteMany({ where: { id: sessionId, userId } });
    } else {
        await prisma.user.update({ where: { id: userId }, data: { refreshToken: null } });
    }
};

/** Sign out everywhere — after a password change or reset. Returns the query so callers can put it in a transaction. */
const endAllSessionsQuery = (userId) => prisma.session.deleteMany({ where: { userId } });

module.exports = { startSession, rotateSession, endSession, endAllSessionsQuery };
