const asyncHandler = require('../utils/asyncHandler');
const waitlist = require('../services/waitlist.service');

// Always the same empty answer: it says neither who is already on the list nor that a bot was caught
const join = asyncHandler(async (req, res) => {
    const { email, source, website } = req.body;
    if (!website) await waitlist.join({ email, source });
    res.status(204).end();
});

module.exports = { join };
