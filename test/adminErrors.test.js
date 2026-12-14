const { test } = require('node:test');
const assert = require('node:assert/strict');
const { errorStatusSchema, errorListQuerySchema } = require('../src/validation/errors.validation');
const { filterWhere } = require('../src/services/adminErrors.service');

const roles = require('../src/services/roles.service');
const { requirePermission } = require('../src/middleware/requirePermission');

const run = (middleware, req) => new Promise((resolve) => middleware(req, {}, (err) => resolve(err ?? null)));
const request = { method: 'GET', originalUrl: '/api/admin/people?x=1', ip: '1.1.1.1', user: { id: 'u1', email: 'someone@example.com' } };

test('someone without the permission gets a 404 and a line in the history', async (t) => {
    t.mock.method(roles, 'accessOf', async () => ({ user: { id: 'u1' }, roles: ['admin'] }));
    const denied = [];
    t.mock.method(roles, 'recordDenied', async (user, path) => denied.push(path));
    const err = await run(requirePermission('admins:manage'), { ...request });
    assert.equal(err.statusCode, 404);
    assert.deepEqual(denied, ['GET /api/admin/people']);
});

test('someone with it goes through, with their roles on the request', async (t) => {
    t.mock.method(roles, 'accessOf', async () => ({ user: { id: 'u1' }, roles: ['admin'] }));
    const req = { ...request };
    assert.equal(await run(requirePermission('errors:read'), req), null);
    assert.deepEqual(req.roles, ['admin']);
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
