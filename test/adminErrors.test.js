const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isAdminEmail } = require('../src/middleware/requireAdmin');
const { errorStatusSchema, errorListQuerySchema } = require('../src/validation/errors.validation');
const { filterWhere } = require('../src/services/adminErrors.service');

test('admins come from ADMIN_EMAILS, whatever the case', () => {
    const env = { ADMIN_EMAILS: ['Mann@Example.com'] };
    assert.equal(isAdminEmail('mann@example.com', env), true);
    assert.equal(isAdminEmail('other@example.com', env), false);
    assert.equal(isAdminEmail(undefined, env), false);
    assert.equal(isAdminEmail('mann@example.com', { ADMIN_EMAILS: [] }), false);
});

test('the Errors page filters and status changes are checked', () => {
    assert.equal(errorListQuerySchema.parse({}).filter, 'open');
    assert.ok(!errorListQuerySchema.safeParse({ filter: 'everything' }).success);
    assert.ok(errorStatusSchema.safeParse({ status: 'resolved' }).success);
    assert.ok(!errorStatusSchema.safeParse({ status: 'deleted' }).success);
    assert.deepEqual(filterWhere('bugs'), { verdict: 'bug' });
    // Untriaged (verdict null) stays visible: `not: 'noise'` alone would drop NULLs in SQL
    assert.deepEqual(filterWhere('open'), { status: 'open', OR: [{ verdict: null }, { verdict: { not: 'noise' } }] });
    assert.deepEqual(filterWhere('noise'), { verdict: 'noise' });
    assert.deepEqual(filterWhere('all'), {});
});
