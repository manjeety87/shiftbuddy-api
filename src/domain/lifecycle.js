const { DateTime } = require('luxon');

// Lifecycle emails: which check-in is due for a person, when the Sunday preview goes, and
// how to name a device. Pure. Design: docs/superpowers/specs/2026-12-14-lifecycle-emails-design.md

const DAY_MS = 24 * 60 * 60 * 1000;
const CAP_MS = 3 * DAY_MS; // at most one check-in every 3 days

/**
 * The check-in due now, as { kind, key } (key: what makes it "already sent"), or null.
 * `user`: { isEmailVerified, createdAt, verifiedAt, shiftCount, firstShiftAt, lastActiveAt,
 * sent: { kind: key }, lastCheckInAt, tips (switch on), canAskQuestion (reply address set) }.
 * In order of the journey; the cap holds back everything else for 3 days after one went.
 */
const dueCheckIn = (user, now) => {
    if (user.lastCheckInAt && now - new Date(user.lastCheckInAt) < CAP_MS) return null;
    const since = (date) => (date ? now - new Date(date) : -Infinity);
    const sent = user.sent ?? {};

    // About their account, not a tip: goes even with tips switched off
    if (!user.isEmailVerified) return since(user.createdAt) >= DAY_MS && !sent.confirmEmail ? { kind: 'confirmEmail', key: 'once' } : null;
    if (!user.tips) return null;

    if (user.shiftCount === 0) {
        if (since(user.verifiedAt) >= 7 * DAY_MS && !sent.lastNudge) return { kind: 'lastNudge', key: 'once' };
        if (since(user.verifiedAt) >= 2 * DAY_MS && !sent.getStarted && !sent.lastNudge) return { kind: 'getStarted', key: 'once' };
        return null;
    }
    if (since(user.lastActiveAt) >= 30 * DAY_MS) {
        // Once per quiet spell: the key is the day they were last seen
        const key = new Date(user.lastActiveAt).toISOString().slice(0, 10);
        return sent.winBack === key ? null : { kind: 'winBack', key };
    }
    if (user.canAskQuestion && since(user.firstShiftAt) >= 14 * DAY_MS && !sent.question) return { kind: 'question', key: 'once' };
    return null;
};

const PREVIEW_HOUR = 18; // Sunday 6 PM: the week is about to start, the evening is free
const AFTER_SHIFT_MINUTES = 30;
const LATEST = { hour: 23, minute: 30 };

/** When this Sunday's preview goes where they are (null on other days, or if later than 11:30 PM). */
const previewSlot = ({ timeZone, now, shiftsToday }) => {
    const today = DateTime.fromJSDate(now, { zone: timeZone });
    if (today.weekday !== 7) return null;
    const six = today.set({ hour: PREVIEW_HOUR, minute: 0, second: 0, millisecond: 0 });
    const covering = shiftsToday.find((shift) => shift.startTime <= six.toJSDate() && shift.endTime > six.toJSDate());
    const at = covering ? DateTime.fromJSDate(covering.endTime, { zone: timeZone }).plus({ minutes: AFTER_SHIFT_MINUTES }) : six;
    if (at > today.set({ ...LATEST, second: 0, millisecond: 0 }) || !at.hasSame(today, 'day')) return null;
    return at.toJSDate();
};

const SYSTEMS = [
    [/iPhone/, 'iPhone'],
    [/iPad/, 'iPad'],
    [/Android/, 'Android'],
    [/Windows/, 'Windows'],
    [/Mac OS X|Macintosh/, 'Mac'],
    [/CrOS/, 'ChromeOS'],
    [/Linux/, 'Linux'],
];
const BROWSERS = [
    [/Edg\//, 'Edge'],
    [/OPR\/|Opera/, 'Opera'],
    [/Firefox\//, 'Firefox'],
    [/Chrome\//, 'Chrome'],
    [/Safari\//, 'Safari'],
];

/** "Chrome on Windows", "Safari on iPhone", "the ShiftBuddy app on Android". */
const deviceOf = (userAgent) => {
    if (!userAgent) return 'an unknown device';
    const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];
    if (/ShiftBuddy|okhttp|Expo|Dalvik|CFNetwork/i.test(userAgent)) return `the ShiftBuddy app${system ? ` on ${system}` : ''}`;
    const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1];
    if (!browser && !system) return 'an unknown device';
    return [browser ?? 'A browser', system].filter(Boolean).join(' on ');
};

/** A sign-in from a kind of device this account isn't signed in on. The very first sign-in isn't news. */
const isNewDevice = (userAgent, otherUserAgents) => otherUserAgents.length > 0 && !otherUserAgents.some((other) => deviceOf(other) === deviceOf(userAgent));

module.exports = { dueCheckIn, previewSlot, deviceOf, isNewDevice, CAP_MS };
