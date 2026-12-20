const express = require('express');
const validate = require('../middleware/validate.middleware');
const { waitlistLimiter } = require('../middleware/rateLimiter');
const { joinWaitlistSchema } = require('../validation/waitlist.validation');
const { join } = require('../controllers/waitlist.controller');

// Public: the website's visitors have no account
const router = express.Router();

router.post('/', waitlistLimiter, validate(joinWaitlistSchema), join);

module.exports = router;
