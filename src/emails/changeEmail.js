const { renderEmail } = require('./layout');
const { changeRows } = require('./blocks');
const { span, dayParts, sameDay } = require('./format');
const { jobName } = require('../domain/jobLabels');

const UNKNOWN_JOB = { companyName: 'A job', title: '', color: '#6f6d63' };

/**
 * "Mann changed 2 shifts": every changed shift as a day tile, in the viewer's zone.
 * `changes` come from diffSnapshots; `jobsById` names and colours them (removed jobs too).
 */
const changeEmail = async ({ ownerName, changes, jobsById, timeZone, webUrl, stopUrl }) => {
    const job = (id) => jobsById[id] ?? UNKNOWN_JOB;
    const days = changes.map((change) => {
        const { s, e, j } = change.shift;
        const row = { ...dayParts(s, timeZone), jobColor: job(j).color, kind: change.kind, time: span(s, e, timeZone), job: jobName(job(j)) };
        if (change.kind !== 'changed') return row;
        const { was } = change;
        // Moved to another day: say which day it was on
        const wasTime = sameDay(was.s, s, timeZone) ? span(was.s, was.e, timeZone) : `${dayParts(was.s, timeZone).weekday} ${dayParts(was.s, timeZone).day}, ${span(was.s, was.e, timeZone)}`;
        return { ...row, was: wasTime, job: was.j === j ? row.job : `${row.job} (was ${jobName(job(was.j))})` };
    });

    const count = changes.length;
    const first = days[0];
    const last = days[count - 1];
    const lede = count === 1 ? `1 shift, on ${first.weekday} ${first.day} ${first.month}.` : `${count} shifts, from ${first.weekday} ${first.day} ${first.month} to ${last.weekday} ${last.day} ${last.month}.`;

    return {
        subject: count === 1 ? `${ownerName} changed a shift` : `${ownerName} changed ${count} shifts`,
        ...(await renderEmail({
            preheader: `${first.weekday} ${first.day} ${first.month}: ${first.kind === 'changed' ? `now ${first.time}` : `${first.kind === 'missed' ? 'not working' : first.kind}, ${first.time}`}`,
            heading: `${ownerName}'s schedule changed`,
            lede,
            blocks: [changeRows(days)],
            button: { label: `View ${ownerName}'s schedule`, url: `${webUrl}/sharing` },
            footer: { text: `You get this because ${ownerName} shares their schedule with you on ShiftBuddy.`, stopUrl },
        })),
    };
};

module.exports = { changeEmail };
