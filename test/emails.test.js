const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderEmail } = require('../src/emails/layout');
const { changeRows, codeTiles, facts } = require('../src/emails/blocks');
const { escapeHtml } = require('../src/emails/escape');

const thursday = { weekday: 'Thu', day: 11, month: 'Dec', jobColor: '#5B8A9A', kind: 'changed', time: '5:30–9 PM', was: '6–9 PM', job: 'Boathouse' };

test('renders a change email with tiles, struck old time and the button', async () => {
    const { html, text } = await renderEmail({
        preheader: 'Thu 11 Dec: new time',
        heading: "Mann's schedule changed",
        lede: '1 shift on Thursday.',
        blocks: [changeRows([thursday])],
        button: { label: "View Mann's schedule", url: 'https://app.example.com/sharing' },
        footer: { text: 'You get this because Mann shares their schedule with you on ShiftBuddy.' },
    });
    assert.match(html, /5:30–9 PM/);
    assert.match(html, /line-through[^>]*>6–9 PM/);
    assert.match(html, /href="https:\/\/app\.example\.com\/sharing"/);
    assert.match(html, /#5B8A9A/);
    assert.match(text, /Thu 11 Dec: 6–9 PM → 5:30–9 PM \(Boathouse\)/);
    assert.match(text, /View Mann's schedule: https:\/\/app\.example\.com\/sharing/);
});

test('escapes person-supplied text', async () => {
    assert.equal(escapeHtml('<script>&"\''), '&lt;script&gt;&amp;&quot;&#39;');
    const { html, text } = await renderEmail({
        preheader: 'x',
        heading: 'Owner <b>',
        blocks: [changeRows([{ ...thursday, job: '<script>alert(1)</script> & Co' }])],
        footer: { text: 'f' },
    });
    assert.ok(!html.includes('<script>'));
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; Co/);
    assert.match(html, /Owner &lt;b&gt;/);
    assert.match(text, /<script>alert\(1\)<\/script> & Co/); // plain text is shown as text, never parsed
});

test('MJML compiles without errors', async () => {
    const { errors } = await renderEmail({
        preheader: 'p',
        heading: 'h',
        lede: 'l',
        blocks: [changeRows([thursday, { ...thursday, kind: 'added', was: undefined }]), facts([['Shared by', 'Mann']]), codeTiles('482913')],
        button: { label: 'Go', url: 'https://x.example' },
        footer: { text: 'f', stopUrl: 'https://x.example/stop' },
        strict: true,
    });
    assert.deepEqual(errors, []);
});

test('code tiles show six digits', async () => {
    const { html, text } = await renderEmail({ preheader: 'p', heading: 'Confirm your email', blocks: [codeTiles('482913')], footer: { text: 'f' } });
    for (const digit of '482913') assert.match(html, new RegExp(`>\\s*${digit}\\s*<`));
    assert.match(text, /482913/);
});

test('footer has the stop link when given', async () => {
    const { html, text } = await renderEmail({ preheader: 'p', heading: 'h', blocks: [], footer: { text: 'Why you got this.', stopUrl: 'https://api.example.com/emails/stop?token=abc' } });
    assert.match(html, /href="https:\/\/api\.example\.com\/emails\/stop\?token=abc"[^>]*>\s*Stop these emails/);
    assert.match(text, /Stop these emails: https:\/\/api\.example\.com\/emails\/stop\?token=abc/);
});

test('no quote inside a style attribute cuts the email short (the font list)', async () => {
    const { html } = await renderEmail({ preheader: 'p', heading: 'Heading here', blocks: [], button: { label: 'Go', url: 'https://x.example' }, footer: { text: 'f' } });
    // Every style="…" must close on its own semicolon-separated values, never on a quote inside a font name
    assert.ok(!/style="[^"]*font-family:[^";]*"[A-Za-z]/.test(html), 'a double-quoted font name ends a style attribute early');
});

const { mayEmail } = require('../src/emails/policy');
const { verificationEmail, resetEmail, deletionEmail, restoredEmail, welcomeEmail } = require('../src/emails/accountEmails');

test('mayEmail: production sends, dev only to the allowlist, reserved domains never', () => {
    const prod = { isProduction: true, EMAIL_ALLOWLIST: [] };
    const dev = { isProduction: false, EMAIL_ALLOWLIST: ['mann@example.com'] };
    assert.equal(mayEmail('someone@gmail.com', prod), true);
    assert.equal(mayEmail('tester@test.local', prod), false);
    assert.equal(mayEmail('someone@gmail.com', dev), false);
    assert.equal(mayEmail('Mann@Example.com', dev), true);
});

test('verification email shows the code in tiles and the 10-minute expiry', async () => {
    const { subject, html, text } = await verificationEmail('482913');
    assert.equal(subject, 'Verify your ShiftBuddy email');
    for (const digit of '482913') assert.match(html, new RegExp(`>\\s*${digit}\\s*<`));
    assert.match(text, /482913/);
    assert.match(text, /10 minutes/);
});

test('every account email renders on the template', async () => {
    for (const email of [await resetEmail('123456'), await deletionEmail(new Date('2027-01-08T00:00:00Z')), await restoredEmail()]) {
        assert.match(email.html, /ShiftBuddy/);
        assert.ok(email.subject && email.text);
    }
    assert.match((await deletionEmail(new Date('2027-01-08T00:00:00Z'))).text, /January 8, 2027/);
});

test('welcome email names the person and links to WEB_APP_URL/shifts (its one action: the first shift)', async () => {
    const { subject, html, text } = await welcomeEmail({ name: 'Mann <3', webUrl: 'https://app.example.com' });
    assert.match(subject, /Welcome to ShiftBuddy/);
    assert.match(html, /Mann &lt;3/);
    assert.match(html, /href="https:\/\/app\.example\.com\/shifts"/);
    assert.match(text, /https:\/\/app\.example\.com\/shifts/);
});

test('dark mode keeps the tiles filled and the grey text readable', async () => {
    const { html } = await renderEmail({ preheader: 'p', heading: 'h', lede: 'grey lede', blocks: [codeTiles('123456')], footer: { text: 'f', stopUrl: 'https://x/stop' } });
    assert.match(html, /\.sb-card td\.sb-tile\s*\{[^}]*background:\s*#1d1c19/);
    assert.match(html, /\.sb-soft[^{]*\{[^}]*color:\s*#a8a499/);
    assert.match(html, /class="[^"]*sb-soft[^"]*"[\s\S]*grey lede/);
});

test('plain text shows an address as typed, not as HTML codes', async () => {
    const { inviteEmail } = require('../src/emails/inviteEmail');
    const email = await inviteEmail({ ownerName: 'Riya', hasAccount: false, duration: 'week', expiresAt: null, email: "o'neil&co@example.com", webUrl: 'https://app.example.com' });
    assert.match(email.text, /Use this address, o'neil&co@example\.com, so/);
    assert.match(email.html, /o&#39;neil&amp;co@example\.com/);
});
