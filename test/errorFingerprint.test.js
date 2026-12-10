const { test } = require('node:test');
const assert = require('node:assert/strict');
const { scrub, normalizeMessage, topFrameOf, fingerprintOf } = require('../src/domain/errorFingerprint');

test('scrub removes secrets and personal details', () => {
    const text = scrub('token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcDEF123_- for priya@gmail.com; Authorization: Bearer abc123def456ghi; password=hunter22; key 0123456789abcdef0123456789abcdef01234567');
    for (const secret of ['eyJhbGci', 'priya@gmail.com', 'abc123def456ghi', 'hunter22', '0123456789abcdef0123456789abcdef01234567']) assert.ok(!text.includes(secret), secret);
    assert.match(text, /\[removed\]/);
    assert.equal(scrub('ab '.repeat(300), 500).length, 500);
});

test('the same bug from different people is one fingerprint', () => {
    const base = { source: 'api', kind: 'crash', name: 'TypeError', topFrame: 'src/services/shift.service.js:40', where: 'PATCH /api/shifts/:shiftId' };
    const a = fingerprintOf({ ...base, message: 'Shift 3f2a9c1e-1111-4a2b-9c3d-aaaaaaaaaaaa not found for user 12' });
    const b = fingerprintOf({ ...base, message: 'Shift 9b8c7d6e-2222-4a2b-9c3d-bbbbbbbbbbbb not found for user 977' });
    assert.equal(a, b);
    assert.equal(normalizeMessage('took 1234ms for "Boathouse" at a@b.co'), normalizeMessage('took 99ms for "Maple Cafe" at c@d.io'));
    assert.notEqual(a, fingerprintOf({ ...base, where: 'GET /api/shifts', message: 'x' }));
    assert.equal(a.length, 32);
});

test('topFrameOf picks our code, not node_modules', () => {
    const stack = `TypeError: x is undefined
    at Object.parse (/opt/render/project/src/node_modules/zod/lib/index.js:10:5)
    at updateShift (/opt/render/project/src/src/services/shift.service.js:120:17)
    at async handler (/opt/render/project/src/src/controllers/shift.controller.js:30:5)`;
    assert.equal(topFrameOf(stack), 'src/services/shift.service.js:120');
    assert.equal(topFrameOf('Error: no frames'), null);
    assert.equal(topFrameOf('at render (https://app.vercel.app/_next/static/chunks/app/page-abc.js:1:2345)'), '_next/static/chunks/app/page-abc.js:1');
});

test('scrub keeps file paths in a stack, so the code can still be found', () => {
    const stack = 'at updateShift (/opt/render/project/src/src/services/shift.service.js:120:17)';
    assert.equal(scrub(stack), stack);
    assert.match(scrub('key AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCdEf'), /\[removed\]/);
});
