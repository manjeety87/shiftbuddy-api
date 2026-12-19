const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createIdempotent, purgeIdempotencyKeys, ABANDONED_MS } = require('../src/middleware/idempotency');

const KEY = '11111111-1111-4111-8111-111111111111';

// The table, with its primary key (userId, key)
const fakeDb = () => {
    const rows = new Map();
    const id = ({ userId, key }) => `${userId}:${key}`;
    return {
        rows,
        idempotencyKey: {
            createMany: async ({ data: [row] }) => (rows.has(id(row)) ? { count: 0 } : (rows.set(id(row), { statusCode: null, body: null, createdAt: new Date(), ...row }), { count: 1 })),
            findUnique: async ({ where }) => rows.get(id(where.userId_key)) ?? null,
            updateMany: async ({ where, data }) => (Object.assign(rows.get(id(where)), data), { count: 1 }),
            deleteMany: async ({ where }) => ({ count: rows.delete(id(where)) ? 1 : 0 }),
        },
    };
};

/** One request through the middleware; `save` is the controller. Resolves to what the app gets. */
const call = (middleware, { save, body = { title: 'Barista' }, key = KEY, userId = 'u1' }) =>
    new Promise((resolve) => {
        const headers = {};
        const res = {
            statusCode: 200,
            status: (code) => ((res.statusCode = code), res),
            set: (name, value) => ((headers[name] = value), res),
            json: (answer) => (resolve({ status: res.statusCode, body: answer, headers }), res),
        };
        const req = { method: 'POST', originalUrl: '/api/jobs', body, user: { id: userId }, get: () => key };
        middleware(req, res, (err) => (err ? resolve({ status: err.statusCode ?? 500, code: err.details?.code, err }) : save(res)));
    });

const saver = (delay = 0) => {
    const saves = [];
    const save = async (res) => {
        await new Promise((resolve) => setTimeout(resolve, delay));
        saves.push(1);
        res.status(201).json({ data: { id: saves.length } });
    };
    return { saves, save };
};

test('the same save twice: done once, and the repeat gets the first answer', async () => {
    const middleware = createIdempotent({ db: fakeDb() });
    const { saves, save } = saver();
    const first = await call(middleware, { save });
    const again = await call(middleware, { save });
    assert.equal(saves.length, 1);
    assert.deepEqual([again.status, again.body], [first.status, first.body]);
    assert.equal(again.headers['Idempotent-Replayed'], 'true');
});

test('a repeat while the first is still saving waits for its answer', async () => {
    const middleware = createIdempotent({ db: fakeDb(), pollMs: 5 });
    const { saves, save } = saver(60);
    const [first, again] = await Promise.all([call(middleware, { save }), call(middleware, { save })]);
    assert.equal(saves.length, 1);
    assert.deepEqual(again.body, first.body);
});

test('a first save that takes too long: the repeat is told to wait, never saved twice', async () => {
    const middleware = createIdempotent({ db: fakeDb(), waitMs: 20, pollMs: 5 });
    const { saves, save } = saver(120);
    const slow = call(middleware, { save });
    const again = await call(middleware, { save });
    assert.deepEqual([again.status, again.code], [409, 'SAVE_IN_PROGRESS']);
    await slow;
    assert.equal(saves.length, 1);
});

test('a refusal keeps nothing: the same form can try again, changed or not', async () => {
    const db = fakeDb();
    const middleware = createIdempotent({ db });
    const refused = await call(middleware, { save: (res) => res.status(409).json({ message: 'Overlaps' }) });
    assert.equal(refused.status, 409);
    assert.equal(db.rows.size, 0);
    const { saves, save } = saver();
    assert.equal((await call(middleware, { save, body: { title: 'Barista', allowOverlap: true } })).status, 201);
    assert.equal(saves.length, 1);
});

test('changed after a save that went through: says so instead of saving a second one', async () => {
    const middleware = createIdempotent({ db: fakeDb() });
    const { saves, save } = saver();
    await call(middleware, { save });
    const changed = await call(middleware, { save, body: { title: 'Manager' } });
    assert.deepEqual([changed.status, changed.code], [422, 'ALREADY_SAVED']);
    assert.equal(saves.length, 1);
});

test('keys belong to one person, and no key means no change', async () => {
    const middleware = createIdempotent({ db: fakeDb() });
    const { saves, save } = saver();
    await call(middleware, { save });
    await call(middleware, { save, userId: 'u2' });
    await call(middleware, { save, key: null });
    await call(middleware, { save, key: null });
    assert.equal(saves.length, 4);
    assert.equal((await call(middleware, { save, key: 'short' })).status, 400);
});

test('a save whose server died is let go after a minute', async () => {
    const db = fakeDb();
    db.rows.set(`u1:${KEY}`, { userId: 'u1', key: KEY, fingerprint: 'x', statusCode: null, createdAt: new Date(Date.now() - ABANDONED_MS - 1) });
    const { saves, save } = saver();
    assert.equal((await call(createIdempotent({ db }), { save })).status, 201);
    assert.equal(saves.length, 1);
});

test('before the migration (no table): saves work as before', async () => {
    const db = { idempotencyKey: { createMany: async () => { throw Object.assign(new Error('missing table'), { code: 'P2021' }); } } };
    const { saves, save } = saver();
    assert.equal((await call(createIdempotent({ db }), { save })).status, 201);
    assert.equal(saves.length, 1);
});

test('the purge removes what is over a day old', async () => {
    let asked;
    await purgeIdempotencyKeys({ idempotencyKey: { deleteMany: async ({ where }) => ((asked = where.createdAt.lt), { count: 3 }) } });
    assert.ok(Math.abs(Date.now() - asked.getTime() - 24 * 60 * 60 * 1000) < 1000);
});
