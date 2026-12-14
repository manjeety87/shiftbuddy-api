const { z } = require('zod');

// POST /api/admin/people — an owner makes someone an admin (the password is the step-up)
const grantSchema = z.object({ email: z.string().trim().email('Enter a valid email address').max(255), password: z.string().max(200).optional() });

module.exports = { grantSchema };
