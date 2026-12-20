const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const ApiError = require('../src/utils/ApiError');
const ocrService = require('../src/services/ocr.service');
const scanUsage = require('../src/services/scanUsage.service');

/** One scan through the controller. Returns the answer (or error) and how often the scan was given back. */
const scan = async (t, read) => {
    let given = 0;
    t.mock.method(scanUsage, 'takeScan', async () => ({ usage: { limit: 20, left: 15 }, giveBack: async () => given++ }));
    t.mock.method(ocrService, 'extractShiftsFromImage', read);
    const { extractShifts } = require('../src/controllers/ocr.controller');
    const outcome = await new Promise((resolve) => {
        const res = Object.assign(new EventEmitter(), { writableFinished: false, status: () => res, json: (body) => (resolve({ body }), res) });
        extractShifts({ file: { buffer: Buffer.from('x') }, body: { timeZone: 'America/Toronto' }, user: { id: 'u1', name: 'Sam' } }, res, (err) => resolve({ err }));
    });
    return { ...outcome, given };
};

test('a read counts, also when it found nothing, and says how many are left', async (t) => {
    const { body, given } = await scan(t, async () => ({ shifts: [], quickRead: false }));
    assert.equal(body.data.usage.left, 15);
    assert.equal(given, 0);
});

test('a read that failed on our side is given back', async (t) => {
    const { err, given } = await scan(t, async () => { throw new ApiError(503, 'busy'); });
    assert.equal(err.statusCode, 503);
    assert.equal(given, 1);
});

test('a read the person stopped still counts: Google charges for it', async (t) => {
    const { err, given } = await scan(t, async () => { throw new ApiError(499, 'Stopped'); });
    assert.equal(err.statusCode, 499);
    assert.equal(given, 0);
});
