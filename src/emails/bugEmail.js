const { DateTime } = require('luxon');
const { renderEmail } = require('./layout');
const { facts, paragraphs, codeBlock } = require('./blocks');
const { escapeHtml: e } = require('./escape');

const when = (date) => DateTime.fromJSDate(new Date(date), { zone: 'America/Toronto' }).toFormat('d LLL, h:mm a');

/**
 * To Mann: a real bug the triage agent found (or a spike it couldn't look at). What broke,
 * where, how often, and its suggested fix — marked as a suggestion, with its confidence.
 */
const bugEmail = async ({ group, webUrl }) => {
    const triage = group.triage;
    const summary = triage?.summary || `${group.name}: ${group.message}`.slice(0, 120);
    const subject = triage ? `Bug${group.regression ? ' (back again)' : ''}: ${summary}` : `Errors not looked at yet: ${summary}`;
    const stackTop = String(group.samples?.[0]?.stack ?? '').split('\n').slice(0, 8).join('\n');
    const lines = [];
    if (triage?.cause) lines.push(`<strong>What goes wrong:</strong> ${e(triage.cause)}`);
    if (triage?.fix) lines.push(`<strong>Suggested fix (${e(triage.confidence)} confidence):</strong> ${e(triage.fix)}`);
    if (!triage) lines.push(`It happened ${group.hourCount} times in the last hour and the triage agent couldn’t look at it (Gemini busy). Have a look yourself.`);

    return {
        subject,
        ...(await renderEmail({
            preheader: `${group.where} · ${group.count} time${group.count === 1 ? '' : 's'}`,
            heading: group.regression ? 'A bug you fixed is back' : 'Something in ShiftBuddy’s code broke',
            lede: summary,
            blocks: [
                facts([
                    ['Where', group.where],
                    ['Error', `${group.name}: ${group.message}`.slice(0, 160)],
                    ['How often', `${group.count} time${group.count === 1 ? '' : 's'}${group.hourCount > 1 ? ` (${group.hourCount} in the last hour)` : ''}`],
                    ['First seen', when(group.firstSeen)],
                    ['Last seen', when(group.lastSeen)],
                    ...(group.topFrame ? [['Code', group.topFrame]] : []),
                ]),
                paragraphs(lines),
                ...(stackTop ? [codeBlock(stackTop)] : []),
            ],
            button: { label: 'Open in ShiftBuddy', url: `${webUrl}/admin/errors/${group.id}` },
            footer: { text: 'You get this because ALERT_EMAIL is set on the ShiftBuddy API. At most 5 a day; the rest wait on the Errors page.' },
        })),
    };
};

module.exports = { bugEmail };
