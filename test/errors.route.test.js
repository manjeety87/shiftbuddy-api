const { test } = require('node:test');
const assert = require('node:assert/strict');
const errorLog = require('../src/services/errorLog.service');
const errorHandler = require('../src/utils/errorHandler');
const ApiError = require('../src/utils/ApiError');
const { errorReportSchema } = require('../src/validation/errors.validation');

const fakeRes = () => {
    const res = { statusCode: 0, body: null };
    res.status = (code) => ((res.statusCode = code), res);
    res.json = (body) => ((res.body = body), res);
    return res;
};
const req = { method: 'PATCH', baseUrl: '/api/shifts', route: { path: '/:shiftId' }, path: '/abc', user: { id: 'u1' }, get: () => undefined };

test('an unexpected error is recorded and answered calmly', (t) => {
    const recorded = [];
    t.mock.method(errorLog, 'recordErrorAsync', (input) => recorded.push(input));
    t.mock.method(console, 'error', () => {});
    const res = fakeRes();
    errorHandler(new TypeError('boom'), req, res, () => {});
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.message, 'Something went wrong on our side. We’ve been told — try again in a moment.');
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].where, 'PATCH /api/shifts/:shiftId');
    assert.equal(recorded[0].userId, 'u1');
});

test('an expected answer (4xx) is not recorded', (t) => {
    const recorded = [];
    t.mock.method(errorLog, 'recordErrorAsync', (input) => recorded.push(input));
    errorHandler(new ApiError(404, 'Shift not found'), req, fakeRes(), () => {});
    assert.equal(recorded.length, 0);
});

test('a browser report is checked: a page, a message, and small', () => {
    assert.ok(errorReportSchema.safeParse({ kind: 'crash', message: 'x is undefined', page: '/shifts', stack: 'at a (b.js:1:2)' }).success);
    assert.ok(!errorReportSchema.safeParse({ kind: 'crash', message: 'x' }).success);
    assert.ok(!errorReportSchema.safeParse({ kind: 'crash', message: 'x', page: 'https://evil.example/x' }).success);
    assert.ok(!errorReportSchema.safeParse({ kind: 'crash', message: 'x', page: '/a', stack: 'y'.repeat(5000) }).success);
    assert.ok(!errorReportSchema.safeParse({ kind: 'other', message: 'x', page: '/a' }).success);
});
