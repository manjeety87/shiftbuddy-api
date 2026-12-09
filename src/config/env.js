// The only place that reads process.env. Everything else imports `env`, so a
// missing or mistyped setting stops the server at startup with a clear message
// instead of surfacing as a 500 on someone's first login.
require('dotenv').config({ quiet: true });


const { schema } = require('./envSchema');

// An empty line in .env (`KEY=`) means "not set", not an empty string
const defined = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ''));

const parsed = schema.safeParse(defined);
if (!parsed.success) {
    // Names and reasons only — never the values
    const problems = parsed.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`).join('\n');
    console.error(`❌ Invalid environment — fix .env and restart:\n${problems}`);
    process.exit(1);
}

const env = parsed.data;

module.exports = Object.freeze({
    ...env,
    isDevelopment: env.NODE_ENV === 'development',
    isProduction: env.NODE_ENV === 'production',
    rateLimitScale: env.NODE_ENV === 'production' ? 1 : env.RATE_LIMIT_SCALE,
    corsAllowsAnyOrigin: env.CORS_ORIGIN.length === 0 || env.CORS_ORIGIN.includes('*'),
    emailJobsOn: env.EMAIL_JOBS ? env.EMAIL_JOBS === 'on' : env.NODE_ENV === 'production',
});
