const { renderEmail } = require('./layout');
const { emptyWeek, note } = require('./blocks');

/** "14–20 December", or "28 December – 3 January" across months. */
const rangeText = (days) => {
    const first = days[0];
    const last = days[days.length - 1];
    return first.month === last.month ? `${first.day}–${last.day} ${last.month}` : `${first.day} ${first.month} – ${last.day} ${last.month}`;
};

/** "Next week is still empty": the seven days as dashed tiles, and a button to add shifts. */
const reminderEmail = async ({ range, webUrl, stopUrl }) => {
    const when = rangeText(range.days);
    return {
        subject: 'Next week is still empty',
        ...(await renderEmail({
            preheader: `No shifts for ${when} yet. Add them so your calendar stays right.`,
            heading: 'Next week is still empty',
            lede: `No shifts for ${when} yet. Got your schedule? Add it now so your calendar and pay stay right.`,
            blocks: [emptyWeek(range.days), note('Tip: a photo of the schedule works too. Open Scan in the app.')],
            button: { label: "Add next week's shifts", url: `${webUrl}/shifts` },
            footer: { text: 'You get this on Tuesday, and Wednesday if next week is still empty.', stopUrl },
        })),
    };
};

module.exports = { reminderEmail };
