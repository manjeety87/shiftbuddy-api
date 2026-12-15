const { renderEmail } = require('./layout');
const { codeTiles, paragraphs } = require('./blocks');

// The account's own emails — codes, notices, welcome — on the same template as the rest.
// Each returns { subject, html, text }; email.service sends them.

const NOT_YOU = 'If you didn’t ask for this, you can ignore this email.';

const codeEmail = async ({ subject, heading, lede, code }) => ({
    subject,
    ...(await renderEmail({ preheader: `Your code is ${code}`, heading, lede, blocks: [codeTiles(code)], footer: { text: NOT_YOU } })),
});

const verificationEmail = (code) =>
    codeEmail({ subject: 'Verify your ShiftBuddy email', heading: 'Confirm your email', lede: 'Enter this code in ShiftBuddy. It expires in 10 minutes.', code });

const resetEmail = (code) =>
    codeEmail({ subject: 'Your ShiftBuddy password reset code', heading: 'Reset your password', lede: 'Enter this code in ShiftBuddy to set a new password. It expires in 10 minutes.', code });

// The purge day is shown as a calendar day in UTC: the server may not know the reader's zone
const longDate = (date) => date.toLocaleDateString('en-CA', { dateStyle: 'long', timeZone: 'UTC' });

const deletionEmail = async (purgeDate) => ({
    subject: 'Your ShiftBuddy account will be deleted',
    ...(await renderEmail({
        preheader: `It will be erased on ${longDate(purgeDate)}. Sign in before then to keep it.`,
        heading: 'Your account is set to be deleted',
        blocks: [
            paragraphs([
                `You asked us to delete your ShiftBuddy account. It is signed out everywhere and hidden now, and it will be erased for good on <strong>${longDate(purgeDate)}</strong>, with your jobs, shifts, hours and shares.`,
                'Changed your mind? Sign in to ShiftBuddy before then and choose <strong>Restore account</strong>. Everything comes back as it was.',
                'If you didn’t ask for this, sign in and restore your account now, then change your password.',
            ]),
        ],
        footer: { text: 'You get this because of a change to your ShiftBuddy account.' },
    })),
});

const restoredEmail = async () => ({
    subject: 'Your ShiftBuddy account is back',
    ...(await renderEmail({
        preheader: 'Your account was restored and won’t be deleted.',
        heading: 'Welcome back',
        blocks: [paragraphs(['Your ShiftBuddy account was restored and won’t be deleted. Your jobs, shifts and hours are just as you left them.', 'If this wasn’t you, change your password right away.'])],
        footer: { text: 'You get this because of a change to your ShiftBuddy account.' },
    })),
});

const welcomeEmail = async ({ name, webUrl }) => ({
    subject: 'Welcome to ShiftBuddy',
    ...(await renderEmail({
        preheader: 'Add your first shift — or scan a photo of your schedule.',
        heading: `Welcome to ShiftBuddy, ${name}`,
        lede: 'Every shift from every job, in one calendar you can trust.',
        blocks: [
            paragraphs([
                'One thing to do first: <strong>add your first shift</strong>. Type it in, or scan a photo or screenshot of your schedule and ShiftBuddy reads the shifts for you.',
                'After that, your week, your hours and your clashes are in one place — on the web and on your phone.',
            ]),
        ],
        button: { label: 'Add your first shift', url: `${webUrl}/shifts` },
        footer: { text: 'You get this because you created a ShiftBuddy account.' },
    })),
});

module.exports = { verificationEmail, resetEmail, deletionEmail, restoredEmail, welcomeEmail };
