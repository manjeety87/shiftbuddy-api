#!/usr/bin/env node
// Copies one person's ShiftBuddy data from the production database into the
// development one, to try changes on real shifts:
//
//   npm run copy-to-dev -- --email you@example.com              copy into the same email in dev
//   npm run copy-to-dev -- --email you@example.com --dry-run    only say what would be copied
//   npm run copy-to-dev -- --email you@example.com --into test@example.com
//
// Reads PRODUCTION_DATABASE_URL (inside a READ ONLY transaction — production is
// never written) and writes to DATABASE_URL. Copied: profile settings, jobs,
// shifts, hours, assistant notes. Not copied: sign-ins (sessions), shares (they
// involve other people), reset codes, and the assistant conversation (it points at
// production's shift ids). If the dev account exists, its jobs, shifts, hours and
// notes are replaced and its password and sign-in links are kept; if not, it is
// created with the production password, so the same login works.

require('dotenv').config({ quiet: true });
const { randomUUID } = require('crypto');
const { PrismaClient } = require('@prisma/client');

const CHUNK = 500; // rows per insert
const TRANSACTION_MS = 120 * 1000; // a few years of shifts in one go

// Settings that describe the person, not how they sign in
const PROFILE_FIELDS = ['name', 'avatarUrl', 'plan', 'taxDeductionPercent', 'homeAddress', 'homeLatitude', 'homeLongitude', 'commuteMode', 'arrivalBufferMinutes', 'features', 'buddyLook', 'buddyLoading'];

const pick = (object, fields) => Object.fromEntries(fields.map((field) => [field, object[field]]));

const databaseName = (url) => {
    try {
        const { host, pathname } = new URL(url);
        return `${host}${pathname}`;
    } catch {
        return url;
    }
};

const parseArgs = (argv) => {
    const args = { dryRun: false };
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === '--dry-run') args.dryRun = true;
        else if (argv[i] === '--email') args.email = argv[++i];
        else if (argv[i] === '--into') args.into = argv[++i];
        else throw new Error(`Unknown option ${argv[i]}`);
    }
    if (!args.email) throw new Error('Say whose data to copy: --email you@example.com');
    args.email = args.email.trim().toLowerCase();
    args.into = (args.into ?? args.email).trim().toLowerCase();
    return args;
};

/** Everything of one account, read in a transaction that can't write. */
const readAccount = (client, email) =>
    client.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
        const user = await tx.user.findUnique({ where: { email } });
        if (!user) return null;
        const where = { where: { userId: user.id } };
        const [jobs, shifts, timeEntries, notes] = await Promise.all([
            tx.job.findMany(where),
            tx.shift.findMany(where),
            tx.timeEntry.findMany(where),
            tx.assistantNote.findMany(where),
        ]);
        return { user, jobs, shifts, timeEntries, notes };
    }, { timeout: TRANSACTION_MS });

const inChunks = async (rows, insert) => {
    for (let i = 0; i < rows.length; i += CHUNK) await insert(rows.slice(i, i + CHUNK));
};

/** Puts the account's data under `email` in the target database, replacing what that account had. */
const writeAccount = (client, data, email) =>
    client.$transaction(async (tx) => {
        const profile = { ...pick(data.user, PROFILE_FIELDS), isEmailVerified: true, deletionRequestedAt: null };
        let target = await tx.user.findUnique({ where: { email } });
        const created = !target;

        if (target) {
            // Cascades take the jobs' shifts and hours with them
            await tx.job.deleteMany({ where: { userId: target.id } });
            await tx.timeEntry.deleteMany({ where: { userId: target.id } });
            await tx.assistantNote.deleteMany({ where: { userId: target.id } });
            await tx.assistantConversation.deleteMany({ where: { userId: target.id } });
            target = await tx.user.update({ where: { id: target.id }, data: profile });
        } else {
            // Google/Apple sign-in links come along unless a dev account already uses them
            const links = {};
            for (const field of ['googleId', 'appleId']) {
                const value = data.user[field];
                if (value && !(await tx.user.findUnique({ where: { [field]: value } }))) links[field] = value;
            }
            target = await tx.user.create({ data: { ...profile, ...links, email, password: data.user.password } });
        }

        // New ids, so a copy never collides with rows already in dev
        const jobIds = new Map(data.jobs.map((job) => [job.id, randomUUID()]));
        const shiftIds = new Map(data.shifts.map((shift) => [shift.id, randomUUID()]));
        const userId = target.id;

        await inChunks(data.jobs, (rows) => tx.job.createMany({ data: rows.map((job) => ({ ...job, id: jobIds.get(job.id), userId })) }));
        await inChunks(data.shifts, (rows) =>
            tx.shift.createMany({ data: rows.map((shift) => ({ ...shift, id: shiftIds.get(shift.id), jobId: jobIds.get(shift.jobId), userId })) })
        );
        await inChunks(data.timeEntries, (rows) =>
            tx.timeEntry.createMany({
                data: rows.map((entry) => ({ ...entry, id: randomUUID(), jobId: jobIds.get(entry.jobId), shiftId: entry.shiftId ? shiftIds.get(entry.shiftId) ?? null : null, userId })),
            })
        );
        await inChunks(data.notes, (rows) => tx.assistantNote.createMany({ data: rows.map((note) => ({ ...note, id: randomUUID(), userId })) }));

        return { created, userId };
    }, { timeout: TRANSACTION_MS });

const summary = (data) => `${data.jobs.length} jobs, ${data.shifts.length} shifts, ${data.timeEntries.length} time entries, ${data.notes.length} assistant notes`;

const main = async () => {
    const args = parseArgs(process.argv.slice(2));
    const source = process.env.PRODUCTION_DATABASE_URL;
    const target = process.env.DATABASE_URL;

    if (!source) {
        throw new Error('PRODUCTION_DATABASE_URL isn\'t set. Uncomment it in shiftbuddy-api/.env (or pass it: PRODUCTION_DATABASE_URL="…" npm run copy-to-dev -- …).');
    }
    if (!target) throw new Error('DATABASE_URL (the dev database) isn\'t set in shiftbuddy-api/.env.');
    // The one thing this must never do: write to production
    if (process.env.NODE_ENV === 'production' || databaseName(source) === databaseName(target)) {
        throw new Error(`DATABASE_URL points at the production database (${databaseName(target)}). It must be the dev database — nothing was copied.`);
    }

    const from = new PrismaClient({ datasourceUrl: source });
    const to = new PrismaClient({ datasourceUrl: target });
    try {
        console.log(`Reading ${args.email} from production (${databaseName(source)}) …`);
        const data = await readAccount(from, args.email);
        if (!data) throw new Error(`No account in production uses ${args.email}.`);
        console.log(`Found ${summary(data)}.`);

        if (args.dryRun) {
            console.log(`Dry run: nothing written. Without --dry-run this replaces the data of ${args.into} in ${databaseName(target)}.`);
            return;
        }

        console.log(`Writing into ${args.into} in dev (${databaseName(target)}) …`);
        const { created } = await writeAccount(to, data, args.into);
        console.log(`✅ Done: ${summary(data)} copied.`);
        console.log(
            created
                ? `   ${args.into} didn't exist in dev, so it was created — log in with your production password${data.user.googleId ? ' or Google' : ''}.`
                : `   ${args.into} already existed in dev: its old jobs, shifts and hours were replaced; its password is unchanged.`
        );
    } finally {
        await Promise.all([from.$disconnect(), to.$disconnect()]);
    }
};

if (require.main === module) {
    main().catch((error) => {
        console.error(`❌ ${error.message}`);
        process.exit(1);
    });
}

module.exports = { readAccount, writeAccount, parseArgs };
