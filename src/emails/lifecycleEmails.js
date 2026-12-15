const { renderEmail } = require('./layout');
const { paragraphs, shiftRows, facts, note } = require('./blocks');

// The lifecycle emails (docs/superpowers/specs/2026-12-14-lifecycle-emails-design.md). About
// the person's own account and schedule only — nothing sold (CASL: commercial content needs
// express consent). Every one with a switch has a stop link.

const hours = (minutes) => {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
};

const confirmEmail = async ({ name, webUrl }) => ({
    subject: 'Confirm your email to keep your ShiftBuddy account',
    ...(await renderEmail({
        preheader: 'One step left: confirm your email in Settings.',
        heading: `One step left, ${name}`,
        lede: 'Confirm your email so you can reset your password if you forget it, and so schedules shared with you reach you.',
        blocks: [paragraphs(['Open Settings and press <strong>Verify email</strong>: we’ll send a code to this address.'])],
        button: { label: 'Confirm my email', url: `${webUrl}/settings` },
        footer: { text: 'You get this because you created a ShiftBuddy account with this address. Didn’t? Ignore this email.' },
    })),
});

const getStarted = async ({ name, webUrl, stopUrl }) => ({
    subject: 'Your first shift takes 30 seconds',
    ...(await renderEmail({
        preheader: 'Type it in, or scan a photo of your schedule.',
        heading: `Your first shift takes 30 seconds, ${name}`,
        lede: 'Your calendar is empty. Two ways to fill it:',
        blocks: [
            paragraphs([
                '<strong>Type it:</strong> New shift, pick the day and the times. Add your job the first time.',
                '<strong>Scan it:</strong> a photo or screenshot of your schedule — ShiftBuddy reads every shift on it, you check and save.',
            ]),
        ],
        button: { label: 'Add your first shift', url: `${webUrl}/shifts` },
        footer: { text: 'You get this because you signed up for ShiftBuddy and haven’t added a shift yet.', stopUrl },
    })),
});

const lastNudge = async ({ name, webUrl, stopUrl }) => ({
    subject: 'Still want ShiftBuddy?',
    ...(await renderEmail({
        preheader: 'This is the last of these emails.',
        heading: `Still want ShiftBuddy, ${name}?`,
        lede: 'If your shifts are all over the place — two jobs, a paper schedule, a group chat — this is what it’s for. One shift is enough to start.',
        blocks: [note('This is the last of these emails. If ShiftBuddy isn’t for you, no hard feelings.')],
        button: { label: 'Add a shift', url: `${webUrl}/shifts` },
        footer: { text: 'You get this because you signed up for ShiftBuddy.', stopUrl },
    })),
});

const weekAhead = async ({ rangeLabel, days, totalMinutes, pay, clashes, webUrl, stopUrl }) => ({
    subject: `Your week ahead: ${days.length} shift${days.length === 1 ? '' : 's'}, ${hours(totalMinutes)}`,
    ...(await renderEmail({
        preheader: `${rangeLabel}: ${days.length} shift${days.length === 1 ? '' : 's'}, ${hours(totalMinutes)}${pay ? `, about ${pay}` : ''}.`,
        heading: 'Your week ahead',
        lede: rangeLabel,
        blocks: [
            shiftRows(days),
            facts([
                ['Shifts', String(days.length)],
                ['Hours', hours(totalMinutes)],
                ...(pay ? [['Estimated pay', pay]] : []),
                ...(clashes ? [['Clashes', `${clashes} clash${clashes === 1 ? '' : 'es'} — check them`]] : []),
            ]),
        ],
        button: { label: 'Open your week', url: `${webUrl}/home` },
        footer: { text: 'You get this on Sunday evening when next week has shifts.', stopUrl },
    })),
});

const question = async ({ name, webUrl, stopUrl }) => ({
    subject: 'How’s ShiftBuddy working for you?',
    ...(await renderEmail({
        preheader: 'Two weeks in — a quick question.',
        heading: `Hi ${name},`,
        lede: 'You’ve had your shifts in ShiftBuddy for two weeks. I build it, and I’d really like to know:',
        blocks: [
            paragraphs(['What’s the one thing that would make it more useful for you? Or the one thing that annoys you?', 'Just reply to this email — I read every answer. — Mann']),
        ],
        button: { label: 'Open ShiftBuddy', url: `${webUrl}/home` },
        footer: { text: 'You get this once, two weeks after your first shift.', stopUrl },
    })),
});

const winBack = async ({ name, shiftCount, webUrl, stopUrl }) => ({
    subject: 'Your schedule is still here',
    ...(await renderEmail({
        preheader: `${shiftCount} shifts, right where you left them.`,
        heading: `Your schedule is still here, ${name}`,
        lede: `It’s been a while. Your ${shiftCount} shift${shiftCount === 1 ? '' : 's'}, jobs and hours are right where you left them.`,
        blocks: [paragraphs(['New schedule? Scan a photo of it and it’s in, in a minute.'])],
        button: { label: 'Open ShiftBuddy', url: `${webUrl}/home` },
        footer: { text: 'You get this once after a quiet month.', stopUrl },
    })),
});

const newSignIn = async ({ device, when, webUrl, stopUrl }) => ({
    subject: `New sign-in to ShiftBuddy: ${device}`,
    ...(await renderEmail({
        preheader: `${device}, ${when}.`,
        heading: 'New sign-in to your account',
        lede: `Someone just signed in to your ShiftBuddy account on ${device}.`,
        blocks: [
            facts([
                ['Device', device],
                ['When', when],
            ]),
            paragraphs(['Was it you? Then there’s nothing to do.', '<strong>Wasn’t you?</strong> Open Settings, sign that device out and change your password — a new password signs every device out.']),
        ],
        button: { label: 'Check your devices', url: `${webUrl}/settings` },
        footer: { text: 'You get this when a new kind of device or browser signs in to your account.', stopUrl },
    })),
});

module.exports = { confirmEmail, getStarted, lastNudge, weekAhead, question, winBack, newSignIn, hours };
