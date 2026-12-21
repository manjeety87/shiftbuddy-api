// The feature is on for this file only (each test file runs in its own process)
process.env.INBOUND_EMAIL_DOMAIN = 'shifts.example.test';
process.env.RESEND_WEBHOOK_SECRET = `whsec_${Buffer.from('a test signing secret, 32 bytes!').toString('base64')}`;

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { inspect } = require('node:util');
const prisma = require('../src/config/prisma');
const resendInbound = require('../src/services/resendInbound.service');
const emailImport = require('../src/services/emailImport.service');
const app = require('../src/app');

const html = fs.readFileSync(path.join(__dirname, 'fixtures/emails/dollarama-week.html'), 'utf8');
const TOKEN = 'abcdefghij234567abcd';
const USER = { id: '11111111-1111-4111-8111-111111111111', name: 'Alex Tester', timeZone: 'America/Toronto' };

// A stand-in database with just what the feature uses
let inboxes;
let imports;
const db = {
    mailInbox: {
        findUnique: async ({ where }) => inboxes.find((row) => row.userId === where.userId) ?? null,
        findFirst: async ({ where }) => {
            const row = inboxes.find((inbox) => where.token.in.includes(inbox.token));
            return row ? { ...row, user: USER } : null;
        },
        update: async ({ where, data }) => Object.assign(inboxes.find((row) => row.id === where.id), data),
        upsert: async ({ where, create, update }) => {
            const row = inboxes.find((inbox) => inbox.userId === where.userId);
            if (row) return Object.assign(row, update);
            inboxes.push({ id: crypto.randomUUID(), ...create });
            return inboxes.at(-1);
        },
    },
    emailImport: {
        findUnique: async ({ where }) => imports.find((row) => row.resendEmailId === where.resendEmailId) ?? null,
        findMany: async ({ where }) => imports.filter((row) => row.userId === where.userId && row.status === where.status),
        count: async ({ where }) => imports.filter((row) => row.userId === where.userId && (!where.reader || row.reader === where.reader) && row.receivedAt >= where.receivedAt.gte).length,
        create: async ({ data }) => {
            if (imports.some((row) => row.resendEmailId === data.resendEmailId)) throw Object.assign(new Error('unique'), { code: 'P2002' });
            imports.push({ id: crypto.randomUUID(), status: 'PENDING', ...data });
            return imports.at(-1);
        },
        updateMany: async ({ where, data }) => {
            const rows = imports.filter((row) => row.id === where.id && row.userId === where.userId);
            rows.forEach((row) => Object.assign(row, data));
            return { count: rows.length };
        },
    },
    job: { findMany: async () => [{ id: 'job-dollarama', companyName: 'Dollarama', title: 'Cashier', matchKeywords: null }] },
};
beforeEach(() => {
    inboxes = [{ id: 'inbox-1', userId: USER.id, token: TOKEN, confirmUrl: null, confirmCode: null, confirmAt: null, lastEmailAt: null }];
    imports = [];
});

const received = (overrides = {}) => ({ to: [`${TOKEN}@shifts.example.test`], from: 'Dollarama <Dimensions@dollarama.com>', subject: 'Dollarama : Your schedule - Votre horaire', text: null, html, ...overrides });
const receive = (email, options = {}) => emailImport.receiveEmail(options.id ?? 'email-1', { fetchEmail: async () => email, readWithAi: options.readWithAi ?? null, db, now: options.now });

test('a forwarded Dollarama email waits for review with its three shifts, the job suggested', async () => {
    assert.deepEqual(await receive(received()), { outcome: 'imported', shifts: 3 });
    assert.equal(imports[0].reader, 'dimensions');
    assert.equal(imports[0].fromAddress, 'dimensions@dollarama.com');
    assert.equal(imports[0].shifts[0].startTime, '2026-12-23T18:00:00.000Z');
    assert.ok(!('html' in imports[0]) && !('text' in imports[0]), 'the body is not stored');
    const status = await emailImport.getEmailImport(USER.id, { db });
    assert.equal(status.address, `${TOKEN}@shifts.example.test`);
    assert.equal(status.imports[0].shifts[0].suggestedJobId, 'job-dollarama');
});

test('the same email twice is one import; an address nobody has is quietly dropped', async () => {
    await receive(received());
    assert.deepEqual(await receive(received()), { outcome: 'duplicate' });
    assert.equal(imports.length, 1);
    assert.deepEqual(await receive(received({ to: ['zzzzzzzzzzzzzzzzzzzz@shifts.example.test'] }), { id: 'email-2' }), { outcome: 'unknown-address' });
    assert.deepEqual(await receive(received({ to: ['someone@elsewhere.test'] }), { id: 'email-3' }), { outcome: 'not-ours' });
});

test('Gmail’s forwarding confirmation is kept as its link and code, never as shifts', async () => {
    const confirm = received({
        from: 'Gmail Team <forwarding-noreply@google.com>',
        subject: '(#428391573) Gmail Forwarding Confirmation - Receive Mail from alex@gmail.com',
        html: null,
        text: 'alex@gmail.com has requested to automatically forward mail to your email address.\nConfirmation code: 428391573\nTo allow alex@gmail.com to automatically forward mail to your address, please click the link below to confirm the request:\nhttps://mail-settings.google.com/mail/vf-%5BANGjdJ8%5D-abc123\n',
    });
    assert.deepEqual(await receive(confirm), { outcome: 'gmail-confirmation' });
    assert.equal(inboxes[0].confirmCode, '428391573');
    assert.equal(inboxes[0].confirmUrl, 'https://mail-settings.google.com/mail/vf-%5BANGjdJ8%5D-abc123');
    assert.equal(imports.length, 0);
});

test('an unknown sender goes to the AI reader only when it looks like a schedule, within the daily cap', async () => {
    let asked = 0;
    const readWithAi = async () => {
        asked++;
        return [{ startTime: '2026-12-28T09:00', endTime: '2026-12-28T17:00', needsReview: false }];
    };
    assert.deepEqual(await receive(received({ from: 'deals@shop.test', subject: '50% off', html: '<p>Sale today</p>' }), { readWithAi }), { outcome: 'ignored' });
    assert.equal(asked, 0);
    assert.deepEqual(await receive(received({ from: 'manager@cafe.test', subject: 'Next week’s schedule', html: '<p>Mon 9-5</p>' }), { id: 'email-2', readWithAi }), { outcome: 'imported', shifts: 1 });
    assert.equal(imports[0].reader, 'ai');
    for (let i = 0; i < emailImport.AI_READS_PER_DAY; i++) imports.push({ userId: USER.id, reader: 'ai', receivedAt: new Date(), resendEmailId: `x${i}`, status: 'ADDED' });
    assert.deepEqual(await receive(received({ from: 'manager@cafe.test', subject: 'Schedule', html: '<p>Tue 9-5</p>' }), { id: 'email-3', readWithAi }), { outcome: 'ignored' });
    assert.equal(asked, 1, 'over the cap, the AI is not asked');
});

test('a Dollarama email the rules can’t read still shows up, with no shifts', async () => {
    assert.deepEqual(await receive(received({ html: '<p>Your schedule is attached.</p>' })), { outcome: 'imported', shifts: 0 });
    assert.equal(imports[0].reader, 'none');
});

test('30 emails a day per address, then nothing more is read', async () => {
    for (let i = 0; i < emailImport.EMAILS_PER_DAY; i++) imports.push({ userId: USER.id, reader: 'dimensions', receivedAt: new Date(), resendEmailId: `y${i}`, status: 'ADDED' });
    assert.deepEqual(await receive(received(), { id: 'email-9' }), { outcome: 'over-limit' });
});

test('a new address replaces the old and asks Gmail to confirm again; reviewing marks the import', async () => {
    inboxes[0].confirmCode = '1';
    await emailImport.ensureAddress(USER.id, { rotate: true, db });
    assert.notEqual(inboxes[0].token, TOKEN);
    assert.match(inboxes[0].token, /^[a-z2-7]{20}$/);
    assert.equal(inboxes[0].confirmCode, null);
    await receive(received({ to: [`${inboxes[0].token}@shifts.example.test`] }));
    await emailImport.setImportStatus(USER.id, imports[0].id, 'ADDED', { db });
    assert.equal((await emailImport.getEmailImport(USER.id, { db })).imports.length, 0);
    await assert.rejects(emailImport.setImportStatus(USER.id, crypto.randomUUID(), 'DISMISSED', { db }), /isn’t here/);
});

test('before the migration, the status says off instead of failing', async () => {
    const missing = async () => {
        throw Object.assign(new Error('table missing'), { code: 'P2021' });
    };
    const before = { ...db, mailInbox: { ...db.mailInbox, findUnique: missing }, emailImport: { ...db.emailImport, findMany: missing } };
    const status = await emailImport.getEmailImport(USER.id, { db: before });
    assert.equal(status.enabled, false);
    assert.equal(status.address, null);
    assert.deepEqual(status.imports, []);
});

// The webhook over HTTP, signed the way Resend (Svix) signs it
let server;
let url;
const captured = [];
const realConsoleError = console.error;
before(async () => {
    for (const [name, model] of Object.entries(db)) Object.defineProperty(prisma, name, { value: model, configurable: true });
    console.error = (...args) => captured.push(args.map((arg) => inspect(arg)).join(' '));
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    url = `http://localhost:${server.address().port}/api/inbound/resend`;
});
after(() => {
    console.error = realConsoleError;
    server.close();
});

const sign = (body, { secret = process.env.RESEND_WEBHOOK_SECRET, timestamp = Math.floor(Date.now() / 1000) } = {}) => {
    const id = `msg_${crypto.randomUUID()}`;
    const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
    const signature = crypto.createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
    return { 'svix-id': id, 'svix-timestamp': String(timestamp), 'svix-signature': `v1,${signature}`, 'content-type': 'application/json' };
};
const post = (body, headers) => fetch(url, { method: 'POST', headers, body });

test('webhook: a real signature is checked, a wrong or missing one is refused', async () => {
    const fetched = [];
    resendInbound.fetchEmail = async (id) => {
        fetched.push(id);
        return received();
    };
    const body = JSON.stringify({ type: 'email.received', created_at: new Date().toISOString(), data: { email_id: 'em_1' } });

    assert.equal((await post(body, { 'content-type': 'application/json' })).status, 401);
    assert.equal((await post(body, sign(body, { secret: `whsec_${Buffer.from('another secret, not the one!!!!!').toString('base64')}` }))).status, 401);
    assert.equal((await post(body.replace('em_1', 'em_2'), sign(body))).status, 401, 'a changed body fails its signature');
    assert.deepEqual(fetched, []);

    const ok = await post(body, sign(body));
    assert.equal(ok.status, 200);
    assert.deepEqual(fetched, ['em_1']);
    assert.equal(imports.length, 1);
    assert.equal((await post(body, sign(body))).status, 200, 'Resend retrying is fine');
    assert.equal(imports.length, 1);

    const other = JSON.stringify({ type: 'email.sent', data: { email_id: 'em_3' } });
    assert.equal((await post(other, sign(other))).status, 200);
    assert.deepEqual(fetched, ['em_1']);
    assert.ok(!captured.join('\n').includes('13:00-21:30'), 'the email’s body never reaches the logs');
});
