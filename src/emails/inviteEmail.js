const { DateTime } = require('luxon');
const { renderEmail } = require('./layout');
const { facts, note } = require('./blocks');
const { escapeHtml } = require('./escape');

const LENGTH = { week: '1 week', month: '1 month' };

/**
 * Who the invite talks to: an address that already has an account (verified or not) is
 * told to open the schedule (signing in, then verifying); only a new address is told to
 * create an account — registering an address in use would fail.
 */
const inviteAudience = (account) => (account ? 'account' : 'new');

/**
 * "Mann shared their schedule with you". Never any shift: the address was typed by the
 * owner, and a typo must not show a stranger when and where they work. The schedule is
 * seen in the app, by an account that proved it owns this address.
 */
const inviteEmail = async ({ ownerName, hasAccount, duration, expiresAt, email, webUrl }) => {
    // The day the share ends, in UTC: the reader's zone isn't known yet
    const until = expiresAt ? DateTime.fromJSDate(expiresAt, { zone: 'utc' }).toFormat('d LLL') : null;
    const lasts = until ? `${LENGTH[duration] ? `${LENGTH[duration]}, until` : 'Until'} ${until}` : `Until ${ownerName} stops sharing`;

    return {
        subject: `${ownerName} shared their schedule with you`,
        ...(await renderEmail({
            preheader: hasAccount ? `See ${ownerName}'s shifts in ShiftBuddy.` : 'Create a free account with this email to see it.',
            heading: `${ownerName} shared their schedule with you`,
            lede: hasAccount
                ? `You can see when ${ownerName} works, and you'll get an email when a shift changes.`
                : `Create a free ShiftBuddy account with this email address to see when ${ownerName} works.`,
            blocks: [
                facts([
                    ['Shared by', ownerName],
                    ['For', lasts],
                ]),
                ...(hasAccount ? [] : [note(`Use this address, <strong>${escapeHtml(email)}</strong>, so the schedule finds you.`)]),
            ],
            button: hasAccount
                ? { label: `View ${ownerName}'s schedule`, url: `${webUrl}/sharing` }
                : { label: 'Create your account', url: `${webUrl}/register?email=${encodeURIComponent(email)}` },
            footer: { text: `${hasAccount ? `${ownerName} shared with this email address on ShiftBuddy. ` : ''}Not you? Ignore this email: nothing is shared until someone signs in with it.` },
        })),
    };
};

module.exports = { inviteEmail, inviteAudience };
