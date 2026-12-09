const { DateTime } = require('luxon');

// The weekly "next week is still empty" reminder: when it goes, and for whom. Pure.

const DAYS = { 2: 'tue', 3: 'wed' }; // luxon weekday numbers
const SEND_HOUR = 20; // 8 PM local: clicks peak 8–9 PM, and the reminder asks for an action
const AFTER_SHIFT_MINUTES = 30;
const LATEST = { hour: 23, minute: 30 }; // later than this, that day is skipped

// North America for now (Mann, 2026-12-08): Canada and the US mainland, Newfoundland to
// Alaska — the zones the Tuesday/Wednesday evening pings cover. Hawaii, Mexico and South
// America aren't in it; neither is the rest of the world until the app is published there.
const NORTH_AMERICA =
    /^(America\/(St_Johns|Halifax|Glace_Bay|Moncton|Goose_Bay|Toronto|Montreal|Nipigon|Thunder_Bay|Iqaluit|Winnipeg|Rankin_Inlet|Resolute|Rainy_River|Regina|Swift_Current|Edmonton|Cambridge_Bay|Yellowknife|Inuvik|Vancouver|Whitehorse|Dawson|Dawson_Creek|Fort_Nelson|Creston|Atikokan|Blanc-Sablon|Coral_Harbour|Pangnirtung|New_York|Detroit|Kentucky\/[A-Za-z_]+|Louisville|Indiana\/[A-Za-z_]+|Indianapolis|Fort_Wayne|Chicago|Menominee|North_Dakota\/[A-Za-z_]+|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Juneau|Sitka|Metlakatla|Yakutat|Nome)|Canada\/[A-Za-z_-]+|US\/(Eastern|Central|Mountain|Pacific|Arizona|Alaska|Michigan|East-Indiana|Indiana-Starke))$/;

const isNorthAmerica = (zone) => NORTH_AMERICA.test(zone ?? '');

/**
 * When today's reminder goes, if today is a reminder day where they are: 8 PM, or 30
 * minutes after a shift that's on at 8 PM. Null on other days, and when that would be
 * after 11:30 PM (no reminder in the middle of the night: Wednesday's still comes).
 */
const reminderSlot = ({ timeZone, now, shiftsToday }) => {
    const today = DateTime.fromJSDate(now, { zone: timeZone });
    const day = DAYS[today.weekday];
    if (!day) return null;

    const eight = today.set({ hour: SEND_HOUR, minute: 0, second: 0, millisecond: 0 });
    const covering = shiftsToday.find((shift) => shift.startTime <= eight.toJSDate() && shift.endTime > eight.toJSDate());
    const at = covering ? DateTime.fromJSDate(covering.endTime, { zone: timeZone }).plus({ minutes: AFTER_SHIFT_MINUTES }) : eight;
    const latest = today.set({ ...LATEST, second: 0, millisecond: 0 });
    if (at > latest || !at.hasSame(today, 'day')) return null;
    return { day, at: at.toJSDate() };
};

/** Next Monday to Sunday where they are, plus the seven days for the email's tiles. */
const nextWeekRange = (timeZone, now) => {
    const monday = DateTime.fromJSDate(now, { zone: timeZone }).startOf('week').plus({ weeks: 1 });
    const days = Array.from({ length: 7 }, (_, index) => {
        const date = monday.plus({ days: index });
        return { weekday: date.toFormat('ccc'), day: date.day, month: date.toFormat('LLLL') };
    });
    return { from: monday.toJSDate(), to: monday.plus({ weeks: 1 }).toJSDate(), weekStart: monday.toISODate(), days };
};

module.exports = { reminderSlot, nextWeekRange, isNorthAmerica };
