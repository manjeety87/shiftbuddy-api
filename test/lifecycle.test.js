const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DateTime } = require('luxon');
const { dueCheckIn, previewSlot, deviceOf, isNewDevice, CAP_MS } = require('../src/domain/lifecycle');

const now = new Date('2026-12-14T12:00:00Z');
const daysAgo = (n) => new Date(now.getTime() - n * 24 * 3600000);
const base = { isEmailVerified: true, createdAt: daysAgo(30), verifiedAt: daysAgo(30), shiftCount: 5, firstShiftAt: daysAgo(29), lastActiveAt: daysAgo(1), sent: {}, lastCheckInAt: null, tips: true, canAskQuestion: true };

test('confirm-your-email: a day after signing up, never verified, once', () => {
    const fresh = { ...base, isEmailVerified: false, verifiedAt: null, createdAt: daysAgo(1.5), shiftCount: 0, firstShiftAt: null };
    assert.equal(dueCheckIn(fresh, now)?.kind, 'confirmEmail');
    assert.equal(dueCheckIn({ ...fresh, createdAt: daysAgo(0.5) }, now), null);
    assert.equal(dueCheckIn({ ...fresh, sent: { confirmEmail: 'once' } }, now), null);
});

test('getting started: 2 days after verifying with no shift; the last nudge at 7 days; nothing once a shift exists', () => {
    const idle = { ...base, createdAt: daysAgo(3), verifiedAt: daysAgo(3), shiftCount: 0, firstShiftAt: null, lastActiveAt: daysAgo(3) };
    assert.equal(dueCheckIn(idle, now)?.kind, 'getStarted');
    assert.equal(dueCheckIn({ ...idle, verifiedAt: daysAgo(1) }, now), null);
    const week = { ...idle, createdAt: daysAgo(8), verifiedAt: daysAgo(8), sent: { getStarted: 'once' }, lastCheckInAt: daysAgo(6) };
    assert.equal(dueCheckIn(week, now)?.kind, 'lastNudge');
    assert.equal(dueCheckIn({ ...week, sent: { getStarted: 'once', lastNudge: 'once' } }, now), null);
    assert.equal(dueCheckIn({ ...idle, shiftCount: 1, firstShiftAt: daysAgo(1) }, now), null);
});

test('a question, 14 days after the first shift, once — only when a reply address is set', () => {
    const user = { ...base, firstShiftAt: daysAgo(15), lastActiveAt: daysAgo(1) };
    assert.equal(dueCheckIn(user, now)?.kind, 'question');
    assert.equal(dueCheckIn({ ...user, canAskQuestion: false }, now), null);
    assert.equal(dueCheckIn({ ...user, sent: { question: 'once' } }, now), null);
    assert.equal(dueCheckIn({ ...user, firstShiftAt: daysAgo(10) }, now), null);
});

test('win-back: 30 quiet days after using it, once per quiet spell', () => {
    const quiet = { ...base, lastActiveAt: daysAgo(31), sent: { question: 'once' } };
    const due = dueCheckIn(quiet, now);
    assert.equal(due?.kind, 'winBack');
    assert.equal(dueCheckIn({ ...quiet, sent: { question: 'once', winBack: due.key } }, now), null);
    assert.equal(dueCheckIn({ ...quiet, lastActiveAt: daysAgo(20) }, now), null);
});

test('at most one check-in every 3 days; tips switched off stops all but the confirm reminder', () => {
    const idle = { ...base, createdAt: daysAgo(3), verifiedAt: daysAgo(3), shiftCount: 0, firstShiftAt: null };
    assert.equal(CAP_MS, 3 * 24 * 3600000);
    assert.equal(dueCheckIn({ ...idle, lastCheckInAt: daysAgo(2) }, now), null);
    assert.equal(dueCheckIn({ ...idle, tips: false }, now), null);
    assert.equal(dueCheckIn({ ...idle, isEmailVerified: false, verifiedAt: null, tips: false }, now)?.kind, 'confirmEmail');
});

test('the week-ahead preview: Sunday 6 PM, or 30 min after a shift on at 6 PM; not other days', () => {
    const zone = 'America/Toronto';
    const sunday = DateTime.fromISO('2026-12-13T10:00', { zone }).toJSDate();
    assert.equal(previewSlot({ timeZone: zone, now: sunday, shiftsToday: [] }).toISOString(), DateTime.fromISO('2026-12-13T18:00', { zone }).toUTC().toISO());
    const shift = { startTime: DateTime.fromISO('2026-12-13T12:00', { zone }).toJSDate(), endTime: DateTime.fromISO('2026-12-13T21:00', { zone }).toJSDate() };
    assert.equal(previewSlot({ timeZone: zone, now: sunday, shiftsToday: [shift] }).toISOString(), DateTime.fromISO('2026-12-13T21:30', { zone }).toUTC().toISO());
    assert.equal(previewSlot({ timeZone: zone, now: DateTime.fromISO('2026-12-14T10:00', { zone }).toJSDate(), shiftsToday: [] }), null);
});

test('a device in words, and whether it is new for this account', () => {
    assert.equal(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'), 'Chrome on Windows');
    assert.equal(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'), 'Safari on iPhone');
    assert.equal(deviceOf('ShiftBuddy/1.4 (Android 15)'), 'the ShiftBuddy app on Android');
    assert.equal(deviceOf(undefined), 'an unknown device');
    const chromeWin = 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36';
    assert.equal(isNewDevice(chromeWin, []), false, 'the first sign-in ever is not an alert');
    assert.equal(isNewDevice(chromeWin, ['Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36']), false, 'same browser and system');
    assert.equal(isNewDevice(chromeWin, ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Version/18.1 Mobile Safari/604.1']), true);
});
