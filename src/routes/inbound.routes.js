const express = require('express');
const { resendWebhook } = require('../controllers/inbound.controller');

// Public, called by Resend; the signature is the authentication. Raw body: the
// signature is over the exact bytes, so this is mounted before express.json()
const router = express.Router();

router.post('/resend', express.raw({ type: '*/*', limit: '256kb' }), resendWebhook);

module.exports = router;
