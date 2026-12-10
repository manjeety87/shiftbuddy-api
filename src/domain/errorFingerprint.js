const { createHash } = require('node:crypto');

// What makes errors safe to keep and groupable: secrets and personal details out, and the
// parts that change between occurrences (ids, numbers, names) folded so the same bug from
// many people lands in one group.

const SECRETS = [
    /eyJ[\w-]+\.[\w-]+\.[\w-]*/g, // JWTs
    /\b(Bearer|Basic)\s+[\w.~+/=-]+/gi,
    /\b(authorization|cookie|set-cookie|x-tick-secret)\b\s*[:=]\s*[^\s;,]+/gi,
    /\b(password|passwd|secret|token|apikey|api_key)\b\s*[:=]\s*[^\s;,&]+/gi,
    /[\w.+-]+@[\w-]+(\.[\w-]+)+/g, // email addresses
    /\b[a-f0-9]{32,}\b/gi, // long hex (keys, hashes)
    // Long base64/base64url tokens: letters, digits and upper case mixed, no slashes (a path isn't a key)
    /\b(?=[\w+-]*\d)(?=[\w+-]*[A-Z])(?=[\w+-]*[a-z])[\w+-]{40,}={0,2}/g,
];

/** The text with secrets and personal details replaced, cut to `max` characters. */
const scrub = (text, max = 4000) => {
    let clean = String(text ?? '');
    for (const pattern of SECRETS) clean = clean.replace(pattern, '[removed]');
    return clean.slice(0, max);
};

/** The message with what varies between occurrences folded into placeholders. */
const normalizeMessage = (message) =>
    String(message ?? '')
        .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>')
        .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
        .replace(/\b[0-9a-f]{16,}\b/gi, '<hex>')
        .replace(/(["'`])(?:(?!\1).){1,80}\1/g, '<text>')
        .replace(/\d+(\.\d+)?/g, '<n>')
        .slice(0, 300);

/** The first stack frame in our own code ("src/services/x.js:12", or a web chunk), else null. */
const topFrameOf = (stack) => {
    for (const line of String(stack ?? '').split('\n')) {
        if (line.includes('node_modules') || line.includes('node:internal')) continue;
        const ours = line.match(/(src\/[^\s():]+\.[cm]?js):(\d+)/) ?? line.match(/(_next\/static\/[^\s():]+\.js):(\d+)/);
        if (ours) {
            // Render deploys to …/src, so our files sit under …/src/src/: keep the last src/
            const path = ours[1].slice(ours[1].lastIndexOf('src/') === -1 ? 0 : ours[1].startsWith('_next') ? 0 : ours[1].lastIndexOf('src/'));
            return `${path}:${ours[2]}`;
        }
    }
    return null;
};

/** One kind of error: where it happened, what it is, and the code it came from. */
const fingerprintOf = ({ source, kind, name, message, topFrame, where }) =>
    createHash('sha256')
        .update([source, kind, name ?? '', normalizeMessage(message), topFrame ?? '', where ?? ''].join('|'))
        .digest('hex')
        .slice(0, 32);

module.exports = { scrub, normalizeMessage, topFrameOf, fingerprintOf };
