const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { inspect } = require('node:util');
const prisma = require('../src/config/prisma');
const env = require('../src/config/env');
const errorLog = require('../src/services/errorLog.service');
const app = require('../src/app');

// The real route over HTTP, with the table replaced: one row per email and source
const rows = new Map();
let broken = false;
const table = {
    createMany: async ({ data, skipDuplicates }) => {
        if (broken) throw new Error('Invalid create() for ana@example.com');
        let count = 0;
        for (const row of data) {
            const key = `${row.email}|${row.source}`;
            if (rows.has(key)) {
                if (!skipDuplicates) throw Object.assign(new Error('duplicate'), { code: 'P2002' });
                continue;
            }
            rows.set(key, row);
            count++;
        }
        return { count };
    },
};

let server;
let url;
before(async () => {
    Object.defineProperty(prisma, 'waitlistEntry', { value: table, configurable: true });
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    url = `http://localhost:${server.address().port}/api/waitlist`;
});
after(() => server.close());
beforeEach(() => {
    rows.clear();
    broken = false;
});

const join = (body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('an address is kept, trimmed and in lower case', async () => {
    const response = await join({ email: '  Ana@Example.com ', source: 'teams' });
    assert.equal(response.status, 204);
    assert.equal(await response.text(), '');
    assert.deepEqual([...rows.values()], [{ email: 'ana@example.com', source: 'teams' }]);
});

test('joining twice answers the same and keeps one row; the other list is separate', async () => {
    assert.equal((await join({ email: 'ana@example.com', source: 'teams' })).status, 204);
    assert.equal((await join({ email: 'ANA@example.com', source: 'teams' })).status, 204);
    assert.equal(rows.size, 1);
    assert.equal((await join({ email: 'ana@example.com', source: 'mobile' })).status, 204);
    assert.equal(rows.size, 2);
});

test('a filled hidden field answers the same and keeps nothing', async () => {
    assert.equal((await join({ email: 'bot@example.com', source: 'teams', website: 'http://spam.example' })).status, 204);
    assert.equal(rows.size, 0);
    assert.equal((await join({ email: 'ana@example.com', source: 'teams', website: '' })).status, 204);
    assert.equal(rows.size, 1);
});

test('a bad or far too long address, or an unknown list, is refused', async () => {
    const long = `${'a'.repeat(64)}@${'b.'.repeat(100)}example.com`;
    for (const body of [{ source: 'teams' }, { email: 'ana', source: 'teams' }, { email: long, source: 'teams' }, { email: 'ana@example.com' }, { email: 'ana@example.com', source: 'other' }]) {
        assert.equal((await join(body)).status, 400, JSON.stringify(body).slice(0, 60));
    }
    assert.equal(rows.size, 0);
});

test('when saving fails, the address reaches neither the answer nor the error log', async (t) => {
    const kept = [];
    const printed = [];
    t.mock.method(errorLog, 'recordErrorAsync', (input) => kept.push(input));
    t.mock.method(console, 'error', (...parts) => printed.push(inspect(parts)));
    broken = true;
    const response = await join({ email: 'ana@example.com', source: 'teams' });
    assert.equal(response.status, 500);
    assert.doesNotMatch(await response.text(), /ana@/);
    assert.equal(kept.length, 1);
    assert.doesNotMatch(inspect(kept), /ana@/);
    assert.equal(printed.length, 1);
    assert.doesNotMatch(printed.join('\n'), /ana@/);
});

// Last: it uses up this address's allowance
test('too many from one address are stopped', async () => {
    const max = 60 * env.rateLimitScale;
    let last;
    for (let n = 0; n <= max; n++) last = await join({ email: 'not-an-email', source: 'teams' });
    assert.equal(last.status, 429);
    assert.equal(last.headers.get('ratelimit-limit'), String(max));
});
