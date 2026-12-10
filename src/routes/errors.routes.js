const express = require('express');
const validate = require('../middleware/validate.middleware');
const { errorReportLimiter } = require('../middleware/rateLimiter');
const { errorReportSchema } = require('../validation/errors.validation');
const errorLog = require('../services/errorLog.service');
const { verifyAccessToken } = require('../utils/token');

// The web app's crash and broken-link reports. No sign-in needed (the sign-in pages break
// too); the account is noted when a valid token comes along, never required.

const router = express.Router();

const userIdOf = (req) => {
    const header = req.get('authorization') ?? '';
    if (!header.startsWith('Bearer ')) return null;
    try {
        return verifyAccessToken(header.slice(7).trim()).userId ?? null;
    } catch {
        return null;
    }
};

router.post('/', errorReportLimiter, validate(errorReportSchema), (req, res) => {
    const { kind, name, message, stack, page, release } = req.body;
    errorLog.recordErrorAsync({ source: 'web', kind, name: name ?? (kind === 'notFound' ? 'NotFound' : 'Error'), message, stack, where: page, release, userId: userIdOf(req), userAgent: req.get('user-agent') });
    res.status(204).end();
});

module.exports = router;
