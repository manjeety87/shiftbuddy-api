// Refresh-token rotation with a short grace (as Okta's 30-second default; the IETF security
// draft caps such windows at 60 s): a refresh whose answer never reached the browser — the
// page was left mid-refresh — leaves it holding the token just swapped. Presented again
// within 30 s, for the same session, that one token gets a new pair, once. Anything else is
// reuse, and ends the session.

const GRACE_MS = 30 * 1000;

/** Whether `presentedHash` is this session's just-swapped token, still inside its grace. */
const graceAllows = ({ rotation, presentedHash, now = new Date() }) =>
    !!rotation && rotation.previousHash === presentedHash && now - new Date(rotation.rotatedAt) <= GRACE_MS;

module.exports = { graceAllows, GRACE_MS };
