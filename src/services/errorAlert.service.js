const prisma = require('../config/prisma');
const env = require('../config/env');
const { send: sendEmail } = require('./email.service');
const { bugEmail } = require('../emails/bugEmail');

// Telling Mann: real bugs (and spikes the agent couldn't look at), straight away, at most
// 5 a UTC day so Resend's 100 a day stays for people. The rest wait on the Errors page and
// go the next day. A failed send isn't marked, so it's tried on the next run.

const PER_DAY = 5;
const UNTRIAGED_SPIKE = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

const sendBugAlerts = async ({ db = prisma, send = sendEmail, now = new Date(), to = env.ALERT_EMAIL } = {}) => {
    if (!to) return { sent: 0 };
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const room = PER_DAY - (await db.errorGroup.count({ where: { emailedAt: { gte: dayStart } } }));
    if (room <= 0) return { sent: 0 };

    const waiting = await db.errorGroup.findMany({
        where: { status: 'open', emailedAt: null, OR: [{ verdict: 'bug' }, { verdict: null, hourCount: { gte: UNTRIAGED_SPIKE } }] },
        orderBy: { lastSeen: 'desc' },
        take: room,
        include: { samples: { orderBy: { at: 'desc' }, take: 1 } },
    });
    let sent = 0;
    for (const group of waiting.slice(0, room)) {
        try {
            const email = await bugEmail({ group, webUrl: env.WEB_APP_URL });
            await send({ to, ...email, idempotencyKey: `error-alert/${group.id}/${group.triagedAt ? new Date(group.triagedAt).toISOString() : 'untriaged'}` });
        } catch (err) {
            console.error(`Bug email for ${group.id} not sent:`, err.message);
            continue;
        }
        await db.errorGroup.update({ where: { id: group.id }, data: { emailedAt: now } });
        sent++;
    }
    return { sent };
};

/** Kinds of error that aren't bugs and haven't happened for 30 days go (the 6-hourly job). */
const pruneErrors = ({ db = prisma, now = new Date() } = {}) =>
    db.errorGroup.deleteMany({ where: { lastSeen: { lt: new Date(now.getTime() - 30 * DAY_MS) }, OR: [{ verdict: null }, { verdict: { not: 'bug' } }] } });

module.exports = { sendBugAlerts, pruneErrors };
