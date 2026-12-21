/**
 * A schedule email from UKG Dimensions (Dollarama's "Your schedule - Votre horaire").
 * Read by rule, not by AI: the layout is fixed, so it is free, instant and exact.
 *
 *   Here are your upcoming schedules from:
 *   Monday 2026-12-21 to Sunday 2026-12-27.
 *   MON 21 |
 *   WED 23 | 0523
 *            13:00-21:30 (8)        store, clock times, paid hours
 *
 * The whole email repeats in French below the English; only one half is read, or
 * every shift would come in twice. A store number unlike the others is a shift in
 * another store (the email's "xxxx" legend), and is flagged for a look.
 * Returns wall-clock times ("YYYY-MM-DDTHH:mm"), the shape the scan reader gives,
 * for `normalizeScannedShifts` to place in the user's time zone. Null when this
 * isn't such an email.
 */

const { htmlToText } = require('./text');

const DAYS = { MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6, SUN: 0, LUN: 1, MAR: 2, MER: 3, JEU: 4, VEN: 5, SAM: 6, DIM: 0 };
const RANGE = /(\d{4}-\d{2}-\d{2})\s*(?:to|au)\s*[^\d\n]{0,20}?(\d{4}-\d{2}-\d{2})/i;
const DAY = /\b(MON|TUE|WED|THU|FRI|SAT|SUN|LUN|MAR|MER|JEU|VEN|SAM|DIM)\s+(\d{1,2})\b/g;
const SHIFT = /(?:\b([A-Za-z0-9]{3,6})\s+)?\b(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})(?:\s*\((\d+(?:[.,]\d+)?)\))?/g;
const MAX_DAYS = 31;

const pad = (n) => String(n).padStart(2, '0');
const dayAfter = (date, days) => {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
};
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

/** Is this email one of theirs? The sender, or the subject when the sender was lost in a forward. */
const isDimensionsEmail = ({ from, subject }) => /dimensions@/i.test(from ?? '') || /your schedule\s*-\s*votre horaire/i.test(subject ?? '');

/** The first half (English, or French when it comes first): from its range line to the next one. */
const firstHalf = (text) => {
    const first = RANGE.exec(text);
    if (!first) return null;
    const rest = text.slice(first.index + first[0].length);
    const next = RANGE.exec(rest);
    return { from: first[1], to: first[2], body: next ? rest.slice(0, next.index) : rest };
};

const readDimensions = ({ text, html }) => {
    // The HTML's table is the layout itself; the plain-text part is only a fallback
    const source = html?.trim() ? htmlToText(html) : (text ?? '');
    const half = firstHalf(source);
    if (!half) return null;
    const { from, to, body } = half;
    const span = daysBetween(from, to);
    if (!(span >= 0 && span < MAX_DAYS)) return null;

    // Each day's cell runs from its label to the next label
    const labels = [...body.matchAll(DAY)];
    const found = [];
    labels.forEach((label, index) => {
        const cell = body.slice(label.index + label[0].length, labels[index + 1]?.index ?? body.length);
        // The calendar day this label means: inside the range, same weekday and day of month
        let date = null;
        for (let offset = 0; offset <= span; offset++) {
            const candidate = dayAfter(from, offset);
            if (Number(candidate.slice(8)) === Number(label[2]) && new Date(`${candidate}T00:00:00Z`).getUTCDay() === DAYS[label[1].toUpperCase()]) date = candidate;
        }
        if (!date) return;
        for (const match of cell.matchAll(SHIFT)) {
            const [, store, sh, sm, eh, em, paid] = match;
            const start = `${pad(sh)}:${sm}`;
            const end = `${pad(eh)}:${em}`;
            if (start === end) continue; // no length: not a shift (the legend's "00:00")
            const endDate = end < start ? dayAfter(date, 1) : date;
            found.push({ date, start, end, endDate, store: store && /\d/.test(store) ? store : null, paid: paid ? Number(paid.replace(',', '.')) : null });
        }
    });

    // The store most shifts are at is the person's own; another number is "a shift in another store"
    const counts = new Map();
    for (const shift of found) if (shift.store) counts.set(shift.store, (counts.get(shift.store) ?? 0) + 1);
    const home = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

    const shifts = found.map((shift) => {
        const elsewhere = Boolean(home && shift.store && shift.store !== home);
        const notes = ['Dollarama', shift.store && `store ${shift.store}${elsewhere ? ' (another store)' : ''}`, shift.paid != null && `${shift.paid}h paid`].filter(Boolean).join(' · ');
        return { startTime: `${shift.date}T${shift.start}`, endTime: `${shift.endDate}T${shift.end}`, notes, needsReview: elsewhere };
    });

    return { reader: 'dimensions', periodStart: from, periodEnd: to, shifts };
};

module.exports = { readDimensions, isDimensionsEmail };
