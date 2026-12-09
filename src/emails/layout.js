const mjml = require('mjml');
const { escapeHtml: e } = require('./escape');
const { COLORS, DARK, FONT } = require('./theme');

// Every ShiftBuddy email is this page: the brand, a heading, a line under it, the
// blocks, one button, a note, and why they got it. MJML turns it into the tables
// Gmail, Outlook and Apple Mail need, from phone width to desktop.

// Apple Mail and the iOS/macOS apps follow dark mode; Gmail keeps the light page
const darkCss = `
:root { color-scheme: light dark; supported-color-schemes: light dark; }
@media (prefers-color-scheme: dark) {
  .sb-page, .sb-page > div { background: ${DARK.page} !important; }
  .sb-card, .sb-card > table, .sb-card td { background: ${DARK.card} !important; }
  .sb-ink, .sb-ink div, .sb-ink span { color: ${DARK.ink} !important; }
  .sb-card td.sb-tile { background: ${DARK.page} !important; }
  .sb-soft, .sb-soft div, .sb-soft span, .sb-soft a { color: ${DARK.soft} !important; }
  .sb-brand div { color: ${DARK.sage} !important; }
  .sb-button a, .sb-button td { background: ${DARK.sage} !important; color: ${DARK.onSage} !important; }
}`;

/**
 * The email as HTML and plain text. `blocks` come from blocks.js; a block with
 * `afterButton` goes under the button. `strict` (tests) reports MJML's own errors.
 */
const renderEmail = async ({ preheader, heading, lede, blocks = [], button, footer, strict = false }) => {
    const before = blocks.filter((block) => !block.afterButton);
    const after = blocks.filter((block) => block.afterButton);

    const source = `<mjml>
  <mj-head>
    <mj-title>${e(heading)}</mj-title>
    <mj-preview>${e(preheader)}</mj-preview>
    <mj-attributes>
      <mj-all font-family="${FONT}" />
      <mj-text color="${COLORS.ink}" padding="0" />
    </mj-attributes>
    <mj-style>${darkCss}</mj-style>
  </mj-head>
  <mj-body background-color="${COLORS.page}" width="600px" css-class="sb-page">
    <mj-section padding="24px 12px 0">
      <mj-column background-color="${COLORS.card}" border-radius="12px" padding="26px 22px 22px" css-class="sb-card">
        <mj-text padding="0 0 18px" font-size="13px" font-weight="600" color="${COLORS.sage}" css-class="sb-brand">ShiftBuddy</mj-text>
        <mj-text padding="0 0 6px" font-size="22px" line-height="28px" font-weight="650" css-class="sb-ink">${e(heading)}</mj-text>
        ${lede ? `<mj-text padding="0 0 20px" font-size="15px" line-height="23px" color="${COLORS.soft}" css-class="sb-soft">${e(lede)}</mj-text>` : '<mj-spacer height="14px" />'}
        ${before.map((block) => block.mjml).join('\n')}
        ${button ? `<mj-button href="${e(button.url)}" align="left" background-color="${COLORS.sage}" color="${COLORS.onSage}" font-size="15px" font-weight="600" border-radius="10px" inner-padding="12px 20px" padding="6px 0 0" css-class="sb-button">${e(button.label)}</mj-button>` : ''}
        ${after.map((block) => block.mjml).join('\n')}
      </mj-column>
    </mj-section>
    <mj-section padding="14px 16px 28px">
      <mj-column>
        <mj-text font-size="12px" line-height="18px" color="${COLORS.soft}" css-class="sb-soft">${e(footer.text)}${
            footer.stopUrl ? ` <a href="${e(footer.stopUrl)}" style="color:${COLORS.soft};text-decoration:underline;">Stop these emails</a>` : ''
        }</mj-text>
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>`;

    const { html, errors } = await mjml(source, { validationLevel: strict ? 'strict' : 'soft', keepComments: false });

    const text = [
        heading,
        ...(lede ? ['', lede] : []),
        '',
        ...before.flatMap((block) => block.text),
        ...(button ? ['', `${button.label}: ${button.url}`] : []),
        ...after.flatMap((block) => ['', ...block.text]),
        '',
        '—',
        footer.text,
        ...(footer.stopUrl ? [`Stop these emails: ${footer.stopUrl}`] : []),
    ].join('\n');

    return { html, text, errors: errors.map((error) => error.formattedMessage ?? String(error)) };
};

module.exports = { renderEmail };
