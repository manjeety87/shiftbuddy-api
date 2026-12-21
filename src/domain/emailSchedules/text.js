/**
 * Plain text from an email, and who really sent it. Pure functions: no network.
 */

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };

/** HTML → text with a line break wherever the layout had one (cells, rows, paragraphs). */
const htmlToText = (html) =>
    String(html ?? '')
        .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|tr|td|th|li|h[1-6]|table)>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&(#?\w+);/g, (whole, name) => (ENTITIES[name] ?? (name.startsWith('#') ? String.fromCharCode(Number(name.slice(1))) : whole)))
        .replace(/[ \t\u00a0]+/g, ' ')
        .replace(/ *\n */g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

const ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

/** The bare address in "Dollarama <Dimensions@dollarama.com>", lower-cased. */
const addressOf = (value) => (String(value ?? '').match(ADDRESS)?.[0] ?? '').toLowerCase();

/**
 * Who wrote the schedule. A Gmail filter forwards the email as it was, so its From is
 * the employer; forwarding by hand wraps it, and the employer is the first "From:" line
 * of the "Forwarded message" block (Gmail, Outlook and Apple Mail all write one).
 */
const originalSender = ({ from, text }) => {
    const block = /(?:-{3,}\s*Forwarded message\s*-{3,}|Begin forwarded message:|-{3,}\s*Original Message\s*-{3,})([\s\S]{0,1500})/i.exec(text ?? '');
    const inner = block && /^\s*(?:From|De)\s*:\s*(.+)$/im.exec(block[1]);
    const forwarded = inner && addressOf(inner[1]);
    return forwarded || addressOf(from);
};

/** The subject without "Fwd:" / "TR:" prefixes. */
const plainSubject = (subject) => String(subject ?? '').replace(/^\s*((fwd?|tr|re)\s*:\s*)+/i, '').trim();

module.exports = { htmlToText, addressOf, originalSender, plainSubject };
