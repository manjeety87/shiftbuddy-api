// Who may be emailed from this server. Reserved names (RFC 2606/6761) can never receive
// mail, so test accounts (@test.local) are only logged. Outside production only the
// addresses in EMAIL_ALLOWLIST get mail: copy-to-dev puts real people's accounts in the
// dev database, and dev must never email them or spend production's Resend quota.
const RESERVED_DOMAIN = /\.(test|local|example|invalid|localhost)$/i;

const mayEmail = (to, env) => {
    const address = String(to).trim().toLowerCase();
    if (RESERVED_DOMAIN.test(address.split('@')[1] ?? '')) return false;
    if (env.isProduction) return true;
    return env.EMAIL_ALLOWLIST.some((allowed) => allowed.toLowerCase() === address);
};

module.exports = { mayEmail };
