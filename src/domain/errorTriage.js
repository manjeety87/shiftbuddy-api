// Deciding whether an error is worth Mann's attention. Rules first — the free database
// blinking, Gemini or Resend being busy, a dropped connection — so the model (and its free
// quota) only sees what rules can't explain. The model's answer has a fixed shape.

const VERDICTS = ['bug', 'noise', 'watch'];
const CONFIDENCE = ['low', 'medium', 'high'];

const NOISE_RULES = [
    ['database unreachable', (e) => e.name === 'PrismaClientInitializationError' || /^P10(01|02|08|17)$/.test(e.code ?? '') || /can'?t reach database|database is unavailable|connection (terminated|refused)|server closed the connection/i.test(e.message)],
    ['network blip', (e) => /\b(ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EPIPE|socket hang up)\b/i.test(`${e.code ?? ''} ${e.message}`)],
    ['AI service busy', (e) => e.status === 429 || /(assistant|buddy) is busy|RESOURCE_EXHAUSTED|overloaded|high demand|quota/i.test(e.message)],
    ['email quota', (e) => /^(daily_quota_exceeded|monthly_quota_exceeded|rate_limit_exceeded)$/.test(e.code ?? '')],
    ['request cancelled', (e) => e.name === 'AbortError' || /operation was aborted|request aborted/i.test(e.message)],
    ['old page after a deploy', (e) => e.source === 'web' && (e.name === 'ChunkLoadError' || /loading (css )?chunk/i.test(e.message))],
    ['browser offline', (e) => e.source === 'web' && /failed to fetch|networkerror|load failed|network request failed/i.test(e.message)],
];

/** A verdict the rules can give without a model, or null. */
const ruleVerdict = (error) => {
    if (error.kind === 'notFound') return { verdict: 'watch', reason: 'A page that doesn’t exist was opened (a broken link if it repeats)' };
    const facts = { ...error, message: String(error.message ?? '') };
    for (const [reason, matches] of NOISE_RULES) if (matches(facts)) return { verdict: 'noise', reason: `Known noise: ${reason}` };
    return null;
};

/** What the agent reads about one kind of error. */
const triagePrompt = ({ group, samples, sourceContext }) => `You look after ShiftBuddy, a shift-scheduling app (Node/Express API with Prisma on a free Postgres, Next.js web app). One person builds and runs it. Decide whether this error needs him.

Verdicts:
- bug: our code is wrong, and changing it would stop this error. He gets an email.
- noise: outside our control or heals by itself (free hosting waking up, the database or an outside service blinking, a person's network, an old browser tab). Kept, no email.
- watch: can't tell yet. Kept, no email; looked at again if it keeps happening.
When unsure between bug and watch, choose watch. Never call something a bug only because it is an error.

ERROR
source: ${group.source} · kind: ${group.kind} · where: ${group.where}
${group.name}: ${group.message}
seen ${group.count} time(s), first ${new Date(group.firstSeen).toISOString()}, last ${new Date(group.lastSeen).toISOString()}${group.regression ? '\nIt had been marked resolved and happened again (a regression).' : ''}${group.hourCount >= 20 ? `\n${group.hourCount} times in the last hour.` : ''}

STACK (newest occurrence${samples[0]?.release ? `, release ${samples[0].release}` : ''})
${samples[0]?.stack || 'none'}

CODE AROUND THE FRAMES
${sourceContext || 'not available (web errors come from minified bundles)'}

Answer with JSON only: {"verdict":"bug|noise|watch","summary":"one short line a developer reads first","cause":"what goes wrong and why","fix":"the concrete change: file, function, what to do (empty for noise)","confidence":"low|medium|high"}`;

/** Gemini's structured-output schema for the answer. */
const TRIAGE_SCHEMA = {
    type: 'object',
    properties: {
        verdict: { type: 'string', enum: VERDICTS },
        summary: { type: 'string' },
        cause: { type: 'string' },
        fix: { type: 'string' },
        confidence: { type: 'string', enum: CONFIDENCE },
    },
    required: ['verdict', 'summary', 'cause', 'fix', 'confidence'],
};

/** The agent's answer, checked; null when it isn't one. */
const parseTriage = (text) => {
    try {
        const json = JSON.parse(String(text ?? '').replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''));
        if (!VERDICTS.includes(json.verdict) || typeof json.summary !== 'string' || !json.summary.trim()) return null;
        const line = (value, max) => String(value ?? '').trim().slice(0, max);
        return { verdict: json.verdict, summary: line(json.summary, 200), cause: line(json.cause, 1500), fix: line(json.fix, 2000), confidence: CONFIDENCE.includes(json.confidence) ? json.confidence : 'low' };
    } catch {
        return null;
    }
};

module.exports = { ruleVerdict, triagePrompt, parseTriage, TRIAGE_SCHEMA, VERDICTS };
