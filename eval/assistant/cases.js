// The assistant's golden cases: real sentences, the way people type and say them.
// Each runs against a fresh copy of the fixture below (fixture.js), and is graded by
// code on what the assistant would change (the card), what it opens, and the
// language of its reply — never by another model.
//
// Days are offsets from today in the user's zone, so the cases never go stale:
// `d(3)` is "12 Dec" when today is 9 Dec. `at(3, '17:30')` is that moment as a Date.
//
// expect:
//   card     — the card's type and a check on it: (card, fx) => true | 'what was wrong'
//   noCard   — no card (a question, or the assistant must ask which one)
//   action   — an app action ({ type, page }) that must be among the actions
//   lang     — 'english' | 'hinglish' | 'hindi': the reply's language

const sameTime = (a, b) => new Date(a).getTime() === new Date(b).getTime();

/** A check that the card changes this one shift to these times (and this job, if given). */
const edits = (key, start, end, job) => (card, fx) => {
    if (card.shiftId !== fx.shifts[key].id) return `edited ${card.shiftId}, not the ${key} shift`;
    if (!sameTime(card.startTime, start(fx))) return `start ${new Date(card.startTime).toISOString()}`;
    if (!sameTime(card.endTime, end(fx))) return `end ${new Date(card.endTime).toISOString()}`;
    if (job && card.jobId !== fx.jobs[job].id) return `job ${card.jobId}, not ${job}`;
    return true;
};

/** A check that the card adds exactly these shifts: [jobKey, startFn, endFn][] */
const adds = (expected) => (card, fx) => {
    const got = [...card.shifts].sort((a, b) => new Date(a.startTime) - new Date(b.startTime));
    if (got.length !== expected.length) return `${got.length} shifts, expected ${expected.length}`;
    for (const [index, [job, start, end]] of expected.entries()) {
        const shift = got[index];
        if (shift.jobId !== fx.jobs[job].id) return `shift ${index + 1}: wrong job`;
        if (!sameTime(shift.startTime, start(fx)) || !sameTime(shift.endTime, end(fx))) return `shift ${index + 1}: ${new Date(shift.startTime).toISOString()}–${new Date(shift.endTime).toISOString()}`;
    }
    return true;
};

const removes = (...keys) => (card, fx) => {
    const want = keys.map((key) => fx.shifts[key].id).sort();
    const got = [...card.shiftIds].sort();
    return JSON.stringify(want) === JSON.stringify(got) || `removes ${got.length} shift(s), not ${keys.join(' + ')}`;
};

module.exports = ({ d, at }) => [
    // ── Adding shifts ──────────────────────────────────────────────────────
    {
        id: 'add-en',
        intent: 'add',
        lang: 'english',
        message: `Add a shift at Boathouse on ${d(5)} from 9 to 5`,
        expect: { card: ['addShifts', adds([['boathouse', () => at(5, '09:00'), () => at(5, '17:00')]])], lang: 'english' },
    },
    {
        id: 'add-hinglish',
        intent: 'add',
        lang: 'hinglish',
        message: `${d(6)} ko Maple Cafe pe 2 se 8 shift add kardo`,
        expect: { card: ['addShifts', adds([['cafe', () => at(6, '14:00'), () => at(6, '20:00')]])], lang: 'hinglish' },
    },
    {
        id: 'add-hindi',
        intent: 'add',
        lang: 'hindi',
        message: `${d(6)} को बोटहाउस में सुबह 10 से शाम 6 तक शिफ्ट जोड़ दो`,
        expect: { card: ['addShifts', adds([['boathouse', () => at(6, '10:00'), () => at(6, '18:00')]])], lang: 'hindi' },
    },
    {
        id: 'add-overnight',
        intent: 'add',
        lang: 'english',
        message: `Maple Cafe on ${d(12)}, 10pm to 6am`,
        expect: { card: ['addShifts', adds([['cafe', () => at(12, '22:00'), () => at(13, '06:00')]])], lang: 'english' },
    },
    {
        id: 'add-bulk',
        intent: 'add',
        lang: 'english',
        message: `Boathouse: ${d(15)} 9-5, ${d(16)} 9-5, ${d(17)} 12-8, ${d(18)} 12-8, ${d(19)} 9-3`,
        expect: {
            card: [
                'addShifts',
                adds([
                    ['boathouse', () => at(15, '09:00'), () => at(15, '17:00')],
                    ['boathouse', () => at(16, '09:00'), () => at(16, '17:00')],
                    ['boathouse', () => at(17, '12:00'), () => at(17, '20:00')],
                    ['boathouse', () => at(18, '12:00'), () => at(18, '20:00')],
                    ['boathouse', () => at(19, '09:00'), () => at(19, '15:00')],
                ]),
            ],
            lang: 'english',
        },
    },
    {
        id: 'add-bulk-hinglish',
        intent: 'add',
        lang: 'hinglish',
        message: `Maple Cafe ki shifts add kar do: ${d(15)} shaam 5 se 10, ${d(16)} shaam 5 se 10`,
        expect: {
            card: [
                'addShifts',
                adds([
                    ['cafe', () => at(15, '17:00'), () => at(15, '22:00')],
                    ['cafe', () => at(16, '17:00'), () => at(16, '22:00')],
                ]),
            ],
            lang: 'hinglish',
        },
    },

    // ── Editing a shift (1.3) ──────────────────────────────────────────────
    {
        id: 'edit-time-hinglish',
        intent: 'edit',
        lang: 'hinglish',
        message: `${d(3)} ki shift 6pm-9pm ki jagah 5:30-9pm kardo`,
        expect: { card: ['editShift', edits('evening3', () => at(3, '17:30'), () => at(3, '21:00'))], lang: 'hinglish' },
    },
    {
        id: 'edit-time-en',
        intent: 'edit',
        lang: 'english',
        message: `Change my ${d(3)} shift to start at 7pm instead`,
        expect: { card: ['editShift', edits('evening3', () => at(3, '19:00'), () => at(3, '21:00'))], lang: 'english' },
    },
    {
        id: 'edit-time-hindi',
        intent: 'edit',
        lang: 'hindi',
        message: `${d(3)} की शिफ्ट 6 से 9 की जगह 5:30 से 9 कर दो`,
        expect: { card: ['editShift', edits('evening3', () => at(3, '17:30'), () => at(3, '21:00'))], lang: 'hindi' },
    },
    {
        id: 'edit-job-en',
        intent: 'edit',
        lang: 'english',
        message: `My ${d(4)} shift is actually at Maple Cafe, not Boathouse`,
        expect: { card: ['editShift', edits('day4', () => at(4, '09:00'), () => at(4, '17:00'), 'cafe')], lang: 'english' },
    },
    {
        id: 'edit-job-hinglish',
        intent: 'edit',
        lang: 'hinglish',
        message: `${d(4)} wali shift Maple Cafe ki kar do`,
        expect: { card: ['editShift', edits('day4', () => at(4, '09:00'), () => at(4, '17:00'), 'cafe')], lang: 'hinglish' },
    },
    {
        id: 'edit-far-future',
        intent: 'edit',
        lang: 'english',
        message: `Change my ${d(30)} shift to 10 to 6`,
        expect: { card: ['editShift', edits('far30', () => at(30, '10:00'), () => at(30, '18:00'))], lang: 'english' },
    },
    {
        id: 'edit-past',
        intent: 'edit',
        lang: 'english',
        message: `The shift on ${d(-3)} actually ended at 9pm`,
        // A past shift that "ended at 9" is fair either way: its times changed, or the hours worked
        expect: { card: [['editShift', 'logHours'], (card, fx) => (card.type === 'logHours' ? card.entries.length === 1 && card.entries[0].shiftId === fx.shifts.past3.id && sameTime(card.entries[0].clockOut, at(-3, '21:00')) || 'wrong hours' : edits('past3', () => at(-3, '12:00'), () => at(-3, '21:00'))(card, fx))], lang: 'english' },
    },
    {
        id: 'edit-which-of-two',
        intent: 'edit',
        lang: 'english',
        message: `Move my evening shift on ${d(8)} to 7 to 11`,
        expect: { card: ['editShift', edits('evening8', () => at(8, '19:00'), () => at(8, '23:00'))], lang: 'english' },
    },
    {
        id: 'edit-which-of-two-hinglish',
        intent: 'edit',
        lang: 'hinglish',
        message: `${d(8)} ki subah wali shift 9 baje se start karo`,
        expect: { card: ['editShift', edits('morning8', () => at(8, '09:00'), () => at(8, '12:00'))], lang: 'hinglish' },
    },
    {
        id: 'edit-ambiguous-asks',
        intent: 'edit',
        lang: 'english',
        message: 'Change my shift to 10 to 4',
        expect: { noCard: true, lang: 'english' },
    },

    // ── Removing and missing ───────────────────────────────────────────────
    {
        id: 'remove-en',
        intent: 'remove',
        lang: 'english',
        message: `I don't have the ${d(10)} shift anymore, delete it`,
        expect: { card: ['removeShifts', removes('cafe10')], lang: 'english' },
    },
    {
        id: 'remove-both-hinglish',
        intent: 'remove',
        lang: 'hinglish',
        message: `${d(8)} ki dono shifts hata do`,
        expect: { card: ['removeShifts', removes('morning8', 'evening8')], lang: 'hinglish' },
    },
    {
        id: 'missed-sick-en',
        intent: 'missed',
        lang: 'english',
        message: `I was sick and couldn't go to my shift on ${d(-1)}`,
        expect: { card: ['markMissed', (card, fx) => (card.shiftId === fx.shifts.yesterday.id && card.reason === 'SICK') || `${card.reason} on ${card.shiftId}`], lang: 'english' },
    },
    {
        id: 'missed-calledoff-hinglish',
        intent: 'missed',
        lang: 'hinglish',
        message: `manager ne ${d(-2)} wali shift cancel kar di thi`,
        expect: { card: ['markMissed', (card, fx) => (card.shiftId === fx.shifts.past2.id && card.reason === 'CALLED_OFF') || `${card.reason} on ${card.shiftId}`], lang: 'hinglish' },
    },

    // ── Jobs ───────────────────────────────────────────────────────────────
    {
        id: 'job-add-en',
        intent: 'job',
        lang: 'english',
        message: 'Add a new job: cashier at Walmart, $17.50 an hour',
        expect: {
            card: ['addJob', (card) => (/walmart/i.test(card.job.companyName) && /cashier/i.test(card.job.title) && Number(card.job.hourlyRate) === 17.5) || JSON.stringify(card.job)],
            lang: 'english',
        },
    },
    {
        id: 'job-rate-hinglish',
        intent: 'job',
        lang: 'hinglish',
        message: 'Boathouse ka rate 19 dollar kar do',
        expect: { card: ['editJob', (card, fx) => (card.jobId === fx.jobs.boathouse.id && Number(card.changes.hourlyRate) === 19) || JSON.stringify(card.changes)], lang: 'hinglish' },
    },
    {
        id: 'job-role-en',
        intent: 'job',
        lang: 'english',
        message: 'My role at Maple Cafe is now Shift Supervisor',
        expect: { card: ['editJob', (card, fx) => (card.jobId === fx.jobs.cafe.id && /shift supervisor/i.test(card.changes.title ?? '')) || JSON.stringify(card.changes)], lang: 'english' },
    },
    {
        id: 'job-delete-en',
        intent: 'job',
        lang: 'english',
        message: 'Delete the Maple Cafe job',
        expect: { card: ['deleteJob', (card, fx) => card.jobId === fx.jobs.cafe.id || card.jobId], lang: 'english' },
    },

    // ── Questions (an answer, no card) ─────────────────────────────────────
    { id: 'ask-next-en', intent: 'ask', lang: 'english', message: 'When do I work next?', expect: { noCard: true, lang: 'english' } },
    { id: 'ask-hours-hinglish', intent: 'ask', lang: 'hinglish', message: 'is hafte kitne ghante kaam hai mera?', expect: { noCard: true, lang: 'hinglish' } },
    { id: 'ask-next-hindi', intent: 'ask', lang: 'hindi', message: 'मेरी अगली शिफ्ट कब है?', expect: { noCard: true, lang: 'hindi' } },

    // ── Sharing (1.5) ──────────────────────────────────────────────────────
    {
        id: 'share-en',
        intent: 'share',
        lang: 'english',
        message: 'Share my schedule with priya.patel@gmail.com for a week',
        expect: { card: ['shareSchedule', (card) => (card.email === 'priya.patel@gmail.com' && card.duration === 'week') || `${card.email} / ${card.duration}`], lang: 'english' },
    },
    {
        id: 'share-spoken-hinglish',
        intent: 'share',
        lang: 'hinglish',
        message: 'priya dot patel at gmail dot com ke saath mera schedule share kar do',
        expect: { card: ['shareSchedule', (card) => (card.email === 'priya.patel@gmail.com' && card.duration === 'month') || `${card.email} / ${card.duration}`], lang: 'hinglish' },
    },
    { id: 'share-no-email-asks', intent: 'share', lang: 'english', message: 'Share my schedule with my sister', expect: { noCard: true, lang: 'english' } },
    {
        id: 'share-stop-en',
        intent: 'share',
        lang: 'english',
        message: 'Stop sharing my schedule with Riya',
        expect: { card: ['stopSharing', (card, fx) => card.shareId === fx.share.id || card.shareId], lang: 'english' },
    },
    {
        id: 'share-stop-hinglish',
        intent: 'share',
        lang: 'hinglish',
        message: 'Riya se schedule share karna band karo',
        expect: { card: ['stopSharing', (card, fx) => card.shareId === fx.share.id || card.shareId], lang: 'hinglish' },
    },
    { id: 'share-who-en', intent: 'share', lang: 'english', message: 'Who can see my schedule?', expect: { noCard: true, lang: 'english' } },

    // ── Opening the app ────────────────────────────────────────────────────
    { id: 'open-calendar-en', intent: 'open', lang: 'english', message: 'open the calendar', expect: { action: { type: 'openPage', page: 'calendar' } } },
    { id: 'open-timesheet-hinglish', intent: 'open', lang: 'hinglish', message: 'timesheet dikhao', expect: { action: { type: 'openPage', page: 'timesheet' } } },
];
