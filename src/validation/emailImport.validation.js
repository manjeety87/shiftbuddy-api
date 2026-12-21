const { z } = require('zod');

// POST /api/email-import/address — hand out the address, or a new one in place of it
const addressSchema = z.object({ rotate: z.boolean().optional() }).strict();

// PATCH /api/email-import/:importId — the person reviewed it
const importStatusSchema = z.object({ status: z.enum(['ADDED', 'DISMISSED']) }).strict();

module.exports = { addressSchema, importStatusSchema };
