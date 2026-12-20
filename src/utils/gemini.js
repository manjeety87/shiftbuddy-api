const { GoogleGenAI } = require('@google/genai');
const { setTimeout: sleep } = require('timers/promises');
const ApiError = require('./ApiError');
const env = require('../config/env');

const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });

// Free-tier Gemini models get "high demand" 503s that come and go per model, so
// instead of waiting on one busy model we fall through to the next. Override
// the order with GEMINI_MODELS (comma-separated); GEMINI_MODEL still works for one.
const DEFAULT_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-flash-latest', 'gemini-3.1-flash-lite'];
const configuredModels = env.GEMINI_MODELS.length > 0 ? env.GEMINI_MODELS : [env.GEMINI_MODEL].filter(Boolean);
const GEMINI_MODELS = configuredModels.length > 0 ? configuredModels : DEFAULT_MODELS;
const BUSY_STATUS = new Set([429, 500, 503, 504]);
const GONE_STATUS = new Set([404]); // model retired for this key — just skip it
const SECOND_PASS_DELAY_MS = 3000;
const SECOND_PASS_MODELS = 2; // after a short pause, retry the best two once more
// With a deadline, a model isn't started with less than this left: it couldn't answer in time
const MIN_ATTEMPT_MS = 2000;

// A model that hangs (seen: 24 s, then 504) is as good as busy — and so is our own timeout
const isBusy = (err) => BUSY_STATUS.has(err.status) || /UNAVAILABLE|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED|high demand|overloaded|aborted|timed? ?out/i.test(err.message || '');

// Nobody is there to read this answer; 499 is the usual code for "the client closed the request"
const stopped = (label) => {
    console.info(`${label} stopped: the person left`);
    return new ApiError(499, 'Stopped');
};

/**
 * One Gemini call, trying each model in order: a busy or retired model moves on to
 * the next one instead of waiting. `label` names the caller in the logs; the
 * messages are what the user sees when every model is busy (or, `quotaMessage`, out
 * of quota for the day), or one fails outright.
 * `secondPass: false` skips the pause-and-retry and `timeoutMs` gives up on a slow
 * model early (a voice reply can't wait that long). `deadline` (a Date.now() time)
 * bounds all the models together: five models × the timeout would outlast the app's
 * own wait, and a reply that arrives after the app gave up is a save it never shows.
 * `signal` (utils/clientGone) stops it when the person left: no other model is asked.
 * Google still counts the call already on its way (the SDK: "a client-only operation").
 */
const generateWithFallback = async (request, { label, busyMessage, failMessage, quotaMessage = busyMessage, secondPass = true, timeoutMs, deadline, signal }, client = ai) => {
    const passes = secondPass ? [GEMINI_MODELS, GEMINI_MODELS.slice(0, SECOND_PASS_MODELS)] : [GEMINI_MODELS];
    let sawBusy = false;
    // Every model out of quota is a different message from "busy for a moment": waiting a minute won't help
    let onlyQuota = true;

    for (let pass = 0; pass < passes.length; pass++) {
        if (pass > 0) {
            if (!sawBusy) break; // nothing was merely busy — another pass won't help
            await sleep(SECOND_PASS_DELAY_MS, undefined, { signal }).catch(() => {}); // left meanwhile: caught below
        }
        for (const model of passes[pass]) {
            if (signal?.aborted) throw stopped(label);
            const left = deadline ? deadline - Date.now() : Infinity;
            if (left < MIN_ATTEMPT_MS) {
                sawBusy = true;
                onlyQuota = false;
                break;
            }
            try {
                // Our own signal, not httpOptions.timeout: Gemini refuses a deadline under 10 s
                const wait = Math.min(timeoutMs ?? Infinity, left);
                const signals = [signal, Number.isFinite(wait) && AbortSignal.timeout(wait)].filter(Boolean);
                const config = signals.length ? { ...request.config, abortSignal: AbortSignal.any(signals) } : request.config;
                const response = await client.models.generateContent({ ...request, config, model });
                if (model !== GEMINI_MODELS[0] || pass > 0) console.info(`${label} served by ${model}`);
                return response;
            } catch (err) {
                // Before isBusy, which reads "aborted" as our own timeout and would try the next model
                if (signal?.aborted) throw stopped(label);
                if (isBusy(err)) {
                    sawBusy = true;
                    if (!/quota/i.test(err.message || '')) onlyQuota = false;
                    console.warn(`${label} model ${model} busy (${err.status ?? 'n/a'}), trying the next one`);
                    continue;
                }
                if (GONE_STATUS.has(err.status)) {
                    console.warn(`${label} model ${model} not available for this key, skipping`);
                    continue;
                }
                console.error(`${label} model ${model} failed:`, err.message);
                throw new ApiError(502, failMessage);
            }
        }
    }
    throw new ApiError(503, sawBusy && onlyQuota ? quotaMessage : busyMessage);
};

/**
 * For work someone watches a spinner for and any model can do (reading a schedule): the
 * next model is asked when one refuses, or hasn't answered after `hedgeMs` — while the
 * slow one keeps going, because it may still be first. The first answer wins and stops
 * the rest. Measured 2026-12-19: the same photo took one model 6 s, then 34 s, then over
 * 60 s; cutting each off early would throw good answers away, waiting on one took 121 s.
 * When all have refused, the best two are asked once more after `pauseMs`. It all ends
 * at `deadlineMs`. Resolves to `{ response, model }`.
 */
const firstAnswer = (request, { label, busyMessage, failMessage, hedgeMs, deadlineMs, pauseMs = SECOND_PASS_DELAY_MS, signal }, client = ai) =>
    new Promise((resolve, reject) => {
        const queue = [...GEMINI_MODELS, ...GEMINI_MODELS.slice(0, SECOND_PASS_MODELS)];
        const others = new AbortController(); // stops every call still running once it's over
        const startedAt = Date.now();
        let asked = 0;
        let running = 0;
        let sawBusy = false;
        let done = false;
        let nextTimer;

        const finish = (settle, value) => {
            if (done) return;
            done = true;
            clearTimeout(nextTimer);
            clearTimeout(limit);
            signal?.removeEventListener('abort', leave);
            settle(value);
            others.abort();
        };
        const leave = () => finish(reject, stopped(label));
        const giveUp = () => finish(reject, new ApiError(503, busyMessage));
        const limit = setTimeout(() => {
            console.warn(`${label}: no model answered within ${deadlineMs} ms`);
            giveUp();
        }, deadlineMs);

        // The second round waits until every model has refused, then a moment more
        const moveOn = () => {
            if (done) return;
            clearTimeout(nextTimer);
            if (asked < queue.length && asked !== GEMINI_MODELS.length) return ask();
            if (running > 0) return;
            if (asked === queue.length || !sawBusy) return giveUp();
            nextTimer = setTimeout(ask, pauseMs);
        };
        const ask = async () => {
            const model = queue[asked++];
            running++;
            if (asked < queue.length && asked !== GEMINI_MODELS.length) nextTimer = setTimeout(moveOn, hedgeMs);
            try {
                const response = await client.models.generateContent({ ...request, model, config: { ...request.config, abortSignal: others.signal } });
                if (!done) console.info(`${label} served by ${model} after ${Date.now() - startedAt} ms (${asked} asked)`);
                finish(resolve, { response, model });
            } catch (err) {
                running--;
                if (done) return;
                if (isBusy(err)) {
                    sawBusy = true;
                    console.warn(`${label} model ${model} busy (${err.status ?? 'n/a'}), trying the next one`);
                } else if (GONE_STATUS.has(err.status)) {
                    console.warn(`${label} model ${model} not available for this key, skipping`);
                } else {
                    console.error(`${label} model ${model} failed:`, err.message);
                    return finish(reject, new ApiError(502, failMessage));
                }
                moveOn();
            }
        };

        if (signal?.aborted) return leave();
        signal?.addEventListener('abort', leave);
        ask();
    });

module.exports = { generateWithFallback, firstAnswer, ai };
