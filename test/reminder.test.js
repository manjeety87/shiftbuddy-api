const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DateTime } = require('luxon');
const { reminderSlot, nextWeekRange, isNorthAmerica } = require('../src/domain/reminder');
const { reminderEmail } = require('../src/emails/reminderEmail');

const ZONE = 'America/Toronto';
const local = (iso, zone = ZONE) => DateTime.fromISO(iso, { zone }).toJSDate();

test('20:00 local on Tuesday', () => {
    const slot = reminderSlot({ timeZone: ZONE, now: local('2026-12-08T10:00'), shiftsToday: [] });
    assert.equal(slot.day, 'tue');
    assert.equal(slot.at.toISOString(), local('2026-12-08T20:00').toISOString());
    assert.equal(reminderSlot({ timeZone: ZONE, now: local('2026-12-09T21:00'), shiftsToday: [] }).day, 'wed');
});

test('after a shift covering 20:00: 30 min after it ends', () => {
    const shift = { startTime: local('2026-12-08T13:30'), endTime: local('2026-12-08T22:00') };
    assert.equal(reminderSlot({ timeZone: ZONE, now: local('2026-12-08T10:00'), shiftsToday: [shift] }).at.toISOString(), local('2026-12-08T22:30').toISOString());
    // A shift that ends before 8 PM doesn't move it
    const early = { startTime: local('2026-12-08T09:00'), endTime: local('2026-12-08T17:30') };
    assert.equal(reminderSlot({ timeZone: ZONE, now: local('2026-12-08T10:00'), shiftsToday: [early] }).at.toISOString(), local('2026-12-08T20:00').toISOString());
});

test('a shift ending late skips the day', () => {
    const late = { startTime: local('2026-12-08T14:00'), endTime: local('2026-12-08T23:15') };
    assert.equal(reminderSlot({ timeZone: ZONE, now: local('2026-12-08T10:00'), shiftsToday: [late] }), null);
});

test('not on Monday or Thursday', () => {
    assert.equal(reminderSlot({ timeZone: ZONE, now: local('2026-12-07T20:30'), shiftsToday: [] }), null);
    assert.equal(reminderSlot({ timeZone: ZONE, now: local('2026-12-10T20:30'), shiftsToday: [] }), null);
});

test('reminder time across DST', () => {
    // First Tuesday after clocks went back (1 Nov 2026): 8 PM EST is 01:00 UTC
    assert.equal(reminderSlot({ timeZone: ZONE, now: local('2026-11-03T09:00'), shiftsToday: [] }).at.toISOString(), '2026-11-04T01:00:00.000Z');
});

test('nextWeekRange gives Mon–Sun of the following week', () => {
    const range = nextWeekRange(ZONE, local('2026-12-08T20:00'));
    assert.equal(range.weekStart, '2026-12-14');
    assert.equal(range.from.toISOString(), local('2026-12-14T00:00').toISOString());
    assert.equal(range.to.toISOString(), local('2026-12-21T00:00').toISOString());
    assert.deepEqual(range.days.map((day) => `${day.weekday} ${day.day}`), ['Mon 14', 'Tue 15', 'Wed 16', 'Thu 17', 'Fri 18', 'Sat 19', 'Sun 20']);
});

test('North America only: Newfoundland to Alaska, not Europe, Hawaii or South America', () => {
    for (const zone of ['America/St_Johns', 'America/Toronto', 'America/Vancouver', 'America/Regina', 'America/Indiana/Indianapolis', 'America/Anchorage']) assert.equal(isNorthAmerica(zone), true, zone);
    for (const zone of ['Europe/London', 'Pacific/Honolulu', 'America/Sao_Paulo', 'America/Bogota', 'Asia/Kolkata']) assert.equal(isNorthAmerica(zone), false, zone);
});

test('reminder email: seven empty days, the button to add shifts, the stop link', async () => {
    const range = nextWeekRange(ZONE, local('2026-12-08T20:00'));
    const email = await reminderEmail({ range, webUrl: 'https://app.example.com', stopUrl: 'https://app.example.com/api/emails/stop?token=t' });
    assert.equal(email.subject, 'Next week is still empty');
    assert.match(email.text, /No shifts for 14–20 December yet/);
    assert.match(email.html, /href="https:\/\/app\.example\.com\/shifts"/);
    assert.match(email.text, /Stop these emails: https:\/\/app\.example\.com\/api\/emails\/stop\?token=t/);
    for (const day of [14, 15, 16, 17, 18, 19, 20]) assert.match(email.html, new RegExp(`>${day}<`));
});

const { reminderWindow } = require('../src/services/notify.service');

test('reminder evenings: Tuesday 23:00 UTC to Thursday 09:00 UTC', () => {
    assert.equal(reminderWindow(new Date('2026-12-08T22:59:00Z')), false); // Tue, before 6 PM Newfoundland
    assert.equal(reminderWindow(new Date('2026-12-08T23:00:00Z')), true);
    assert.equal(reminderWindow(new Date('2026-12-09T07:30:00Z')), true); // Tue 11:30 PM Pacific
    assert.equal(reminderWindow(new Date('2026-12-10T07:59:00Z')), true); // Wed late, Pacific
    assert.equal(reminderWindow(new Date('2026-12-10T08:30:00Z')), true); // Wed 11:30 PM Alaska
    assert.equal(reminderWindow(new Date('2026-12-10T09:00:00Z')), false);
    assert.equal(reminderWindow(new Date('2026-12-07T23:30:00Z')), false); // Monday evening
});

test('reminder tiles fit a phone: no month line, no fixed tile width', async () => {
    const range = nextWeekRange(ZONE, local('2026-12-08T20:00'));
    const email = await reminderEmail({ range, webUrl: 'https://app.example.com', stopUrl: 'https://app.example.com/api/emails/stop?token=t' });
    const tiles = email.html.match(/<td class="sb-tile"[^>]*>.*?<\/td>/g);
    assert.equal(tiles.length, 7);
    for (const tile of tiles) {
        assert.doesNotMatch(tile, /December|Dec/);
        assert.doesNotMatch(tile, /width:52px/);
    }
});
