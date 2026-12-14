const ApiError = require('../utils/ApiError');
const { can } = require('../domain/permissions');
const roles = require('../services/roles.service');

// After requireAuth: the person must hold `permission` (domain/permissions.js). Roles are
// read from the settings and the database on every request — never from the token or the
// browser. Refused → 404 (for them the page doesn't exist) and a line in the admin history.

const requirePermission = (permission) => async (req, res, next) => {
    try {
        const { roles: held } = await roles.accessOf(req.user.id);
        if (can(held, permission)) {
            req.roles = held;
            return next();
        }
        await roles.recordDenied(req.user, `${req.method} ${req.originalUrl.split('?')[0]}`, { ip: req.ip });
        next(new ApiError(404, 'Route not found'));
    } catch (err) {
        next(err);
    }
};

module.exports = { requirePermission };
