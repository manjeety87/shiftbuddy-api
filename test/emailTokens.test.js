const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stopToken, readStopToken, tickAllowed } = require('../src/utils/emailTokens');

const SECRET = 'a-test-secret-that-is-long-enough-123';

test('stop token round-trips and rejects tampering', () => {
    const token = stopToken('user-1', 'weekReminder', SECRET);
    assert.deepEqual(readStopToken(token, SECRET), { userId: 'user-1', feature: 'weekReminder' });
    const flipped = token.slice(0, -1) + (token.at(-1) === 'A' ? 'B' : 'A');
    assert.equal(readStopToken(flipped, SECRET), null);
    assert.equal(readStopToken(token, 'another-secret-that-is-long-enough-1'), null);
    assert.equal(readStopToken('garbage', SECRET), null);
    // Only the two email switches, never another feature
    assert.equal(readStopToken(stopToken('user-1', 'timesheet', SECRET), SECRET), null);
});

test('tickAllowed is false without a secret and for a wrong one', () => {
    assert.equal(tickAllowed('anything', undefined), false);
    assert.equal(tickAllowed(undefined, SECRET), false);
    assert.equal(tickAllowed('wrong', SECRET), false);
    assert.equal(tickAllowed(SECRET, SECRET), true);
});

test('the stop link shows a page with a Stop button and changes nothing on GET; a bad link says so', async () => {
    const app = require('../src/app');
    const env = require('../src/config/env');
    const server = app.listen(0);
    try {
        const base = `http://127.0.0.1:${server.address().port}/api/emails/stop`;
        const good = await fetch(`${base}?token=${stopToken('user-1', 'shareChangeEmails', env.JWT_ACCESS_SECRET)}`);
        assert.equal(good.status, 200);
        const page = await good.text();
        assert.match(page, /emails when a shared schedule changes/);
        assert.match(page, /<form method="post"[^>]*>[\s\S]*<button[^>]*>Stop these emails<\/button>/);
        const bad = await fetch(`${base}?token=nope`);
        assert.equal(bad.status, 400);
        assert.match(await bad.text(), /This link isn’t valid/);
        const tick = await fetch(`http://127.0.0.1:${server.address().port}/api/internal/tick`, { method: 'POST' });
        assert.equal(tick.status, 404);
    } finally {
        server.close();
        await require('../src/config/prisma').$disconnect();
    }
});
