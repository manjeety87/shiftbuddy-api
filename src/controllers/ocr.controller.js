const asyncHandler = require('../utils/asyncHandler');
const ApiResponse = require('../utils/ApiResponse');
const ApiError = require('../utils/ApiError');
const { clientGone } = require('../utils/clientGone');
const ocrService = require('../services/ocr.service');
const scanUsage = require('../services/scanUsage.service');

const extractShifts = asyncHandler(async (req, res) => {
    if (!req.file) {
        throw new ApiError(400, 'No image uploaded — send it as "image" in form-data');
    }

    // On a team schedule this picks the right row; most people scan their own
    const employeeName = req.body.employeeName ?? req.user.name;

    const { timeZone } = req.body;
    const signal = clientGone(res); // before any waiting, so leaving meanwhile is noticed

    const { usage, giveBack } = await scanUsage.takeScan(req.user.id, { timeZone });
    let result;
    try {
        result = await ocrService.extractShiftsFromImage(req.user.id, req.file.buffer, { employeeName, timeZone, signal });
    } catch (err) {
        // Our failure is not their scan. One they stopped is: Google charges for it all the same
        if (err.statusCode !== 499) await giveBack().catch((failure) => console.error('Scan not given back:', failure.message));
        throw err;
    }

    res.status(200).json(
        new ApiResponse(200, { ...result, usage }, 'Shifts extracted — please review before saving')
    );
});

const getUsage = asyncHandler(async (req, res) => {
    const usage = await scanUsage.getScanUsage(req.user.id, { timeZone: req.validated.query.timeZone });
    res.status(200).json(new ApiResponse(200, usage, 'Scans left today'));
});

module.exports = { extractShifts, getUsage };
