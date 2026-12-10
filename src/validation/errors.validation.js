const { z } = require('zod');

// POST /api/errors — what the web app reports when it breaks. Small and plain: a page
// path (never a full URL), the error's name and message, and the top of its stack.
const errorReportSchema = z
    .object({
        kind: z.enum(['crash', 'notFound']),
        name: z.string().trim().max(100).optional(),
        message: z.string().trim().min(1).max(1000),
        stack: z.string().max(3000).optional(),
        page: z.string().trim().startsWith('/').max(300),
        release: z.string().trim().max(40).optional(),
    })
    .refine((report) => JSON.stringify(report).length <= 4096, { message: 'That report is too large' });

module.exports = { errorReportSchema };

// The admin Errors page
const errorListQuerySchema = z.object({ filter: z.enum(['open', 'bugs', 'noise', 'all']).default('open') });
const errorStatusSchema = z.object({ status: z.enum(['open', 'resolved', 'muted']) });

module.exports.errorListQuerySchema = errorListQuerySchema;
module.exports.errorStatusSchema = errorStatusSchema;
