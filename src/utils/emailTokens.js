const { createHash, createHmac, timingSafeEqual } = require('crypto');

// The "Stop these emails" link works without signing in, so it carries a signed token
// that can only switch off one kind of email for one person, and nothing else.

const FEATURES = ['shareChangeEmails', 'weekReminder', 'tipsEmails', 'weeklyPreview', 'signInAlerts'];

// A key used only for these links, derived from the server's secret
const keyFrom = (secret) => createHash('sha256').update(`${secret}:email-stop`).digest();

const signature = (payload, secret) => createHmac('sha256', keyFrom(secret)).update(payload).digest('base64url');

const stopToken = (userId, feature, secret) => {
    const payload = Buffer.from(`${userId}.${feature}`).toString('base64url');
    return `${payload}.${signature(payload, secret)}`;
};

/** { userId, feature } for a genuine token, else null. */
const readStopToken = (token, secret) => {
    const [payload, given] = String(token ?? '').split('.');
    if (!payload || !given) return null;
    const expected = Buffer.from(signature(payload, secret));
    const actual = Buffer.from(given);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    const [userId, feature] = Buffer.from(payload, 'base64url').toString().split('.');
    return userId && FEATURES.includes(feature) ? { userId, feature } : null;
};

/** The cron caller's secret, compared in constant time; no secret configured = never. */
const tickAllowed = (header, secret) => {
    if (!secret || typeof header !== 'string') return false;
    const expected = createHash('sha256').update(secret).digest();
    const actual = createHash('sha256').update(header).digest();
    return timingSafeEqual(expected, actual);
};

module.exports = { stopToken, readStopToken, tickAllowed, FEATURES };
