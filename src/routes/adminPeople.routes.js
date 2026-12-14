const express = require('express');
const { z } = require('zod');
const requireAuth = require('../middleware/auth.middleware');
const { requirePermission } = require('../middleware/requirePermission');
const { adminLimiter } = require('../middleware/rateLimiter');
const validate = require('../middleware/validate.middleware');
const asyncHandler = require('../utils/asyncHandler');
const ApiResponse = require('../utils/ApiResponse');
const prisma = require('../config/prisma');
const { uuid } = require('../validation/common.validation');
const roles = require('../services/roles.service');
const { grantSchema } = require('../validation/admin.validation');

// The owner's People page: who the owners and admins are, add or remove an admin, and the
// history. Owners only (admins:manage); anyone else gets a 404.

const router = express.Router();
router.use(requireAuth, adminLimiter, requirePermission('admins:manage'));

const params = z.object({ userId: uuid('Invalid user ID') });

router.get('/', asyncHandler(async (req, res) => res.status(200).json(new ApiResponse(200, await roles.listPeople(), 'People'))));

router.post(
    '/',
    validate(grantSchema),
    asyncHandler(async (req, res) => {
        // When this device signed in: the step-up for owners without a password
        const session = req.sessionId ? await prisma.session.findUnique({ where: { id: req.sessionId }, select: { createdAt: true } }) : null;
        await roles.grantAdmin(req.user, req.body, { signedInAt: session?.createdAt, ip: req.ip });
        res.status(201).json(new ApiResponse(201, await roles.listPeople(), 'Admin added'));
    })
);

router.delete(
    '/:userId',
    validate({ params }),
    asyncHandler(async (req, res) => {
        await roles.revokeAdmin(req.user, req.validated.params.userId, { ip: req.ip });
        res.status(200).json(new ApiResponse(200, await roles.listPeople(), 'Admin removed'));
    })
);

module.exports = router;
