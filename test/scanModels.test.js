const { test } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const prisma = require('../src/config/prisma');
const { ai } = require('../src/utils/gemini');
const { extractShiftsFromImage } = require('../src/services/ocr.service');

// A real scan took 121 s because the first model sat on it; the app gives up long before
// that (BACKLOG 5.15). `limits` only makes the waits short enough for a test.
const limits = { hedgeMs: 40, deadlineMs: 600, pauseMs: 20 };
const FOUND = { text: JSON.stringify({ shifts: [{ startTime: '2026-12-21T13:00', endTime: '2026-12-21T19:00', needsReview: false }] }) };
const busy = () => Promise.reject(Object.assign(new Error('high demand'), { status: 503 }));
const after = (ms, value) => new Promise((resolve) => setTimeout(resolve, ms, value));
const hang = ({ config }) => new Promise((resolve, reject) => config.abortSignal?.addEventListener('abort', () => reject(new Error('This operation was aborted'))));

/** `answer(call, n)` is what the nth model asked does. Returns the calls, each with the signal that stops it. */
const scan = async (t, answer, options = {}) => {
    ['info', 'warn', 'error'].forEach((name) => t.mock.method(console, name, () => {}));
    // Prisma's models are proxies that mock.method can't see into: stand in for the whole model
    const real = prisma.job;
    Object.defineProperty(prisma, 'job', { value: { findMany: async () => [] }, configurable: true, writable: true });
    t.after(() => Object.defineProperty(prisma, 'job', { value: real, configurable: true, writable: true }));
    const calls = [];
    t.mock.method(ai.models, 'generateContent', (call) => {
        calls.push(call);
        return answer(call, calls.length);
    });
    const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).png().toBuffer();
    const result = extractShiftsFromImage('u1', image, { employeeName: 'Sam', timeZone: 'America/Toronto', limits, ...options });
    return { calls, result };
};

test('a model that hangs: the next one answers, and the hanging one is stopped', { timeout: 5000 }, async (t) => {
    const { calls, result } = await scan(t, (call, n) => (n === 1 ? hang(call) : Promise.resolve(FOUND)));
    const { shifts, quickRead } = await result;
    assert.equal(shifts.length, 1);
    assert.equal(quickRead, false);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].config.abortSignal.aborted, true);
});

test('a slow model keeps its chance: it wins when it answers before the second', { timeout: 5000 }, async (t) => {
    const { calls, result } = await scan(t, (call, n) => (n === 1 ? after(60, FOUND) : hang(call)));
    assert.equal((await result).shifts.length, 1);
    assert.equal(calls.length, 2);
});

test('a quick answer asks nobody else', { timeout: 5000 }, async (t) => {
    const { calls, result } = await scan(t, () => Promise.resolve(FOUND));
    await result;
    await after(100);
    assert.equal(calls.length, 1);
});

test('only the light model answers: every shift is marked for checking', { timeout: 5000 }, async (t) => {
    const { result } = await scan(t, (call) => (/lite/.test(call.model) ? Promise.resolve(FOUND) : busy()));
    const { shifts, quickRead } = await result;
    assert.equal(quickRead, true);
    assert.equal(shifts[0].needsReview, true);
});

test('every model hangs: it ends at the deadline with the busy message', { timeout: 5000 }, async (t) => {
    const { calls, result } = await scan(t, hang);
    await assert.rejects(result, (err) => err.statusCode === 503 && /busy/.test(err.message));
    assert.ok(calls.every((call) => call.config.abortSignal.aborted));
});

test('every model refuses at once: the first two are asked again after a pause', { timeout: 5000 }, async (t) => {
    const { calls, result } = await scan(t, (call, n) => (n <= 5 ? busy() : Promise.resolve(FOUND)));
    assert.equal((await result).shifts.length, 1);
    assert.equal(calls.length, 6);
    assert.equal(calls[5].model, calls[0].model);
});

test('a request Gemini rejects ends at once, without asking the others', { timeout: 5000 }, async (t) => {
    const { calls, result } = await scan(t, () => Promise.reject(Object.assign(new Error('bad image'), { status: 400 })));
    await assert.rejects(result, (err) => err.statusCode === 502);
    assert.equal(calls.length, 1);
});

test('the person leaves with two models reading: both stop', { timeout: 5000 }, async (t) => {
    const person = new AbortController();
    const { calls, result } = await scan(t, (call, n) => {
        if (n === 2) setImmediate(() => person.abort());
        return hang(call);
    }, { signal: person.signal });
    await assert.rejects(result, (err) => err.statusCode === 499);
    assert.equal(calls.length, 2);
    assert.ok(calls.every((call) => call.config.abortSignal.aborted));
});

test('the app waits longer than the scan may take', () => {
    const { SCAN_LIMITS } = require('../src/services/ocr.service');
    // The app waits 75 s (shiftbuddy-web lib/ocr.ts): 30 s of that is for a slow upload
    assert.ok(SCAN_LIMITS.deadlineMs <= 45000);
});
