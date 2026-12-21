const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const resendInbound = require('../services/resendInbound.service');
const emailImport = require('../services/emailImport.service');
const { extractShiftsFromText } = require('../services/ocr.service');

/**
 * Resend's email.received webhook. Answers 200 for anything it took (an address nobody
 * has included, so the answer never says which addresses exist); a failure on our side
 * is a 5xx, so Resend tries again later, and the email id makes the retry a no-op.
 */
const resendWebhook = asyncHandler(async (req, res) => {
    if (!emailImport.isOn()) throw new ApiError(503, 'Shifts from email is off');
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    const event = resendInbound.verify(raw, req.headers);
    if (event?.type === 'email.received' && event.data?.email_id) {
        await emailImport.receiveEmail(event.data.email_id, { fetchEmail: (id) => resendInbound.fetchEmail(id), readWithAi: extractShiftsFromText });
    }
    res.status(200).json({ received: true });
});

module.exports = { resendWebhook };
