const { test } = require('node:test');
const assert = require('node:assert/strict');
const { snapshotOf, diffSnapshots, diffHash, isDue, nextAttemptAfter } = require('../src/domain/scheduleDiff');

const now = new Date('2026-12-09T15:00:00Z');
const at = (iso) => new Date(iso);
const shift = (id, start, end, jobId = 'boathouse', missedReason = null) => ({ id, startTime: at(start), endTime: at(end), jobId, missedReason });
const thu = shift('a', '2026-12-11T23:00:00Z', '2026-12-12T02:00:00Z'); // Thu 6–9 PM Toronto

test('a revert sends nothing', () => {
    const before = snapshotOf([thu], now);
    const moved = snapshotOf([{ ...thu, startTime: at('2026-12-11T22:30:00Z') }], now);
    assert.equal(diffSnapshots(before, moved, now).length, 1);
    assert.deepEqual(diffSnapshots(before, snapshotOf([thu], now), now), []);
});

test('Undo re-creates a shift with a new id: no change', () => {
    assert.deepEqual(diffSnapshots(snapshotOf([thu], now), snapshotOf([{ ...thu, id: 'b' }], now), now), []);
});

test('a moved shift is one change', () => {
    const saturday = { ...thu, startTime: at('2026-12-13T16:45:00Z'), endTime: at('2026-12-14T01:15:00Z') };
    const changes = diffSnapshots(snapshotOf([thu], now), snapshotOf([saturday], now), now);
    assert.equal(changes.length, 1);
    assert.equal(changes[0].kind, 'changed');
    assert.equal(changes[0].was.s, '2026-12-11T23:00:00.000Z');
    assert.equal(changes[0].shift.s, '2026-12-13T16:45:00.000Z');
});

test('added and removed, in date order', () => {
    const sat = shift('s', '2026-12-13T16:45:00Z', '2026-12-14T01:15:00Z');
    const changes = diffSnapshots(snapshotOf([sat], now), snapshotOf([thu], now), now);
    assert.deepEqual(changes.map((change) => change.kind), ['added', 'removed']);
});

test('a shift passing into the past is not reported', () => {
    const yesterday = new Date('2026-12-08T15:00:00Z');
    const soon = shift('p', '2026-12-09T14:00:00Z', '2026-12-09T18:00:00Z'); // started an hour before `now`
    assert.deepEqual(diffSnapshots(snapshotOf([soon, thu], yesterday), snapshotOf([soon, thu], now), now), []);
});

test('a shift far ahead isn\'t "added" as time passes', () => {
    const farAhead = shift('f', '2027-01-25T14:00:00Z', '2027-01-25T22:00:00Z');
    assert.deepEqual(diffSnapshots(snapshotOf([farAhead], new Date('2026-12-01T00:00:00Z')), snapshotOf([farAhead], now), now), []);
});

test('marked missed is reported as missed, and back as added', () => {
    const missed = { ...thu, missedReason: 'SICK' };
    assert.deepEqual(diffSnapshots(snapshotOf([thu], now), snapshotOf([missed], now), now).map((change) => change.kind), ['missed']);
    assert.deepEqual(diffSnapshots(snapshotOf([missed], now), snapshotOf([thu], now), now).map((change) => change.kind), ['added']);
    // A missed shift the viewer never saw isn't news when it goes
    assert.deepEqual(diffSnapshots(snapshotOf([missed], now), snapshotOf([], now), now), []);
});

test('isDue: 10 min after the last change, or 60 min after the first', () => {
    const minutesAgo = (minutes) => new Date(now.getTime() - minutes * 60000);
    assert.equal(isDue({ changedAt: minutesAgo(9), firstChangedAt: minutesAgo(9) }, now), false);
    assert.equal(isDue({ changedAt: minutesAgo(10), firstChangedAt: minutesAgo(17) }, now), true);
    assert.equal(isDue({ changedAt: minutesAgo(2), firstChangedAt: minutesAgo(60) }, now), true);
    assert.equal(isDue({ changedAt: null, firstChangedAt: null }, now), false);
});

test('nextAttemptAfter: 1, 5, 30 minutes, then every run', () => {
    const after = (attempts) => (nextAttemptAfter(attempts, now) - now) / 60000;
    assert.deepEqual([after(1), after(2), after(3), after(4), after(9)], [1, 5, 30, 0, 0]);
});

test('diffHash is stable for the same changes in any input order', () => {
    const sat = shift('s', '2026-12-13T16:45:00Z', '2026-12-14T01:15:00Z');
    const changes = diffSnapshots(snapshotOf([], now), snapshotOf([thu, sat], now), now);
    assert.equal(diffHash(changes), diffHash([...changes].reverse()));
    assert.match(diffHash(changes), /^[0-9a-f]{16}$/);
    assert.notEqual(diffHash(changes), diffHash(changes.slice(1)));
});
