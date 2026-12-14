const express = require('express');
const requireAuth = require('../middleware/auth.middleware');
const { requirePermission } = require('../middleware/requirePermission');
const { adminLimiter } = require('../middleware/rateLimiter');
const validate = require('../middleware/validate.middleware');
const asyncHandler = require('../utils/asyncHandler');
const { uuid } = require('../validation/common.validation');
const { z } = require('zod');
const { errorListQuerySchema, errorStatusSchema } = require('../validation/errors.validation');
const ApiResponse = require('../utils/ApiResponse');
const admin = require('../services/adminErrors.service');

const router = express.Router();
router.use(requireAuth, adminLimiter);
const read = requirePermission('errors:read');
const manage = requirePermission('errors:manage');

const params = z.object({ errorId: uuid('Invalid error ID') });
const ok = (res, message, data) => res.status(200).json(new ApiResponse(200, data, message));

router.get('/', read, validate({ query: errorListQuerySchema }), asyncHandler(async (req, res) => ok(res, 'Errors', await admin.listErrors(req.validated.query.filter))));
router.get('/:errorId', read, validate({ params }), asyncHandler(async (req, res) => ok(res, 'Error', await admin.getError(req.validated.params.errorId))));
router.patch('/:errorId', manage, validate({ params, body: errorStatusSchema }), asyncHandler(async (req, res) => ok(res, 'Error updated', await admin.setStatus(req.validated.params.errorId, req.body.status))));
router.post('/:errorId/triage', manage, validate({ params }), asyncHandler(async (req, res) => ok(res, 'Will be triaged again', await admin.retriage(req.validated.params.errorId))));

module.exports = router;
