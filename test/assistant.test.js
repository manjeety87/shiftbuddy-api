// Same reason as domain.test.js: run in Toronto time so a hidden dependency on the server's zone shows up.
process.env.TZ = 'America/Toronto';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DateTime } = require('luxon');
const { quickAnswer, saysYes, languageOf, quickReplyText, spanOn, describeShift, describeProposal, sameJobShiftToChange, changeText, clashText, nextJobColour, quickReplySpeech, buildSystemPrompt, assistantTools } = require('../src/domain/assistant');
const { assistantMessageSchema } = require('../src/validation/assistant.validation');

const ZONE = 'America/Toronto';
const at = (iso) => DateTime.fromISO(iso, { zone: ZONE }).toJSDate();
const boathouse = { id: 'b0a7b0a7-0000-4000-8000-000000000001', title: 'Key Holder', companyName: 'Boathouse', color: '#6b8f71' };

test('quick answer: a plain yes or no in English, Hinglish or Hindi; anything with a detail goes to the model', () => {
    for (const yes of ['yes', 'Yes!', 'yeah that’s right', "that's right", 'haan sahi hai add kardo', 'haa', 'theek hai', 'ok add it', 'go ahead', 'हाँ ठीक है', 'हां कर दो', 'bilkul bhai']) {
        assert.equal(quickAnswer(yes), 'yes', yes);
    }
    for (const no of ['no', 'nope', 'cancel', 'nahi', 'nahi rehne do', 'never mind', 'नहीं']) {
        assert.equal(quickAnswer(no), 'no', no);
    }
    for (const unsure of ['haan but make it 6', 'yes, Friday too', 'no, Thursday', 'add a shift tomorrow', 'haan na', 'what time is it', '', 'ok ok ok ok ok ok ok ok ok']) {
        assert.equal(quickAnswer(unsure), null, unsure);
    }
});

test('language and the quick replies follow how it was said', () => {
    assert.equal(languageOf('yes that is right'), 'english');
    assert.equal(languageOf('haan sahi hai'), 'hinglish');
    assert.equal(languageOf('हाँ ठीक है'), 'hindi');
    assert.equal(quickReplyText('haan kardo', { type: 'addShifts', count: 3 }), 'Ho gaya, 3 shifts add kar di.');
    assert.equal(quickReplyText('yes', { type: 'markMissed', count: 1 }), 'Done, marked as missed.');
    assert.equal(quickReplyText('नहीं', 'cancelled'), 'ठीक है, सेव नहीं किया।');
    assert.equal(quickReplyText('haan kardo', { type: 'editShift', count: 1 }), 'Ho gaya, shift badal di.');
    assert.equal(quickReplyText('yes', { type: 'removeShifts', count: 2 }), 'Done, 2 shifts removed.');
});

test('span: local wall-clock times in the user’s zone; an end before the start is the next morning', () => {
    const day = spanOn('2026-10-28', '09:00', '17:00', ZONE);
    assert.equal(day.startTime.toISOString(), '2026-10-28T13:00:00.000Z');
    assert.equal(day.endTime.toISOString(), '2026-10-28T21:00:00.000Z');
    const closing = spanOn('2026-10-28', '18:00', '02:00', ZONE);
    assert.equal(closing.endTime.toISOString(), '2026-10-29T06:00:00.000Z');
    // The night clocks go back (Nov 1): 22:00–06:00 is nine real hours
    const fallBack = spanOn('2026-10-31', '22:00', '06:00', ZONE);
    assert.equal((fallBack.endTime - fallBack.startTime) / 3600000, 9);
    assert.equal(spanOn('2026-10-28', '9am', '17:00', ZONE), null);
    assert.equal(spanOn('tomorrow', '09:00', '17:00', ZONE), null);
});

test('prompt: the schedule lines carry ids and status, and the waiting card is described', () => {
    const now = at('2026-10-26T12:00');
    const done = { id: 's1', startTime: at('2026-10-24T09:00'), endTime: at('2026-10-24T17:00'), missedReason: null, job: boathouse, timeEntries: [] };
    const missed = { ...done, id: 's2', missedReason: 'SICK' };
    const next = { ...done, id: 's3', startTime: at('2026-10-28T09:00'), endTime: at('2026-10-28T17:00') };
    assert.equal(describeShift(done, ZONE, now), 's1 | Sat 2026-10-24 | 09:00–17:00 | Boathouse (Key Holder) | finished, no hours added');
    assert.match(describeShift(missed, ZONE, now), /missed \(SICK\)$/);
    assert.match(describeShift(next, ZONE, now), /upcoming$/);

    const pending = { type: 'addShifts', shifts: [{ jobId: boathouse.id, startTime: next.startTime, endTime: next.endTime }] };
    const text = describeProposal(pending, { jobs: [boathouse], shiftsById: new Map() }, ZONE);
    assert.equal(text, 'add a shift: Boathouse Wed 2026-10-28 09:00–17:00');

    const shiftsById = new Map([[next.id, next]]);
    const edit = { type: 'editShift', shiftId: next.id, jobId: boathouse.id, startTime: at('2026-10-28T14:00'), endTime: at('2026-10-28T22:00') };
    assert.equal(describeProposal(edit, { jobs: [boathouse], shiftsById }, ZONE), 'change Boathouse Wed 2026-10-28 09:00–17:00 (s3) to Wed 2026-10-28 14:00–22:00');
    assert.equal(describeProposal({ type: 'removeShifts', shiftIds: [next.id] }, { jobs: [boathouse], shiftsById }, ZONE), 'remove from the schedule: Boathouse Wed 2026-10-28 09:00–17:00 (s3)');

    const prompt = buildSystemPrompt({ name: 'Sam', now, timeZone: ZONE, page: 'calendar', jobs: [boathouse], shifts: [done, next], pendingText: text, features: { timesheet: false } });
    assert.match(prompt, /Monday, 26 October 2026, 12:00/);
    assert.match(prompt, /on the calendar page/);
    assert.match(prompt, /timesheet is switched off/);
    assert.ok(prompt.includes(`${boathouse.id} | Boathouse (Key Holder)`));
    // The cases that went wrong (2026-10-27): a new time is a change, "no shift that day" is a removal
    assert.match(prompt, /WHY SHIFTBUDDY EXISTS/);
    assert.match(prompt, /edit_shift on that shift/);
    assert.match(prompt, /I don't have a shift that day.*remove_shifts/);
});

test('tools: hours and the timesheet page only while the timesheet is on', () => {
    const names = (features) => assistantTools(features).map((tool) => tool.name);
    assert.ok(!names({ timesheet: false }).includes('log_hours'));
    assert.ok(names({ timesheet: true }).includes('log_hours'));
    const pages = assistantTools({ timesheet: false }).find((tool) => tool.name === 'open_page').parametersJsonSchema.properties.page.enum;
    assert.ok(!pages.includes('timesheet'));
    for (const name of ['edit_shift', 'remove_shifts']) assert.ok(names({ timesheet: false }).includes(name), name);
});

test('message: history and the card are checked; a pending card keeps only what gets saved', () => {
    const base = { message: 'haan', timeZone: ZONE };
    assert.equal(assistantMessageSchema.safeParse({ ...base, message: '   ' }).success, false);
    assert.equal(assistantMessageSchema.safeParse({ ...base, timeZone: 'Mars/Base' }).success, false);
    assert.equal(assistantMessageSchema.safeParse({ ...base, history: Array.from({ length: 13 }, () => ({ role: 'user', text: 'hi' })) }).success, false);

    const pending = { type: 'addShifts', shifts: [{ jobId: boathouse.id, startTime: '2026-10-28T13:00:00.000Z', endTime: '2026-10-28T21:00:00.000Z' }], preview: { shifts: [] } };
    const parsed = assistantMessageSchema.parse({ ...base, pending });
    assert.equal(parsed.pending.preview, undefined);
    assert.ok(parsed.pending.shifts[0].startTime instanceof Date);
    assert.equal(parsed.pending.allowOverlap, false);
    assert.equal(assistantMessageSchema.safeParse({ ...base, pending: { type: 'deleteEverything' } }).success, false);

    const edit = assistantMessageSchema.parse({ ...base, pending: { type: 'editShift', shiftId: boathouse.id, jobId: boathouse.id, startTime: '2026-10-28T18:00:00.000Z', endTime: '2026-10-29T02:00:00.000Z' } });
    assert.equal(edit.pending.allowOverlap, false);
    assert.equal(assistantMessageSchema.safeParse({ ...base, pending: { type: 'removeShifts', shiftIds: [] } }).success, false);
    assert.equal(assistantMessageSchema.safeParse({ ...base, pending: { type: 'removeShifts', shiftIds: ['not-an-id'] } }).success, false);
});

test('voice form: history and the card arrive as JSON text and are checked like a typed turn', () => {
    const { assistantVoiceSchema } = require('../src/validation/assistant.validation');
    const pending = { type: 'markMissed', shiftId: boathouse.id, reason: 'SICK' };
    const parsed = assistantVoiceSchema.parse({ timeZone: ZONE, history: JSON.stringify([{ role: 'user', text: 'hi' }]), pending: JSON.stringify(pending) });
    assert.deepEqual(parsed.history, [{ role: 'user', text: 'hi' }]);
    assert.equal(parsed.pending.reason, 'SICK');
    assert.deepEqual(assistantVoiceSchema.parse({ timeZone: ZONE }), { timeZone: ZONE, history: [], pending: null });
    assert.equal(assistantVoiceSchema.safeParse({ timeZone: ZONE, history: '[not json' }).success, false);
    assert.equal(assistantVoiceSchema.safeParse({ timeZone: ZONE, pending: JSON.stringify({ type: 'deleteEverything' }) }).success, false);
});

test('a new shift on top of one at the same job is a change of that shift; another job or several shifts are not', () => {
    const cafe = { ...boathouse, id: 'cafe0000-0000-4000-8000-000000000002', companyName: 'Cafe' };
    const thursday = { id: 'shift-1', startTime: at('2026-10-29T09:00'), endTime: at('2026-10-29T17:30'), job: boathouse };
    const later = { jobId: boathouse.id, startTime: at('2026-10-29T14:00'), endTime: at('2026-10-29T22:00') };

    assert.equal(sameJobShiftToChange([later], [thursday]), thursday);
    assert.equal(sameJobShiftToChange([{ ...later, jobId: cafe.id }], [thursday]), null);
    assert.equal(sameJobShiftToChange([later, later], [thursday]), null);
    // Two of their shifts at that job in the way: which one is meant isn't clear
    assert.equal(sameJobShiftToChange([later], [thursday, { ...thursday, id: 'shift-2' }]), null);
    assert.equal(sameJobShiftToChange([later], []), null);
});

test('words for an add code turned into a change, or a clash: the language it was said in, a Devanagari copy for Hinglish', () => {
    const after = { jobName: 'Boathouse', startTime: at('2026-10-29T14:00'), endTime: at('2026-10-29T22:30') };
    assert.deepEqual(changeText('Thursday is now 2 to 10:30', after, ZONE), { reply: 'That’s your Boathouse shift — change it to 2 PM–10:30 PM?', speech: null });
    assert.deepEqual(changeText('thursday ko 2 se 10:30 hai bhai', after, ZONE), { reply: 'Boathouse wali shift ko 2 PM–10:30 PM kar du?', speech: 'Boathouse वाली शिफ्ट 2 PM–10:30 PM कर दूँ?' });
    assert.equal(clashText('शिफ्ट जोड़ दो', after, ZONE).speech, null);
    assert.match(clashText('shift add kardo', after, ZONE).reply, /clash ho rahi hai/);
});

test('quick replies: Hinglish gets a Devanagari copy for the voice; English and Hindi are read as they are', () => {
    assert.equal(quickReplySpeech('haan kardo', { type: 'deleteJob', count: 1 }), 'हो गया, जॉब डिलीट कर दी।');
    assert.equal(quickReplySpeech('yes', { type: 'removeShifts', count: 1 }), null);
    assert.equal(quickReplySpeech('हाँ', 'cancelled'), null);
});

test('a new job gets the first job colour none of theirs has', () => {
    assert.equal(nextJobColour([]), '#6B8F71');
    assert.equal(nextJobColour([{ color: '#6b8f71' }]), '#B85C4E');
});

test('tools: every change shows a card before it saves; every tool can carry speech', () => {
    const tools = assistantTools({ timesheet: true });
    for (const name of ['add_job', 'edit_job', 'delete_job', 'find_conflicts', 'answer']) assert.ok(tools.some((item) => item.name === name), name);
    const changes = ['add_shifts', 'edit_shift', 'remove_shifts', 'mark_missed', 'log_hours', 'add_job', 'edit_job', 'delete_job'];
    for (const name of changes) assert.match(tools.find((item) => item.name === name).description, /Shows a card/, name);
    // Hours for several days in one card; a length of time is paid time
    assert.ok(tools.find((item) => item.name === 'log_hours').parametersJsonSchema.properties.entries.items.properties.paidMinutes);
    for (const item of tools.filter((entry) => entry.parametersJsonSchema.properties.reply)) assert.ok(item.parametersJsonSchema.properties.speech, item.name);
});

test('a card is confirmed only on a yes, and "nothing new" is said as that', () => {
    // The 2026-11-06 slip: a thank-you and a question were taken as a yes
    assert.equal(saysYes('Thanks! How many hours is that in total?'), false);
    assert.equal(saysYes('Yes, please add it.'), true);
    assert.equal(saysYes('haan add kardo bhai'), true);
    assert.equal(saysYes('nahi, Friday ko'), false);
    assert.equal(quickReplyText('yes', { type: 'addShifts', count: 0 }), 'Those shifts are already on your schedule, so nothing was added.');
});

test('prompt: this week and next as dates, with the days already over', () => {
    const prompt = buildSystemPrompt({ name: 'Sam', now: at('2026-11-06T12:00'), timeZone: ZONE, page: 'home', jobs: [boathouse], shifts: [], pendingText: 'none', features: { timesheet: true } });
    assert.match(prompt, /This week: Mon 2 Nov – Sun 8 Nov \(Monday–Thursday already over\)\. Next week: Mon 9 Nov – Sun 15 Nov\./);
});

test('a turn with one Hinglish part keeps its Devanagari copy; the other parts are read as written', () => {
    const { wordsOf } = require('../src/services/assistant.service');
    const words = wordsOf([
        { reply: 'Theek hai, shift add kar di.', speech: 'ठीक है, शिफ्ट ऐड कर दी।' },
        { reply: 'That shift overlaps your Boathouse shift.', speech: null },
    ]);
    assert.equal(words.reply, 'Theek hai, shift add kar di. That shift overlaps your Boathouse shift.');
    assert.equal(words.speech, 'ठीक है, शिफ्ट ऐड कर दी। That shift overlaps your Boathouse shift.');
    // No Devanagari anywhere: nothing to read differently
    assert.equal(wordsOf([{ reply: 'Done.', speech: null }]).speech, null);
});

test('a kept line keeps its Devanagari voice copy, so a reply from another visit reads right', () => {
    const { keptConversationSchema } = require('../src/validation/assistant.validation');
    const parsed = keptConversationSchema.parse({ messages: [{ id: 1, role: 'assistant', text: 'Ho gaya, shift add kar di.', speech: 'हो गया, शिफ्ट ऐड कर दी।' }] });
    assert.equal(parsed.messages[0].speech, 'हो गया, शिफ्ट ऐड कर दी।');
});

test('every tool that says something must also give its voice copy (empty for English)', () => {
    for (const tool of assistantTools({ timesheet: true, rememberChats: true })) {
        const { properties, required } = tool.parametersJsonSchema;
        if (properties.reply) assert.ok(required.includes('speech'), `${tool.name} doesn't require speech`);
    }
});

test('a Devanagari message gets a Devanagari reply when the model wrote Roman letters but gave a Devanagari copy', () => {
    const { inTheirScript } = require('../src/domain/assistant');
    const roman = { reply: 'Shift add kar doon?', speech: 'शिफ्ट ऐड कर दूँ?' };
    assert.deepEqual(inTheirScript('कल 9 से 5 शिफ्ट जोड़ दो', roman), { reply: 'शिफ्ट ऐड कर दूँ?', speech: null });
    // Hinglish and English messages keep what the model wrote
    assert.deepEqual(inTheirScript('kal 9 se 5 shift add kardo', roman), roman);
    assert.deepEqual(inTheirScript('add a shift tomorrow', { reply: 'Add it?', speech: '' }), { reply: 'Add it?', speech: '' });
});

test('the prompt says a shift the manager cancelled is missed (called off), not removed', () => {
    const prompt = buildSystemPrompt({ name: 'Mann', now: at('2026-12-09T10:00'), timeZone: ZONE, page: 'home', jobs: [boathouse], shifts: [], pendingText: 'none', features: { timesheet: true }, notes: [] });
    assert.match(prompt, /manager ne cancel kar di/);
});

test('Hinglish is recognised from everyday Hindi words, English from English', () => {
    for (const message of [
        'Thursday the 17th ki Boathouse aur Maple Cafe wali dono shifts hata doon?',
        '13 Dec wali shift Maple Cafe ki kar do',
        'is hafte kitne ghante kaam hai mera?',
        'subah 9 baje se shaam 5 tak',
        'mujhe kal ki shift dikhao',
        'manager ne Friday wali shift cancel kar di',
    ])
        assert.equal(languageOf(message), 'hinglish', message);
    for (const message of [
        'Should I move your Boathouse shift on Sunday the 13th to Maple Cafe?',
        'Change my shift to 10 to 4',
        'Do I work on the main floor tomorrow? Add it to me please',
        'Boathouse: 15 Dec 9-5, 16 Dec 9-5',
        'I have a shift at Par Golf so close it at 5',
    ])
        assert.equal(languageOf(message), 'english', message);
});

test('the prompt names the language of their last message', () => {
    const base = { name: 'Mann', now: at('2026-12-09T10:00'), timeZone: ZONE, page: 'home', jobs: [boathouse], shifts: [], pendingText: 'none', features: { timesheet: true }, notes: [] };
    assert.match(buildSystemPrompt({ ...base, replyLanguage: 'hinglish' }), /Their last message is Hinglish/);
    assert.match(buildSystemPrompt({ ...base, replyLanguage: 'hindi' }), /Their last message is Hindi in Devanagari/);
    assert.match(buildSystemPrompt({ ...base, replyLanguage: 'english' }), /Their last message is English/);
});

test('the prompt forbids saying a shift is not there before looking it up', () => {
    const prompt = buildSystemPrompt({ name: 'Mann', now: at('2026-12-09T10:00'), timeZone: ZONE, page: 'home', jobs: [boathouse], shifts: [], pendingText: 'none', features: { timesheet: true }, notes: [] });
    assert.match(prompt, /Never say a shift isn’t there until find_shifts has looked/);
});

test('a spoken yes to any card gets a reply, job cards included', () => {
    for (const type of ['addJob', 'editJob', 'deleteJob', 'addShifts', 'editShift', 'removeShifts', 'markMissed', 'logHours', 'shareSchedule', 'stopSharing']) {
        for (const message of ['yes', 'haan kardo', 'हाँ']) {
            const text = quickReplyText(message, { type, count: 1 });
            assert.equal(typeof text, 'string', `${type} / ${message}`);
            assert.ok(text.length > 0);
        }
    }
});

test('share cards: share, stop sharing, and the undo that reopens a share', () => {
    const { proposalSchema } = require('../src/validation/assistant.validation');
    assert.equal(proposalSchema.parse({ type: 'shareSchedule', email: ' Priya@Gmail.com ', duration: 'week' }).email, 'Priya@Gmail.com');
    assert.throws(() => proposalSchema.parse({ type: 'shareSchedule', email: 'priya at gmail', duration: 'week' }));
    assert.throws(() => proposalSchema.parse({ type: 'shareSchedule', email: 'priya@gmail.com', duration: 'year' }));
    proposalSchema.parse({ type: 'stopSharing', shareId: 'b0a7b0a7-0000-4000-8000-0000000000aa' });
    proposalSchema.parse({ type: 'restoreShare', shareId: 'b0a7b0a7-0000-4000-8000-0000000000aa', expiresAt: null });
});

test('the assistant has share and stop-sharing tools, and the prompt lists who sees the schedule', () => {
    const names = assistantTools({ timesheet: true }).map((tool) => tool.name);
    assert.ok(names.includes('share_schedule') && names.includes('stop_sharing'));
    const prompt = buildSystemPrompt({
        name: 'Mann', now: at('2026-12-09T10:00'), timeZone: ZONE, page: 'home', jobs: [boathouse], shifts: [], pendingText: 'none', features: { timesheet: true }, notes: [],
        shares: { outgoing: [{ id: 'share-1', email: 'priya@gmail.com', name: 'Priya', status: 'active', expiresAt: at('2026-12-16T10:00') }], incoming: [{ owner: { name: 'Nirali Patel' } }] },
    });
    assert.match(prompt, /share-1 \| Priya <priya@gmail\.com> \| until 2026-12-16/);
    assert.match(prompt, /Nirali Patel/);
});

test('a waiting share card is described to the model', () => {
    const context = { jobs: [], shiftsById: new Map(), shares: { outgoing: [{ id: 'share-1', email: 'priya@gmail.com', name: 'Priya' }], incoming: [] } };
    assert.match(describeProposal({ type: 'shareSchedule', email: 'priya@gmail.com', duration: 'week' }, context, ZONE), /share their schedule with priya@gmail\.com for a week/);
    assert.match(describeProposal({ type: 'stopSharing', shareId: 'share-1' }, context, ZONE), /stop sharing with Priya <priya@gmail\.com>/);
});

test('the schedule in the prompt keeps upcoming shifts first and says when some are left out', () => {
    const { contextShifts } = require('../src/domain/assistant');
    const shift = (day) => ({ id: `s${day}`, startTime: at(`2026-12-${String(day).padStart(2, '0')}T09:00`) });
    // 12 past (most recent first, as queried) and 40 upcoming: past keeps its 10 most recent, upcoming fills the rest
    const past = Array.from({ length: 12 }, (_, index) => shift(8 - Math.floor(index / 2)));
    const upcoming = Array.from({ length: 40 }, (_, index) => shift(10 + Math.floor(index / 3)));
    const { shifts, cut } = contextShifts(past, upcoming, 40);
    assert.equal(shifts.length, 40);
    assert.equal(cut, true);
    assert.equal(shifts.filter((item) => upcoming.includes(item)).length, 30);
    assert.ok(shifts.every((item, index) => index === 0 || shifts[index - 1].startTime <= item.startTime), 'in day order');
    // Room for all: nothing cut, and few upcoming leave room for more past
    const few = contextShifts(past, upcoming.slice(0, 5), 40);
    assert.equal(few.shifts.length, 17);
    assert.equal(few.cut, false);
    const prompt = buildSystemPrompt({ name: 'Mann', now: at('2026-12-09T10:00'), timeZone: ZONE, page: 'home', jobs: [boathouse], shifts: [], scheduleCut: true, pendingText: 'none', features: { timesheet: true }, notes: [] });
    assert.match(prompt, /Not every shift between these dates is listed/);
});

test('a spoken yes says when clashing shifts were skipped', () => {
    assert.match(quickReplyText('yes', { type: 'addShifts', count: 3, skipped: 2 }), /3 shifts added.*2 clashed/);
    assert.match(quickReplyText('haan kardo', { type: 'addShifts', count: 3, skipped: 1 }), /1 clash/);
    assert.match(quickReplySpeech('haan kardo', { type: 'addShifts', count: 3, skipped: 1 }), /क्लैश/);
    assert.equal(quickReplyText('yes', { type: 'addShifts', count: 2, skipped: 0 }), 'Done, 2 shifts added.');
});

test('a turn log line says what happened, never what was said', () => {
    const { turnLog } = require('../src/domain/assistant');
    const line = turnLog({ message: 'share my schedule with priya@gmail.com', started: Date.now() - 1500, steps: 2, tools: ['find_shifts', 'share_schedule'], result: { reply: 'Share with priya@gmail.com?', pending: { type: 'shareSchedule', email: 'priya@gmail.com' }, saved: null, actions: [] } });
    const text = JSON.stringify(line);
    assert.equal(line.event, 'assistant_turn');
    assert.equal(line.lang, 'english');
    assert.equal(line.card, 'shareSchedule');
    assert.deepEqual(line.tools, ['find_shifts', 'share_schedule']);
    assert.ok(line.ms >= 1500);
    assert.doesNotMatch(text, /priya|schedule with/);
});

test('a Hinglish message whose reply came back in English (or without its voice copy) is sent back once', () => {
    const { languageSlip } = require('../src/domain/assistant');
    assert.match(languageSlip('Riya se share band karo', [{ reply: 'Should I stop sharing with Riya?', speech: null }]), /Hinglish/);
    assert.match(languageSlip('Riya se share band karo', [{ reply: 'Riya ke saath share band kar doon?', speech: null }]), /speech/);
    assert.equal(languageSlip('Riya se share band karo', [{ reply: 'Riya ke saath share band kar doon?', speech: 'रिया के साथ शेयर बंद कर दूँ?' }]), null);
    assert.equal(languageSlip('stop sharing with Riya', [{ reply: 'Should I stop sharing with Riya?', speech: null }]), null);
    assert.equal(languageSlip('Riya se share band karo', []), null);
});
