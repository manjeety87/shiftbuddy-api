const prisma = require('../config/prisma');
const { scrub } = require('../domain/errorFingerprint');

/** Keeps the address once per list. Joining again changes nothing, and the caller can't tell. */
const join = async ({ email, source }) => {
    try {
        await prisma.waitlistEntry.createMany({ data: [{ email, source }], skipDuplicates: true });
    } catch (err) {
        // Prisma's messages can quote what was being saved, and the server prints the error
        err.message = scrub(err.message);
        err.stack = scrub(err.stack);
        throw err;
    }
};

module.exports = { join };
