/**
 * What a forwarded email is, before anything is saved. Pure: the AI reader is passed in.
 *
 *   { kind: 'gmailConfirm', code, url }   Gmail asking to confirm the forwarding address
 *   { kind: 'schedule', reader, periodStart?, periodEnd?, shifts }   wall-clock shifts
 *   { kind: 'ignore' }                    nothing to show (a newsletter, an empty email…)
 */

const { readDimensions, isDimensionsEmail } = require('./dimensions');
const { htmlToText, originalSender, plainSubject, addressOf } = require('./text');

/**
 * Gmail's "(#123456789) Gmail Forwarding Confirmation - Receive Mail from …" email.
 * Its link turns forwarding on; the code is what Gmail's settings page asks for instead.
 * Only the link to Google's own settings is kept, never any other address in the email.
 */
const gmailConfirmation = ({ from, subject, text }) => {
    if (addressOf(from) !== 'forwarding-noreply@google.com' || !/forwarding confirmation/i.test(subject ?? '')) return null;
    const code = /\(#(\d{6,12})\)/.exec(subject ?? '')?.[1] ?? /confirmation code:?\s*(\d{6,12})/i.exec(text ?? '')?.[1] ?? null;
    const url = (text ?? '').match(/https:\/\/(?:mail-settings\.google\.com|mail\.google\.com)\/mail\/[^\s<>"')]+/i)?.[0] ?? null;
    return code || url ? { code, url } : null;
};

/** Words that make an unknown sender's email worth the AI reader */
const LOOKS_LIKE_SCHEDULE = /\b(schedule|horaire|shift|quart|roster|rota)s?\b/i;

/**
 * @param email { from, subject, text, html }
 * @param readWithAi (text) => Promise<wall-clock shifts[]>; null when the AI reader may not be used now
 */
const readEmail = async (email, readWithAi) => {
    const text = email.text?.trim() ? email.text : htmlToText(email.html ?? '');
    const confirm = gmailConfirmation({ ...email, text: email.text ?? text });
    if (confirm) return { kind: 'gmailConfirm', ...confirm };

    const sender = originalSender({ from: email.from, text });
    const subject = plainSubject(email.subject);
    const known = isDimensionsEmail({ from: sender, subject });

    if (known) {
        const read = readDimensions(email);
        if (read?.shifts.length) return { kind: 'schedule', sender, subject, ...read };
    }
    if (readWithAi && (known || LOOKS_LIKE_SCHEDULE.test(`${subject}\n${text.slice(0, 4000)}`))) {
        const shifts = await readWithAi(text);
        if (shifts.length) return { kind: 'schedule', sender, subject, reader: 'ai', shifts };
    }
    // A schedule email we couldn't read is still worth a line, so the person knows it came
    if (known) return { kind: 'schedule', sender, subject, reader: 'none', shifts: [] };
    return { kind: 'ignore', sender, subject };
};

module.exports = { readEmail, gmailConfirmation };
