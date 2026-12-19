const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ruleVerdict, triagePrompt, parseTriage } = require('../src/domain/errorTriage');

test('infrastructure noise is decided without a model', () => {
    const noise = [
        { name: 'PrismaClientInitializationError', message: 'Can\'t reach database server at x:5432' },
        { name: 'PrismaClientKnownRequestError', message: 'x', code: 'P1001' },
        { name: 'Error', message: 'read ECONNRESET' },
        { name: 'ApiError', message: 'The assistant is busy right now — try again in a moment' },
        { name: 'ApiError', message: 'Buddy is busy right now — try again in a moment' },
        { name: 'ApiError', message: 'x', status: 429 },
        { name: 'Error', message: 'RESOURCE_EXHAUSTED: quota' },
        { name: 'Error', message: 'x', code: 'daily_quota_exceeded' },
        { name: 'AbortError', message: 'The operation was aborted' },
        { name: 'ChunkLoadError', message: 'Loading chunk 12 failed', source: 'web' },
        { name: 'TypeError', message: 'Failed to fetch', source: 'web' },
        { name: 'TypeError', message: 'Load failed', source: 'web' },
    ];
    for (const error of noise) assert.equal(ruleVerdict({ source: 'api', kind: 'crash', ...error })?.verdict, 'noise', error.message);
    assert.equal(ruleVerdict({ source: 'web', kind: 'notFound', name: 'NotFound', message: '/x' }).verdict, 'watch');
    assert.equal(ruleVerdict({ source: 'api', kind: 'crash', name: 'TypeError', message: "Cannot read properties of undefined (reading 'id')" }), null);
});

test('the agent is told what bug, noise and watch mean, and gets the code', () => {
    const prompt = triagePrompt({
        group: { source: 'api', kind: 'crash', name: 'TypeError', message: "Cannot read properties of undefined (reading 'id')", where: 'PATCH /api/shifts/:shiftId', count: 4, regression: false, firstSeen: new Date('2026-12-10T01:00:00Z'), lastSeen: new Date('2026-12-10T02:00:00Z') },
        samples: [{ stack: 'TypeError: …\n at updateShift (src/services/shift.service.js:120:17)', release: 'abc1234' }],
        sourceContext: 'src/services/shift.service.js:120\n118 | const job = …\n120 | return job.id;',
    });
    for (const part of ['PATCH /api/shifts/:shiftId', 'shift.service.js:120', 'return job.id', 'bug', 'noise', 'watch', 'When unsure between bug and watch, choose watch']) assert.ok(prompt.includes(part), part);
});

test('the agent answer is read safely', () => {
    const answer = parseTriage('```json\n{"verdict":"bug","summary":"Editing a shift with no job crashes","cause":"job is null","fix":"Check job before job.id in shift.service.js:120","confidence":"high"}\n```');
    assert.equal(answer.verdict, 'bug');
    assert.equal(answer.confidence, 'high');
    assert.equal(parseTriage('{"verdict":"maybe","summary":"x"}'), null);
    assert.equal(parseTriage('not json'), null);
});
