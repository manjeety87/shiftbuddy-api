const v = require('../../validation/assistant.validation');
const { op, ok, errors, error, pathParam } = require('../helpers');

const tag = 'Assistant';
const PROPOSAL_TYPES = ['addShifts', 'editShift', 'removeShifts', 'markMissed', 'logHours', 'addJob', 'editJob', 'deleteJob', 'restoreJob', 'undoHours'];

const saved = {
    type: 'object',
    description: 'What a confirmed card saved',
    properties: {
        type: { type: 'string', enum: PROPOSAL_TYPES },
        count: { type: 'integer', description: 'Shifts added or removed, or 1' },
        shiftIds: { type: 'array', items: { type: 'string', format: 'uuid' } },
        skipped: { type: 'integer', description: 'Several shifts at once: how many clashed with existing ones and were left out' },
        entryId: { type: 'string', format: 'uuid', description: 'logHours only: the new entry (for Undo)' },
        undo: { type: 'object', additionalProperties: true, description: 'editShift and removeShifts: the proposal that puts it back — Undo sends it to /assistant/confirm' },
    },
};

const card = {
    type: 'object',
    nullable: true,
    description:
        'The card waiting for a yes: a proposal (send it back unchanged as `pending`, or to /assistant/confirm) plus `preview` — ' +
        'job names, colours and times to draw it, for added or changed shifts any `overlaps` with shifts already there, and for a change `before` and `after`.',
    additionalProperties: true,
    properties: { type: { type: 'string', enum: PROPOSAL_TYPES }, preview: { type: 'object', additionalProperties: true } },
};

const turnReply = {
    type: 'object',
    properties: {
        reply: { type: 'string', description: 'What to say (and show), in the person’s language' },
        speech: { type: 'string', nullable: true, description: 'Hinglish replies only: the same words in Devanagari, for a Hindi voice to read aloud' },
        pending: card,
        actions: {
            type: 'array',
            description: 'What to open in the app, in order',
            items: {
                type: 'object',
                properties: {
                    type: { type: 'string', enum: ['openPage', 'openShift', 'openPanel', 'closePanels'] },
                    page: { type: 'string' },
                    shiftId: { type: 'string', format: 'uuid' },
                    panel: { type: 'string' },
                },
            },
        },
        saved: { ...saved, nullable: true },
    },
};

const turnErrors = {
    ...errors.validation,
    ...errors.rateLimited,
    ...error(502, 'The assistant couldn’t answer — try again'),
    ...error(503, 'Every Gemini model is busy, or out of free requests — try again later'),
};

module.exports = {
    '/assistant/messages': {
        post: op({
            tag, body: v.assistantMessageSchema,
            summary: 'Say something to the assistant',
            description:
                'One turn of a conversation, typed or spoken (the browser turns speech into text). Google Gemini reads it with the person’s jobs and ' +
                'their schedule from a week back to two weeks ahead, and answers through tools: add shifts, mark one missed or add hours (each only as a ' +
                'card — nothing is saved until a yes), look up other shifts, and open places in the app. A plain “yes” / “haan” / “no” to the waiting card ' +
                'is answered without the model. The client keeps the conversation (`history`) and the card (`pending`) and sends them back each turn. ' +
                'Replies follow the person’s language: English, Hinglish in Roman letters, or Hindi. 20 turns/min per user.',
            responses: { ...ok('The reply', turnReply), ...turnErrors },
        }),
    },
    '/assistant/transcribe': {
        post: op({
            tag,
            summary: 'Write down a recording',
            description:
                'Only the words (Hinglish in Roman letters), for the web app: it shows them, then sends them to /assistant/messages. Two short ' +
                'requests instead of one long one, so a slow transcription can never hide a saved card. The recording is not stored. Shares the 20 turns/min.',
            multipart: {
                type: 'object',
                required: ['audio'],
                properties: { audio: { type: 'string', format: 'binary', description: 'WAV, WEBM, OGG, M4A/AAC or MP3, up to 3 MB' } },
            },
            responses: {
                ...ok('What was heard', { type: 'object', properties: { heard: { type: 'string', description: 'Empty when nothing clear was said' } } }),
                ...error(400, 'No recording, or not an audio type'),
                ...turnErrors,
            },
        }),
    },
    '/assistant/memory': {
        get: op({
            tag,
            summary: 'What the assistant keeps (Remember assistant chats)',
            description:
                '`remember` is the Remember assistant chats feature (off by default); `decided` says whether the person ever chose, so the app ' +
                'can ask once. While it is on: the kept conversation (empty after 30 days untouched) and the notes. While it is off, both are empty.',
            responses: {
                ...ok('The choice, the conversation and the notes', {
                    type: 'object',
                    properties: {
                        remember: { type: 'boolean' },
                        decided: { type: 'boolean' },
                        messages: { type: 'array', items: { type: 'object', additionalProperties: true } },
                        notes: { type: 'array', items: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, text: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' } } } },
                    },
                }),
            },
        }),
        delete: op({
            tag,
            summary: 'Delete the kept conversation and every note',
            description: 'Also happens by itself when Remember assistant chats is switched off.',
            responses: { ...ok('Deleted', { type: 'object', nullable: true }) },
        }),
    },
    '/assistant/memory/conversation': {
        put: op({
            tag,
            summary: 'Keep the recent conversation',
            description: 'The app sends the conversation as it shows it (up to 100 lines); it replaces what was kept. 409 MEMORY_OFF while Remember assistant chats is off.',
            body: v.keptConversationSchema,
            responses: { ...ok('Kept', { type: 'object', nullable: true }), ...error(409, 'Remember assistant chats is off (MEMORY_OFF)') },
        }),
    },
    '/assistant/memory/notes/{noteId}': {
        delete: op({
            tag,
            summary: 'Delete one of the assistant’s notes',
            description: 'One note the assistant kept (Settings › Features › Remember assistant chats lists them).',
            params: [pathParam('noteId', 'A note from GET /assistant/memory')],
            responses: { ...ok('Deleted', { type: 'object', nullable: true }), ...error(404, 'Not one of theirs') },
        }),
    },
    '/assistant/voice': {
        post: op({
            tag,
            summary: 'Say something to the assistant, as a recording',
            description:
                'For the phone app, which can’t turn speech into text itself. Gemini writes down what was said (Hinglish in Roman letters), then the ' +
                'turn runs exactly like /assistant/messages and the answer adds `heard`. When nothing clear was said the answer is only `{ heard: "" }`: ' +
                'keep the card and ask again. The recording is not stored. Shares the 20 turns/min.',
            multipart: {
                type: 'object',
                required: ['audio', 'timeZone'],
                properties: {
                    audio: { type: 'string', format: 'binary', description: 'M4A/AAC (what phones record), MP3, WAV, WEBM or OGG, up to 3 MB' },
                    history: { type: 'string', description: 'The earlier turns, as JSON (the same shape as /assistant/messages)' },
                    pending: { type: 'string', description: 'The waiting card, as JSON; leave out when there is none' },
                    page: { type: 'string', description: 'The page the person is on' },
                    timeZone: { type: 'string', example: 'America/Toronto' },
                },
            },
            responses: {
                ...ok('What was heard, and the reply', { ...turnReply, properties: { heard: { type: 'string', description: 'What was understood; empty when nothing was' }, ...turnReply.properties } }),
                ...error(400, 'No recording, or not an audio type'),
                ...turnErrors,
            },
        }),
    },
    '/assistant/confirm': {
        post: op({
            tag, idempotent: true, body: v.confirmProposalSchema,
            summary: 'Save the waiting card (its Save button)',
            description:
                'Saves a proposal from /assistant/messages without asking the model. It goes through the same rules as the app’s forms: a shift ' +
                'that now clashes answers 409 SHIFT_OVERLAP (unless the card already showed the clash), a shift with hours can’t be marked missed ' +
                '(409 HAS_HOURS), a shift gets one entry of hours (409 ENTRY_EXISTS).',
            responses: { ...ok('Saved', saved), ...errors.validation, ...errors.notFound, ...error(409, 'It clashes, or the shift changed since the card was made') },
        }),
    },
};
