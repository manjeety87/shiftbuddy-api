const { test } = require('node:test');
const assert = require('node:assert/strict');
const { can, permissionsOf, stepUpOk } = require('../src/domain/permissions');

test('deny by default; admins see and manage errors; only the owner manages admins', () => {
    assert.equal(can([], 'errors:read'), false);
    assert.equal(can(['admin'], 'errors:read'), true);
    assert.equal(can(['admin'], 'errors:manage'), true);
    assert.equal(can(['admin'], 'admins:manage'), false);
    assert.equal(can(['owner'], 'admins:manage'), true);
    assert.equal(can(['owner'], 'anything:else'), false);
    assert.equal(can(['superuser'], 'errors:read'), false);
    assert.deepEqual(permissionsOf(['admin']).sort(), ['errors:manage', 'errors:read']);
    assert.deepEqual(permissionsOf([]), []);
});

test('step-up before granting: the password, or a sign-in within 10 minutes for password-less owners', () => {
    const now = new Date('2026-12-14T12:00:00Z');
    assert.equal(stepUpOk({ hasPassword: true, passwordOk: true, now }), true);
    assert.equal(stepUpOk({ hasPassword: true, passwordOk: false, signedInAt: now, now }), false);
    assert.equal(stepUpOk({ hasPassword: false, signedInAt: new Date(now - 9 * 60000), now }), true);
    assert.equal(stepUpOk({ hasPassword: false, signedInAt: new Date(now - 11 * 60000), now }), false);
    assert.equal(stepUpOk({ hasPassword: false, now }), false);
});
