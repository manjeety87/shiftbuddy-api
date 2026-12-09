const { createHash } = require('crypto');

// What changed in someone's schedule since the person they share it with last heard.
// Pure: the notifier keeps the viewer's last-emailed view (a snapshot) and compares it
// with the schedule now, so edits that cancel out send nothing and a missed run loses nothing.

const MINUTE_MS = 60 * 1000;
const QUIET_MS = 10 * MINUTE_MS; // the email goes 10 minutes after the last change…
const CAP_MS = 60 * MINUTE_MS; // …but never more than an hour after the first
const RETRY_MINUTES = [1, 5, 30]; // after the 1st, 2nd and 3rd failure; then every run

/**
 * The viewer's view of every future shift, keyed by id. No upper date limit: a fixed
 * horizon would report a far-off shift as "added" the day it came into range.
 * Missed shifts are kept with `m` so the email can say "not working this shift".
 */
const snapshotOf = (shifts, now) =>
    Object.fromEntries(
        shifts
            .filter((shift) => shift.startTime >= now)
            .map((shift) => [shift.id, { s: shift.startTime.toISOString(), e: shift.endTime.toISOString(), j: shift.jobId, m: Boolean(shift.missedReason) }])
    );

const future = (snapshot, now) => Object.entries(snapshot ?? {}).filter(([, shift]) => new Date(shift.s) >= now);
const plain = ({ s, e, j }) => ({ s, e, j });
const sameShift = (a, b) => a.s === b.s && a.e === b.e && a.j === b.j;

/**
 * The changes from `before` to `after`, in date order. Shifts are matched by id; then a
 * removed and an added shift that are the same shift (Undo re-creates with a new id)
 * cancel out. Only shifts still ahead of `now` on both sides count, so time passing
 * reports nothing. A shift the viewer couldn't see (missed) coming or going isn't news.
 */
const diffSnapshots = (before, after, now) => {
    const was = new Map(future(before, now));
    const is = new Map(future(after, now));
    const changes = [];
    const removed = [];
    const added = [];

    for (const [id, shift] of is) {
        const old = was.get(id);
        if (!old) {
            if (!shift.m) added.push(shift);
            continue;
        }
        if (!old.m && shift.m) changes.push({ kind: 'missed', shift: plain(old) });
        else if (old.m && !shift.m) changes.push({ kind: 'added', shift: plain(shift) });
        else if (!shift.m && !sameShift(old, shift)) changes.push({ kind: 'changed', shift: plain(shift), was: plain(old) });
    }
    for (const [id, shift] of was) if (!is.has(id) && !shift.m) removed.push(shift);

    // Same start, end and job on both sides: the same shift under a new id
    for (const shift of added) {
        const twin = removed.findIndex((other) => sameShift(other, shift));
        if (twin >= 0) removed.splice(twin, 1);
        else changes.push({ kind: 'added', shift: plain(shift) });
    }
    for (const shift of removed) changes.push({ kind: 'removed', shift: plain(shift) });

    return changes.sort((a, b) => a.shift.s.localeCompare(b.shift.s) || a.kind.localeCompare(b.kind));
};

/** A short fingerprint of the changes, the same whatever order they came in (for the idempotency key). */
const diffHash = (changes) => {
    const stable = changes.map((change) => [change.kind, change.shift.s, change.shift.e, change.shift.j, change.was?.s ?? '', change.was?.e ?? '', change.was?.j ?? ''].join('|')).sort();
    return createHash('sha256').update(stable.join('\n')).digest('hex').slice(0, 16);
};

/** Due: quiet for 10 minutes since the last change, or an hour since the first of this burst. */
const isDue = ({ changedAt, firstChangedAt }, now) => {
    if (!changedAt) return false;
    return now - changedAt >= QUIET_MS || (firstChangedAt != null && now - firstChangedAt >= CAP_MS);
};

/** When to try again after `attempts` failures: 1, 5, 30 minutes, then on every run. */
const nextAttemptAfter = (attempts, now) => new Date(now.getTime() + (RETRY_MINUTES[attempts - 1] ?? 0) * MINUTE_MS);

module.exports = { snapshotOf, diffSnapshots, diffHash, isDue, nextAttemptAfter, QUIET_MS, CAP_MS };
