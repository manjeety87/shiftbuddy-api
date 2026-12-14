// What each role may do. Deny by default: a permission or role not listed here is refused.
// Owners come from OWNER_EMAILS; admins are added by an owner (services/roles.service.js).

const PERMISSIONS = {
    'errors:read': ['owner', 'admin'],
    'errors:manage': ['owner', 'admin'],
    'admins:manage': ['owner'],
};

const STEP_UP_MS = 10 * 60 * 1000;

const can = (roles, permission) => (PERMISSIONS[permission] ?? []).some((role) => roles.includes(role));

const permissionsOf = (roles) => Object.keys(PERMISSIONS).filter((permission) => can(roles, permission));

/**
 * Proof it's really the owner before giving someone admin: their password, or — for an
 * owner who signs in with Google or Apple and has none — a sign-in in the last 10 minutes.
 */
const stepUpOk = ({ hasPassword, passwordOk = false, signedInAt, now = new Date() }) => {
    if (hasPassword) return passwordOk;
    return !!signedInAt && now - new Date(signedInAt) <= STEP_UP_MS;
};

module.exports = { PERMISSIONS, can, permissionsOf, stepUpOk };
