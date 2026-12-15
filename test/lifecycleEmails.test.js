const { test } = require('node:test');
const assert = require('node:assert/strict');
const mail = require('../src/emails/lifecycleEmails');
const { welcomeEmail } = require('../src/emails/accountEmails');

const web = 'https://app.example.com';
const stop = `${web}/api/emails/stop?token=t`;

test('confirm your email: why, and a button to Settings where the code is sent', async () => {
    const email = await mail.confirmEmail({ name: 'Priya', webUrl: web });
    assert.match(email.subject, /Confirm your email/);
    assert.match(email.html, /href="https:\/\/app\.example\.com\/settings"/);
});

test('welcome leads to one action: the first shift, typed or scanned', async () => {
    const email = await welcomeEmail({ name: 'Priya', webUrl: web });
    assert.match(email.text, /first shift/i);
    assert.match(email.text, /photo/i);
    assert.match(email.html, /href="https:\/\/app\.example\.com\/shifts"/);
});

test('getting started and the last nudge: one button, a stop link, and the last one says so', async () => {
    const first = await mail.getStarted({ name: 'Priya', webUrl: web, stopUrl: stop });
    assert.match(first.html, /href="https:\/\/app\.example\.com\/shifts"/);
    assert.match(first.text, /Stop these emails: https:\/\/app\.example\.com\/api\/emails\/stop\?token=t/);
    const last = await mail.lastNudge({ name: 'Priya', webUrl: web, stopUrl: stop });
    assert.match(last.text, /last/i);
});

test('week ahead: each day with its shift, the total, pay only when given, clashes only when any', async () => {
    const days = [
        { weekday: 'Mon', day: 15, month: 'Dec', time: '9 AM–5 PM', job: 'Boathouse', jobColor: '#5B8A9A' },
        { weekday: 'Wed', day: 17, month: 'Dec', time: '6–10 PM', job: '<b>Maple</b> Cafe', jobColor: '#C2410C' },
    ];
    const email = await mail.weekAhead({ rangeLabel: '15–21 December', days, totalMinutes: 720, pay: '$216.00', clashes: 1, webUrl: web, stopUrl: stop });
    assert.match(email.subject, /2 shifts/);
    assert.match(email.text, /Mon 15 Dec: 9 AM–5 PM \(Boathouse\)/);
    assert.match(email.text, /12 h/);
    assert.match(email.text, /\$216\.00/);
    assert.match(email.text, /1 clash/);
    assert.match(email.html, /&lt;b&gt;Maple&lt;\/b&gt; Cafe/);
    const plain = await mail.weekAhead({ rangeLabel: 'x', days: days.slice(0, 1), totalMinutes: 480, pay: null, clashes: 0, webUrl: web, stopUrl: stop });
    assert.doesNotMatch(plain.text, /pay|clash/i);
    assert.match(plain.subject, /1 shift/);
});

test('the question reads like a note, and asks for a reply', async () => {
    const email = await mail.question({ name: 'Priya', webUrl: web, stopUrl: stop });
    assert.match(email.text, /reply/i);
});

test('win-back says what is waiting; new sign-in names the device and what to do if it wasn’t them', async () => {
    const back = await mail.winBack({ name: 'Priya', shiftCount: 42, webUrl: web, stopUrl: stop });
    assert.match(back.text, /42 shifts/);
    const signIn = await mail.newSignIn({ device: 'Chrome on Windows', when: 'Dec 14, 2:05 PM', webUrl: web, stopUrl: stop });
    assert.match(signIn.subject, /New sign-in/);
    assert.match(signIn.text, /Chrome on Windows/);
    assert.match(signIn.text, /change your password/i);
    assert.match(signIn.html, /href="https:\/\/app\.example\.com\/settings"/);
});

test('no email sells anything (CASL: service messages only)', async () => {
    const all = [
        await mail.confirmEmail({ name: 'P', webUrl: web }),
        await mail.getStarted({ name: 'P', webUrl: web, stopUrl: stop }),
        await mail.lastNudge({ name: 'P', webUrl: web, stopUrl: stop }),
        await mail.question({ name: 'P', webUrl: web, stopUrl: stop }),
        await mail.winBack({ name: 'P', shiftCount: 3, webUrl: web, stopUrl: stop }),
    ];
    for (const email of all) assert.doesNotMatch(email.text, /upgrade|premium|discount|offer|% off|buy now/i);
});
