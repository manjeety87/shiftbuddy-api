const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readDimensions, isDimensionsEmail } = require('../src/domain/emailSchedules/dimensions');
const { htmlToText, originalSender, plainSubject, addressOf } = require('../src/domain/emailSchedules/text');
const { normalizeScannedShifts } = require('../src/domain/scannedShifts');

// Made from a real Dollarama email (2026-12-20); the person's name and address are replaced
const html = fs.readFileSync(path.join(__dirname, 'fixtures/emails/dollarama-week.html'), 'utf8');

test('a Dollarama week: its three shifts, once each, though the email repeats in French', () => {
    const read = readDimensions({ html });
    assert.equal(read.reader, 'dimensions');
    assert.equal(read.periodStart, '2026-12-21');
    assert.equal(read.periodEnd, '2026-12-27');
    assert.deepEqual(
        read.shifts.map((shift) => [shift.startTime, shift.endTime, shift.notes, shift.needsReview]),
        [
            ['2026-12-23T13:00', '2026-12-23T21:30', 'Dollarama · store 0523 · 8h paid', false],
            ['2026-12-24T13:00', '2026-12-24T18:30', 'Dollarama · store 0523 · 5h paid', false],
            ['2026-12-27T12:00', '2026-12-27T20:30', 'Dollarama · store 0523 · 8h paid', false],
        ]
    );
});

test('the times are Toronto wall-clock: 1 PM in December is 18:00 UTC', () => {
    const [first] = normalizeScannedShifts(readDimensions({ html }).shifts, 'America/Toronto');
    assert.equal(first.startTime, '2026-12-23T18:00:00.000Z');
    assert.equal(first.endTime, '2026-12-24T02:30:00.000Z');
});

const week = (cells, { lang = 'en' } = {}) => {
    const labels = lang === 'en' ? ['MON 21', 'TUE 22', 'WED 23', 'THU 24', 'FRI 25', 'SAT 26', 'SUN 27'] : ['LUN 21', 'MAR 22', 'MER 23', 'JEU 24', 'VEN 25', 'SAM 26', 'DIM 27'];
    const range = lang === 'en' ? 'Monday 2026-12-21 to Sunday 2026-12-27.' : 'Lundi 2026-12-21 au Dimanche 2026-12-27.';
    return `${range}\n${labels.map((label, i) => `${label}\n${cells[i] ?? ''}`).join('\n')}\n`;
};

test('past midnight ends the next day; a shift at another store is flagged', () => {
    const text = week(['0523\n18:00-02:00 (7.5)', '', '0612\n09:00-13:00 (4)', '0523\n09:00-17:00 (7,5)']);
    const { shifts } = readDimensions({ text });
    assert.equal(shifts[0].endTime, '2026-12-22T02:00');
    assert.equal(shifts[0].notes, 'Dollarama · store 0523 · 7.5h paid');
    assert.equal(shifts[1].needsReview, true);
    assert.match(shifts[1].notes, /store 0612 \(another store\)/);
    assert.equal(shifts[2].notes, 'Dollarama · store 0523 · 7.5h paid');
});

test('two shifts on one day both come in; a time with no length is not a shift', () => {
    const text = week(['', '0523\n08:00-12:00 (4)\n0523\n16:00-20:00 (4)', '00:00-00:00']);
    const { shifts } = readDimensions({ text });
    assert.deepEqual(shifts.map((shift) => shift.startTime), ['2026-12-22T08:00', '2026-12-22T16:00']);
});

test('a French-first email is read once, from its French half', () => {
    const text = `${week(['', '', '0523\n13:00-21:30 (8)'], { lang: 'fr' })}\n${week(['', '', '0523\n13:00-21:30 (8)'])}`;
    assert.equal(readDimensions({ text }).shifts.length, 1);
});

test('not a schedule: null, and a range with no day rows gives no shifts', () => {
    assert.equal(readDimensions({ text: 'Your order has shipped' }), null);
    assert.deepEqual(readDimensions({ text: 'Monday 2026-12-21 to Sunday 2026-12-27. See the attached PDF.' }).shifts, []);
});

test('the sender of a forwarded email is the employer, not the person who forwarded it', () => {
    const forwarded = 'FYI\n\n---------- Forwarded message ---------\nFrom: <Dimensions@dollarama.com>\nDate: Thu, Dec 17, 2026\nSubject: Dollarama : Your schedule - Votre horaire\n';
    assert.equal(originalSender({ from: 'Alex <alex@example.com>', text: forwarded }), 'dimensions@dollarama.com');
    assert.equal(originalSender({ from: 'Dollarama <Dimensions@dollarama.com>', text: 'Hello' }), 'dimensions@dollarama.com');
    assert.equal(plainSubject('Fwd: TR: Dollarama : Your schedule - Votre horaire'), 'Dollarama : Your schedule - Votre horaire');
    assert.equal(addressOf('nobody'), '');
    assert.equal(isDimensionsEmail({ from: 'dimensions@dollarama.com' }), true);
    assert.equal(isDimensionsEmail({ from: 'alex@example.com', subject: 'Fwd: Dollarama : Your schedule - Votre horaire' }), true);
    assert.equal(isDimensionsEmail({ from: 'deals@store.com', subject: 'Your schedule a demo' }), false);
});

test('HTML becomes text with a line per cell, entities decoded', () => {
    assert.equal(htmlToText('<table><tr><td>WED&nbsp;23</td><td>0523<br>13:00-21:30 &amp; more</td></tr></table><style>p{}</style>'), 'WED 23\n0523\n13:00-21:30 & more');
});
