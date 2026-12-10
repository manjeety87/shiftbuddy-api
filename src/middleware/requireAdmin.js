const env = require('../config/env');
const ApiError = require('../utils/ApiError');

// The admin pages (Errors) are for the accounts in ADMIN_EMAILS. Anyone else gets a 404,
// not a 403: for them the page doesn't exist. Runs after requireAuth.

const isAdminEmail = (email, config = env) => !!email && config.ADMIN_EMAILS.some((admin) => admin.toLowerCase() === String(email).toLowerCase());

const requireAdmin = (req, res, next) => (isAdminEmail(req.user?.email) ? next() : next(new ApiError(404, 'Route not found')));

module.exports = { requireAdmin, isAdminEmail };
