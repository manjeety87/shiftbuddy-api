const { z } = require('zod');

// POST /api/waitlist — the website's "tell me when it's ready" forms
const joinWaitlistSchema = z.object({
    email: z.string().trim().toLowerCase().max(254, 'Enter a valid email address').email('Enter a valid email address'), // 254: the longest an address can be
    source: z.enum(['teams', 'mobile']),
    website: z.string().max(300).optional(), // a hidden field people never see; only bots fill it
});

module.exports = { joinWaitlistSchema };
