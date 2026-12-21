// What the environment must hold; env.js reads process.env against it.
const { z } = require('zod');

// "a, b ,c" → ['a', 'b', 'c']
const list = z
    .string()
    .default('')
    .transform((value) => value.split(',').map((item) => item.trim()).filter(Boolean));

const schema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    // Hops of reverse proxy in front of the server (Render/Fly/Railway = 1). Rate
    // limits and logs need the real client IP; 0 = talk to clients directly.
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),

    DATABASE_URL: z.string().min(1),

    JWT_ACCESS_SECRET: z.string().min(1),
    JWT_REFRESH_SECRET: z.string().min(1),
    JWT_ACCESS_EXPIRY: z.string().default('15m'),
    JWT_REFRESH_EXPIRY: z.string().default('30d'),

    // Browser origins allowed to call the API (the web app). Empty or "*" = any
    // origin, which is only acceptable in development. Native apps send no Origin.
    CORS_ORIGIN: list,
    // For the web app's refresh-token cookie. "lax" when the web app and the API
    // share a site (app.example.com + api.example.com); "none" when they don't.
    COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),

    GOOGLE_CLIENT_ID: z.string().optional(),
    // The app's bundle ID plus "host.exp.Exponent" so Apple sign-in also works in Expo Go
    APPLE_BUNDLE_ID: list,
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_MODELS: list,
    GEMINI_MODEL: z.string().optional(),
    RESEND_API_KEY: z.string().optional(),
    // Shifts from email: the domain the private forwarding addresses are on (Resend
    // Receiving, e.g. "abc.resend.app") and the signing secret of its email.received
    // webhook. Either unset = the feature is off: no address is handed out, the webhook answers 503
    INBOUND_EMAIL_DOMAIN: z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i).optional(),
    RESEND_WEBHOOK_SECRET: z.string().min(10).optional(),
    // The web app, for the buttons in emails ("View schedule", "Add shifts")
    WEB_APP_URL: z.string().url().transform((url) => url.replace(/\/+$/, '')).optional(),
    // cron-job.org sends this in X-Tick-Secret to POST /internal/tick; unset = the route is off
    TICK_SECRET: z.string().min(32).optional(),
    // The email jobs (change emails, reminders): on by default only in production
    EMAIL_JOBS: z.enum(['on', 'off']).optional(),
    // Outside production, the only addresses that get mail (everything else is logged)
    EMAIL_ALLOWLIST: list,
    // Replies to the "How's ShiftBuddy working for you?" email go here (Mann); unset = that email isn't sent
    FEEDBACK_REPLY_TO: z.string().email().optional(),
    // Where bug emails from the triage agent go (Mann); unset = none are sent
    ALERT_EMAIL: z.string().email().optional(),
    // The owners (comma-separated emails): every admin permission, and they choose the admins.
    // Verified accounts only. Never stored, so nobody can remove an owner from inside the app.
    OWNER_EMAILS: list,
    // Old name for OWNER_EMAILS, read only while OWNER_EMAILS is empty
    ADMIN_EMAILS: list,
    API_CONTACT_EMAIL: z.string().default('shiftbuddy-app'),
    API_DOCS: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
    // Multiplies every rate limit, for the web app's browser tests: all their accounts sign in
    // from one IP and would hit the sign-in limit. Ignored in production.
    RATE_LIMIT_SCALE: z.coerce.number().int().min(1).max(100).default(1),
})
    // Emails carry buttons and stop links to the web app: production must say where it is
    .superRefine((value, ctx) => {
        if (value.NODE_ENV === 'production' && !value.WEB_APP_URL) ctx.addIssue({ code: 'custom', path: ['WEB_APP_URL'], message: 'Required in production (the web app, for links in emails)' });
    })
    .transform((value) => ({ ...value, WEB_APP_URL: value.WEB_APP_URL ?? 'http://localhost:3000' }));

module.exports = { schema };
