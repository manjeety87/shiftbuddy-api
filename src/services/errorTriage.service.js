const fs = require('node:fs');
const path = require('node:path');
const prisma = require('../config/prisma');
const { generateWithFallback } = require('../utils/gemini');
const { ruleVerdict, triagePrompt, parseTriage, TRIAGE_SCHEMA } = require('../domain/errorTriage');

// The triage agent: each new kind of error is looked at once — rules for known noise, the
// model for the rest — and a watched one again if it spikes. Runs inside the email jobs
// (every minute while the server is awake). A busy model ends the run: Gemini's free quota
// is the assistant's too.

const PER_RUN = 3;
const SPIKE = 20;
const CONTEXT_LINES = 12;
const REPO_ROOT = path.join(__dirname, '..', '..');

/** The code around up to 3 of our own frames in a stack, numbered; only files under src/. */
const sourceContext = (stack, root = REPO_ROOT) => {
    const parts = [];
    const seen = new Set();
    for (const match of String(stack ?? '').matchAll(/(src\/[\w./-]+\.[cm]?js):(\d+)/g)) {
        const relative = match[1].slice(match[1].lastIndexOf('src/'));
        const line = Number(match[2]);
        if (seen.has(relative) || parts.length >= 3) continue;
        seen.add(relative);
        const file = path.resolve(root, relative);
        if (!file.startsWith(path.join(root, 'src') + path.sep)) continue;
        let lines;
        try {
            lines = fs.readFileSync(file, 'utf8').split('\n');
        } catch {
            continue;
        }
        const from = Math.max(1, line - CONTEXT_LINES);
        const to = Math.min(lines.length, line + CONTEXT_LINES);
        const body = lines.slice(from - 1, to).map((text, index) => `${String(from + index).padStart(5)} | ${text}`).join('\n');
        parts.push(`${relative}:${line}\n${body}`);
    }
    return parts.join('\n\n');
};

/** One question to Gemini, answered as JSON text. */
const askGemini = async (prompt) => {
    const response = await generateWithFallback(
        { contents: prompt, config: { responseMimeType: 'application/json', responseSchema: TRIAGE_SCHEMA, temperature: 0.1 } },
        { label: 'Error triage', busyMessage: 'Error triage: every model is busy', failMessage: 'Error triage failed', secondPass: false, timeoutMs: 30000 }
    );
    return response.text;
};

/** Groups waiting for a look: never triaged, or watched and spiking (once per hour window). */
const waiting = async (db) => {
    const groups = await db.errorGroup.findMany({
        where: { status: 'open', OR: [{ verdict: null }, { verdict: 'watch', hourCount: { gte: SPIKE } }] },
        orderBy: { firstSeen: 'asc' },
        take: 20,
        include: { samples: { orderBy: { at: 'desc' }, take: 1 } },
    });
    return groups.filter((group) => group.verdict === null || !group.triagedAt || new Date(group.triagedAt) < new Date(group.hourStart)).slice(0, PER_RUN);
};

const triagePending = async ({ db = prisma, generate = askGemini, readSource = sourceContext, now = new Date() } = {}) => {
    let triaged = 0;
    for (const group of await waiting(db)) {
        const rule = group.verdict === null ? ruleVerdict({ source: group.source, kind: group.kind, name: group.name, message: group.message }) : null;
        let triage;
        if (rule) {
            triage = { verdict: rule.verdict, summary: rule.reason, cause: '', fix: '', confidence: 'high', by: 'rules' };
        } else {
            let answer;
            try {
                answer = await generate(triagePrompt({ group, samples: group.samples ?? [], sourceContext: readSource(group.samples?.[0]?.stack ?? '') }));
            } catch (err) {
                console.warn('Error triage waits for the next run:', err.message);
                break;
            }
            triage = parseTriage(answer) ?? { verdict: 'watch', summary: 'The agent’s answer couldn’t be read — look at it yourself', cause: '', fix: '', confidence: 'low' };
            triage.by = 'agent';
        }
        await db.errorGroup.update({ where: { id: group.id }, data: { verdict: triage.verdict, triage, triagedAt: now } });
        triaged++;
    }
    return { triaged };
};

module.exports = { triagePending, sourceContext };
