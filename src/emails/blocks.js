const { escapeHtml: e, htmlToText } = require('./escape');
const { COLORS } = require('./theme');

// The pieces an email is built from. Each returns its MJML (for the HTML part) and its
// lines (for the plain-text part), so the two always say the same thing.

const KIND_TEXT = { changed: 'New time', added: 'Added', removed: 'Removed', missed: 'Not working this shift' };
const KIND_COLOR = { changed: COLORS.soft, added: COLORS.sage, removed: COLORS.danger, missed: COLORS.soft };

const tile = (day, borderColor, dashed = false) =>
    // Dashed (empty-week) tiles share the row's width: seven fixed tiles don't fit a phone
    `<td class="sb-tile" style="${dashed ? '' : 'width:52px;'}padding:7px 0 8px;text-align:center;background:${dashed ? 'transparent' : COLORS.page};border-radius:10px;${
        dashed ? `border:1.5px dashed ${COLORS.line};` : `border-left:4px solid ${e(borderColor)};`
    }">` +
    `<div class="sb-soft" style="font-size:12px;line-height:16px;color:${COLORS.soft};">${e(day.weekday)}</div>` +
    `<div class="sb-ink" style="font-size:${dashed ? 17 : 22}px;line-height:${dashed ? 21 : 25}px;font-weight:600;color:${dashed ? COLORS.soft : COLORS.ink};">${e(day.day)}</div>` +
    (day.month ? `<div class="sb-soft" style="font-size:11px;line-height:14px;color:${COLORS.soft};">${e(day.month)}</div>` : '') +
    '</td>';

/** One row per changed shift: a date tile edged in the job's colour, then what happened. */
const changeRows = (days) => {
    const rows = days.map((day, index) => {
        const struck = day.kind === 'removed' || day.kind === 'missed';
        const time = struck
            ? `<span style="text-decoration:line-through;color:${COLORS.soft};font-weight:400;">${e(day.time)}</span>`
            : `${day.was ? `<span style="text-decoration:line-through;color:${COLORS.soft};font-weight:400;">${e(day.was)}</span>&nbsp; ` : ''}${e(day.time)}`;
        const divider = index > 0 ? `border-top:1px solid ${COLORS.line};` : '';
        return (
            `<tr><td style="padding:${index > 0 ? 14 : 0}px 0 14px;${divider}"><table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;"><tr>` +
            tile(day, day.jobColor) +
            `<td style="padding-left:14px;vertical-align:top;">` +
            `<div style="font-size:12px;line-height:16px;font-weight:600;color:${KIND_COLOR[day.kind]};padding-top:2px;">${KIND_TEXT[day.kind]}</div>` +
            `<div class="sb-ink" style="font-size:16px;line-height:22px;font-weight:600;color:${COLORS.ink};font-variant-numeric:tabular-nums;">${time}</div>` +
            `<div class="sb-soft" style="font-size:13px;line-height:18px;color:${COLORS.soft};padding-top:2px;"><span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:${e(day.jobColor)};margin-right:6px;"></span>${e(day.job)}</div>` +
            '</td></tr></table></td></tr>'
        );
    });
    const text = days.map((day) => {
        const when = `${day.weekday} ${day.day} ${day.month}`;
        if (day.kind === 'changed') return `${when}: ${day.was ? `${day.was} → ` : ''}${day.time} (${day.job})`;
        return `${when}: ${KIND_TEXT[day.kind].toLowerCase()}, ${day.time} (${day.job})`;
    });
    return { mjml: `<mj-table padding="0 0 4px" cellpadding="0">${rows.join('')}</mj-table>`, text };
};

/** A week's shifts: a date tile edged in the job's colour, the time, the job. */
const shiftRows = (days) => {
    const rows = days.map((day, index) => {
        const divider = index > 0 ? `border-top:1px solid ${COLORS.line};` : '';
        return (
            `<tr><td style="padding:${index > 0 ? 12 : 0}px 0 12px;${divider}"><table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;"><tr>` +
            tile(day, day.jobColor) +
            `<td style="padding-left:14px;vertical-align:middle;">` +
            `<div class="sb-ink" style="font-size:16px;line-height:22px;font-weight:600;color:${COLORS.ink};font-variant-numeric:tabular-nums;">${e(day.time)}</div>` +
            `<div class="sb-soft" style="font-size:13px;line-height:18px;color:${COLORS.soft};padding-top:2px;"><span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:${e(day.jobColor)};margin-right:6px;"></span>${e(day.job)}</div>` +
            '</td></tr></table></td></tr>'
        );
    });
    return { mjml: `<mj-table padding="0 0 16px" cellpadding="0">${rows.join('')}</mj-table>`, text: days.map((day) => `${day.weekday} ${day.day} ${day.month}: ${day.time} (${day.job})`) };
};

/** Label on the left, value on the right ("Shared by — Mann"). */
const facts = (rows) => ({
    mjml:
        `<mj-table padding="0 0 18px" cellpadding="0">` +
        rows
            .map(
                ([label, value], index) =>
                    `<tr><td class="sb-soft" style="padding:10px 0;font-size:14px;color:${COLORS.soft};border-bottom:1px solid ${COLORS.line};${index === 0 ? `border-top:1px solid ${COLORS.line};` : ''}">${e(label)}</td>` +
                    `<td class="sb-ink" style="padding:10px 0;font-size:14px;font-weight:600;text-align:right;color:${COLORS.ink};border-bottom:1px solid ${COLORS.line};${index === 0 ? `border-top:1px solid ${COLORS.line};` : ''}">${e(value)}</td></tr>`
            )
            .join('') +
        '</mj-table>',
    text: rows.map(([label, value]) => `${label}: ${value}`),
});

/** Next week as seven empty, dashed day tiles. */
const emptyWeek = (days) => ({
    mjml:
        `<mj-table padding="0 0 20px" cellpadding="0" table-layout="fixed"><tr>` +
        // No month line: the sentence above names the week, and a month doesn't fit a narrow tile
        days.map((day, index) => tile({ ...day, month: null }, null, true) + (index < days.length - 1 ? '<td style="width:6px;"></td>' : '')).join('') +
        '</tr></mj-table>',
    text: [`Nothing yet for ${days.map((day) => `${day.weekday} ${day.day}`).join(', ')}.`],
});

/** A one-time code, one digit per tile, easy to read off a phone. */
const codeTiles = (code) => ({
    mjml:
        `<mj-table padding="4px 0 18px" cellpadding="0" width="auto"><tr>` +
        [...String(code)]
            .map((digit, index) => `<td class="sb-tile sb-ink" style="width:40px;height:52px;text-align:center;font-size:26px;font-weight:650;color:${COLORS.ink};background:${COLORS.page};border-radius:10px;">${e(digit)}</td>${index < 5 ? '<td style="width:6px;"></td>' : ''}`)
            .join('') +
        '</tr></mj-table>',
    text: [`Your code: ${code}`],
});

/** Paragraphs of our own copy (may hold <strong>); never pass a person's words here unescaped. */
const paragraphs = (texts) => ({
    mjml: texts.map((html) => `<mj-text padding="0 0 14px" font-size="15px" line-height="23px" css-class="sb-ink">${html}</mj-text>`).join(''),
    text: texts.map(htmlToText),
});

/** A small grey line under the button: a tip or a detail. */
const note = (html) => ({
    mjml: `<mj-text padding="14px 0 0" font-size="13px" line-height="20px" color="${COLORS.soft}" css-class="sb-soft">${html}</mj-text>`,
    text: [htmlToText(html)],
    afterButton: true,
});

/** A few lines of code or a stack, monospace, escaped, scrolling sideways on a phone. */
const codeBlock = (text) => ({
    mjml: `<mj-text padding="0 0 18px" css-class="sb-ink"><div class="sb-tile" style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:18px;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;background:${COLORS.page};border-radius:10px;padding:12px;color:${COLORS.ink};">${e(text)}</div></mj-text>`,
    text: [text],
});

module.exports = { changeRows, shiftRows, facts, emptyWeek, codeTiles, paragraphs, note, codeBlock };
