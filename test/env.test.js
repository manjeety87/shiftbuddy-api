const { test } = require('node:test');
const assert = require('node:assert/strict');
const { schema } = require('../src/config/envSchema');

const base = { DATABASE_URL: 'postgres://x', JWT_ACCESS_SECRET: 'a', JWT_REFRESH_SECRET: 'b' };

test('production needs WEB_APP_URL (email buttons and stop links); development defaults it', () => {
    assert.equal(schema.safeParse({ ...base, NODE_ENV: 'production' }).success, false);
    assert.equal(schema.safeParse({ ...base, NODE_ENV: 'production', WEB_APP_URL: 'https://app.shiftbuddy.ca/' }).data?.WEB_APP_URL, 'https://app.shiftbuddy.ca');
    assert.equal(schema.safeParse({ ...base, NODE_ENV: 'development' }).data?.WEB_APP_URL, 'http://localhost:3000');
});
