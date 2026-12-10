const prisma = require('../config/prisma');
const ApiError = require('../utils/ApiError');

// The Errors page: the kinds of error kept by errorLog.service.js, with the agent's verdicts.

const listFields = { id: true, source: true, kind: true, name: true, message: true, where: true, count: true, hourCount: true, firstSeen: true, lastSeen: true, status: true, verdict: true, triage: true, regression: true, emailedAt: true };

/** The tab's filter as a Prisma where. Untriaged ones count as open (null isn't "not noise" in SQL). */
const filterWhere = (filter) => {
    if (filter === 'bugs') return { verdict: 'bug' };
    if (filter === 'noise') return { verdict: 'noise' };
    if (filter === 'all') return {};
    return { status: 'open', OR: [{ verdict: null }, { verdict: { not: 'noise' } }] };
};

const listErrors = async (filter) => ({ groups: await prisma.errorGroup.findMany({ where: filterWhere(filter), orderBy: { lastSeen: 'desc' }, take: 100, select: listFields }) });

const getError = async (id) => {
    const group = await prisma.errorGroup.findUnique({ where: { id }, select: { ...listFields, topFrame: true, triagedAt: true, samples: { orderBy: { at: 'desc' }, select: { id: true, at: true, stack: true, userId: true, release: true, userAgent: true, statusCode: true } } } });
    if (!group) throw new ApiError(404, 'That error isn’t kept any more');
    return group;
};

/** Resolved / muted / open again. Reopening by hand clears the regression mark. */
const setStatus = async (id, status) => {
    await getError(id);
    await prisma.errorGroup.update({ where: { id }, data: { status, ...(status === 'open' && { regression: false }) } });
    return getError(id);
};

/** "Triage again": the agent looks at it on its next run (and may email again). */
const retriage = async (id) => {
    await getError(id);
    await prisma.errorGroup.update({ where: { id }, data: { verdict: null, triage: null, triagedAt: null, emailedAt: null, status: 'open' } });
    return getError(id);
};

module.exports = { filterWhere, listErrors, getError, setStatus, retriage };
