const fs = require('fs');
const path = require('path');

// Setup problems that otherwise show up as a vague error on someone's first
// login: a database the API can't reach, a Prisma client older than the schema,
// another program on our port (macOS AirPlay Receiver takes 5000). The API
// terminal explains each one with its fix, and /health reports them outside
// production so the web app can show them to whoever is setting it up.

const status = {
    database: 'checking', // 'connected' | 'failed'
    problems: [], // { title, fix } — what's wrong and what to do about it
};

const print = ({ title, fix }) => console.error(`\n❌ ${title}\n   Fix: ${fix}\n`);

const report = (problem) => {
    status.problems.push(problem);
    print(problem);
};

const setDatabase = (connected, cause) => {
    status.database = connected ? 'connected' : 'failed';
    if (connected) return;
    report({
        title: `The API can't reach the database${cause ? ` (${cause.replace(/\.$/, '')})` : ''}.`,
        fix: 'Check DATABASE_URL in shiftbuddy-api/.env (copy it again from the Neon dashboard if unsure), then restart the API.',
    });
};

// `model AssistantConversation {` in the schema → `prisma.assistantConversation` on the client.
// A client generated before a model was added has no such property, and the first
// query fails with "Cannot read properties of undefined (reading 'findMany')".
const checkPrismaClient = (prisma) => {
    let schema;
    try {
        schema = fs.readFileSync(path.join(__dirname, '../../prisma/schema.prisma'), 'utf8');
    } catch {
        return; // not running from the repo
    }
    const models = [...schema.matchAll(/^model\s+(\w+)\s*\{/gm)].map(([, name]) => name);
    const missing = models.filter((name) => !prisma[name[0].toLowerCase() + name.slice(1)]);
    if (!missing.length) return;
    report({
        title: `The Prisma client is older than prisma/schema.prisma (it has no ${missing.join(', ')}).`,
        fix: 'In shiftbuddy-api run `npx prisma generate`, then restart the API. Do this after every pull that changes the schema.',
    });
};

const otherPortFix = (port) =>
    `set PORT=${port + 1} (or any free port) in shiftbuddy-api/.env and API_URL=http://localhost:${port + 1} in shiftbuddy-web/.env, then restart both.`;

// Who answers on localhost:port, when it isn't this API: AirPlay, another program, or nobody (null)
const foreignAnswer = async (port) => {
    for (const host of ['127.0.0.1', '[::1]']) {
        try {
            const response = await fetch(`http://${host}:${port}/health`, { signal: AbortSignal.timeout(3000) });
            const body = await response.json().catch(() => null);
            if (body?.message === 'ShiftBuddy API is running') continue;
            const server = response.headers.get('server') ?? '';
            if (/airtunes/i.test(server)) {
                return {
                    title: `macOS AirPlay Receiver is using port ${port}, so localhost:${port} never reaches the ShiftBuddy API.`,
                    fix: `Turn off System Settings → General → AirDrop & Handoff → AirPlay Receiver, or: ${otherPortFix(port)}`,
                };
            }
            return {
                title: `Another program${server ? ` (${server})` : ''} is answering on localhost:${port}, not the ShiftBuddy API.`,
                fix: `Find it with \`lsof -iTCP:${port} -sTCP:LISTEN\` and stop it, or: ${otherPortFix(port)}`,
            };
        } catch {
            // Nothing on this address family
        }
    }
    return null;
};

/** After listening: something can hold the same port on the other address family and get localhost's requests. */
const checkPort = async (port) => {
    const problem = await foreignAnswer(port);
    if (problem) report(problem);
};

/** The port couldn't be opened: say who has it and what to do. */
const explainPortInUse = async (port) => {
    const problem = (await foreignAnswer(port)) ?? {
        title: `Port ${port} is already in use — most likely the API is already running in another terminal.`,
        fix: `Use that one, or stop it (find it with \`lsof -iTCP:${port} -sTCP:LISTEN\`). To run a second one, ${otherPortFix(port)}`,
    };
    print(problem);
};

module.exports = { status, setDatabase, checkPrismaClient, checkPort, explainPortInUse };
