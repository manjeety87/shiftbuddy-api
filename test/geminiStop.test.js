const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { generateWithFallback } = require('../src/utils/gemini');
const { clientGone } = require('../src/utils/clientGone');

const messages = { label: 'Test', busyMessage: 'busy', failMessage: 'failed' };
const quiet = (t) => ['info', 'warn', 'error'].forEach((name) => t.mock.method(console, name, () => {}));

/** Gemini that answers only when stopped, the way the SDK rejects */
const hanging = (asked, onAsk) => ({
    models: {
        generateContent: ({ model, config }) =>
            new Promise((resolve, reject) => {
                asked.push(model);
                config.abortSignal.addEventListener('abort', () => reject(new Error('This operation was aborted')));
                onAsk();
            }),
    },
});

test('the person leaves mid-read: the call stops and no other model is asked', async (t) => {
    quiet(t);
    const person = new AbortController();
    const asked = [];
    const client = hanging(asked, () => setImmediate(() => person.abort()));
    await assert.rejects(generateWithFallback({}, { ...messages, signal: person.signal }, client), (err) => err.statusCode === 499);
    assert.equal(asked.length, 1);
});

test('gone before the first call: Gemini is never asked', async (t) => {
    quiet(t);
    const asked = [];
    await assert.rejects(generateWithFallback({}, { ...messages, signal: AbortSignal.abort() }, hanging(asked, () => {})), (err) => err.statusCode === 499);
    assert.equal(asked.length, 0);
});

test('gone during the pause before the second pass: it ends at once', async (t) => {
    quiet(t);
    const person = new AbortController();
    let asked = 0;
    const client = { models: { generateContent: async () => { asked++; throw Object.assign(new Error('high demand'), { status: 503 }); } } };
    const started = Date.now();
    setTimeout(() => person.abort(), 50);
    await assert.rejects(generateWithFallback({}, { ...messages, signal: person.signal }, client), (err) => err.statusCode === 499);
    assert.ok(Date.now() - started < 1500);
    assert.ok(asked >= 1);
});

test('our own timeout still moves on to the next model', async (t) => {
    quiet(t);
    let asked = 0;
    const client = {
        models: {
            generateContent: ({ config }) =>
                ++asked === 1 ? new Promise((resolve, reject) => config.abortSignal.addEventListener('abort', () => reject(new Error('This operation was aborted')))) : Promise.resolve({ text: 'ok' }),
        },
    };
    // Something to keep the process alive while only an unref'd timeout is pending
    const alive = setInterval(() => {}, 1000);
    const answer = await generateWithFallback({}, { ...messages, timeoutMs: 30, signal: new AbortController().signal }, client).finally(() => clearInterval(alive));
    assert.equal(answer.text, 'ok');
    assert.equal(asked, 2);
});

test('only a connection closed before the answer counts as leaving', () => {
    const left = Object.assign(new EventEmitter(), { writableFinished: false });
    const signal = clientGone(left);
    left.emit('close');
    assert.equal(signal.aborted, true);
    const answered = Object.assign(new EventEmitter(), { writableFinished: true });
    const fine = clientGone(answered);
    answered.emit('close');
    assert.equal(fine.aborted, false);
});
