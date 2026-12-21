const asyncHandler = require('../utils/asyncHandler');
const ApiResponse = require('../utils/ApiResponse');
const emailImport = require('../services/emailImport.service');

const getStatus = asyncHandler(async (req, res) => {
    res.status(200).json(new ApiResponse(200, await emailImport.getEmailImport(req.user.id), 'Shifts from email'));
});

const createAddress = asyncHandler(async (req, res) => {
    const data = await emailImport.ensureAddress(req.user.id, { rotate: Boolean(req.validated.body.rotate) });
    res.status(200).json(new ApiResponse(200, data, req.validated.body.rotate ? 'New address ready' : 'Address ready'));
});

const setStatus = asyncHandler(async (req, res) => {
    const data = await emailImport.setImportStatus(req.user.id, req.validated.params.importId, req.validated.body.status);
    res.status(200).json(new ApiResponse(200, data, 'Saved'));
});

module.exports = { getStatus, createAddress, setStatus };
