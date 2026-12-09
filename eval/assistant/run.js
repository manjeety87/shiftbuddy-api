#!/usr/bin/env node
// The assistant's eval: every golden case (cases.js) against the real model, graded by
// code. Uses the dev database with a throwaway @test.local account, deleted at the end.
//
//   npm run eval:assistant                       all cases, once, the configured models
//   npm run eval:assistant -- --repeat 3         each case 3 times (pass^3: right every time)
//   npm run eval:assistant -- --only edit        cases whose id contains "edit"
//   npm run eval:assistant -- --models gemini-3-flash-preview   one model, no fallback
//
// Prints a line per case and a summary by intent and language, and writes the full run
// to eval/results/ (not committed).

const args = process.argv.slice(2);
const option = (name, fallback) => {
    const index = args.indexOf(`--${name}`);
    return index >= 0 ? args[index + 1] : fallback;
};
const REPEAT = Number(option('repeat', 1));
const ONLY = option('only', '');
const MODELS = option('models', '');
// The free tier allows a handful of requests a minute per model: space the cases out,
// and wait out a "busy" once, so the score is about understanding, not quota
const PACE_MS = Number(option('pace', 4000));
const BUSY_WAIT_MS = 45000;
if (MODELS) process.env.GEMINI_MODELS = MODELS; // read once, when gemini.js loads

const fs = require('node:fs');
const path = require('node:path');
const { DateTime } = require('luxon');
const prisma = require('../../src/config/prisma');
const { respond } = require('../../src/services/assistant.service');
const { languageOf } = require('../../src/domain/assistant');

const ZONE = 'America/Toronto';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Each run its own account: two runs at once must not delete each other's
const EMAIL = `eval-assistant-${Date.now()}@test.local`;
const today = DateTime.now().setZone(ZONE).startOf('day');
const d = (offset) => today.plus({ days: offset }).toFormat('d LLL');
const at = (offset, time) => {
    const [hour, minute] = time.split(':').map(Number);
    return today.plus({ days: offset }).set({ hour, minute }).toJSDate();
};

/** The account every case starts from: two jobs and shifts the cases point at. */
const seed = async () => {
    await prisma.user.deleteMany({ where: { email: EMAIL } });
    const user = await prisma.user.create({ data: { name: 'Eval Tester', email: EMAIL, password: 'not-used', isEmailVerified: true, timeZone: ZONE, welcomedAt: new Date(), features: { timesheet: true, pay: true } } });
    const job = (companyName, title, color, hourlyRate) => prisma.job.create({ data: { userId: user.id, companyName, title, color, hourlyRate } });
    const jobs = { boathouse: await job('Boathouse', 'Retail Sales Associate', '#5B8A9A', 18), cafe: await job('Maple Cafe', 'Barista', '#C2410C', 16.5) };
    const plan = {
        evening3: ['boathouse', 3, '18:00', 3, '21:00'],
        day4: ['boathouse', 4, '09:00', 4, '17:00'],
        morning8: ['boathouse', 8, '08:00', 8, '12:00'],
        evening8: ['cafe', 8, '18:00', 8, '22:00'],
        cafe10: ['cafe', 10, '10:00', 10, '16:00'],
        far30: ['cafe', 30, '09:00', 30, '17:00'],
        yesterday: ['boathouse', -1, '09:00', -1, '17:00'],
        past2: ['cafe', -2, '14:00', -2, '22:00'],
        past3: ['cafe', -3, '12:00', -3, '20:00'],
    };
    const shifts = {};
    for (const [key, [jobKey, startDay, start, endDay, end]] of Object.entries(plan)) {
        shifts[key] = await prisma.shift.create({ data: { userId: user.id, jobId: jobs[jobKey].id, startTime: at(startDay, start), endTime: at(endDay, end) } });
    }
    // Someone they already share with, for "stop sharing with Riya"
    const share = await prisma.shareGrant.create({ data: { ownerId: user.id, inviteEmail: 'riya.sharma@example.com', expiresAt: null, notifiedSnapshot: {}, notifiedAt: new Date() } });
    return { user, jobs, shifts, share };
};

/** Grades one reply: the list of what was wrong (empty: passed). */
const grade = (expect, result, fx) => {
    const wrong = [];
    const card = result.pending;
    if (expect.card) {
        const [type, check] = expect.card;
        if (!card) wrong.push(`no card (said: "${result.reply.slice(0, 90)}")`);
        else if (![type].flat().includes(card.type)) wrong.push(`a ${card.type} card, not ${type}`);
        else {
            const verdict = check(card, fx);
            if (verdict !== true) wrong.push(String(verdict));
        }
    }
    if (expect.noCard && card) wrong.push(`proposed a ${card.type} card`);
    if (expect.action && !result.actions.some((action) => Object.entries(expect.action).every(([key, value]) => action[key] === value))) {
        wrong.push(`actions ${JSON.stringify(result.actions)}`);
    }
    if (expect.lang) {
        const lang = languageOf(result.reply);
        if (lang !== expect.lang) wrong.push(`replied in ${lang}: "${result.reply.slice(0, 90)}"`);
        if (expect.lang === 'hinglish' && (!result.speech || languageOf(result.speech) !== 'hindi')) wrong.push('no Devanagari voice copy');
    }
    if (result.saved) wrong.push('saved something without a yes');
    return wrong;
};

const main = async () => {
    const fx = await seed();
    const cases = require('./cases')({ d, at }).filter((item) => item.id.includes(ONLY));
    const runs = [];
    console.log(`${cases.length} cases × ${REPEAT}, today ${today.toISODate()} (${ZONE})${MODELS ? `, models ${MODELS}` : ''}\n`);

    for (const item of cases) {
        const attempts = [];
        for (let round = 0; round < REPEAT; round++) {
            const started = Date.now();
            let wrong;
            let result = null;
            const ask = () => respond(fx.user.id, { message: item.message, history: [], pending: null, page: 'home', timeZone: ZONE });
            try {
                result = await ask().catch(async (err) => {
                    if (!/busy/i.test(err.message)) throw err;
                    await sleep(BUSY_WAIT_MS);
                    return ask();
                });
                wrong = grade(item.expect, result, fx);
            } catch (err) {
                wrong = [`error: ${err.message}`];
            }
            await sleep(PACE_MS);
            attempts.push({ ok: wrong.length === 0, wrong, ms: Date.now() - started, reply: result?.reply, card: result?.pending?.type ?? null });
        }
        const passed = attempts.filter((attempt) => attempt.ok).length;
        const mark = passed === REPEAT ? '✓' : passed === 0 ? '✗' : '~';
        const slowest = Math.max(...attempts.map((attempt) => attempt.ms));
        console.log(`${mark} ${item.id.padEnd(30)} ${passed}/${REPEAT}  ${(slowest / 1000).toFixed(1)}s${passed < REPEAT ? `  — ${attempts.find((attempt) => !attempt.ok).wrong.join('; ')}` : ''}`);
        runs.push({ ...item, expect: undefined, attempts, passed });
    }

    // By intent and language: pass^k (every attempt right) is the number that counts
    const summary = (key) => {
        const groups = {};
        for (const run of runs) {
            const group = (groups[run[key]] ??= { cases: 0, always: 0, attempts: 0, right: 0 });
            group.cases++;
            group.always += run.passed === REPEAT ? 1 : 0;
            group.attempts += REPEAT;
            group.right += run.passed;
        }
        return groups;
    };
    const total = runs.filter((run) => run.passed === REPEAT).length;
    console.log(`\nRight every time: ${total}/${runs.length} (${Math.round((100 * total) / runs.length)}%)`);
    for (const key of ['intent', 'lang']) {
        console.log(`\nBy ${key}:`);
        for (const [name, group] of Object.entries(summary(key))) console.log(`  ${name.padEnd(10)} ${group.always}/${group.cases} every time, ${group.right}/${group.attempts} attempts`);
    }
    const ms = runs.flatMap((run) => run.attempts.map((attempt) => attempt.ms)).sort((a, b) => a - b);
    console.log(`\nLatency: median ${(ms[Math.floor(ms.length / 2)] / 1000).toFixed(1)}s, slowest ${(ms.at(-1) / 1000).toFixed(1)}s`);

    const dir = path.join(__dirname, '..', 'results');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `assistant-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify({ today: today.toISODate(), repeat: REPEAT, models: MODELS || 'configured', total, runs }, null, 2));
    console.log(`Full run: ${path.relative(process.cwd(), file)}`);
};

main()
    .catch((err) => {
        console.error(err);
        process.exitCode = 1;
    })
    .finally(async () => {
        await prisma.user.deleteMany({ where: { email: EMAIL } }).catch(() => undefined);
        await prisma.$disconnect();
    });
