const { DateTime } = require('luxon');

// Dates and times the way people say them, in the reader's zone: "Thu 11 Dec", "5:30–9 PM".

const local = (value, zone) => DateTime.fromJSDate(value instanceof Date ? value : new Date(value), { zone });

const clock = (time) => time.toFormat(time.minute ? 'h:mm' : 'h');

/** "5:30–9 PM", or "11:45 AM–8:15 PM" when the two halves of the day differ. */
const span = (start, end, zone) => {
    const from = local(start, zone);
    const to = local(end, zone);
    const fromMeridiem = from.toFormat('a');
    const toMeridiem = to.toFormat('a');
    return fromMeridiem === toMeridiem ? `${clock(from)}–${clock(to)} ${toMeridiem}` : `${clock(from)} ${fromMeridiem}–${clock(to)} ${toMeridiem}`;
};

/** The parts of a date tile: { weekday: 'Thu', day: 11, month: 'Dec' }. */
const dayParts = (value, zone) => {
    const date = local(value, zone);
    return { weekday: date.toFormat('ccc'), day: date.day, month: date.toFormat('LLL') };
};

const sameDay = (a, b, zone) => local(a, zone).hasSame(local(b, zone), 'day');

module.exports = { local, span, dayParts, sameDay };
