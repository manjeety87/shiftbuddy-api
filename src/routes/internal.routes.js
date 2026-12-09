const express = require('express');
const env = require('../config/env');
const { tickAllowed } = require('../utils/emailTokens');
const { runEmailJobs } = require('../services/notify.service');

// cron-job.org calls this so the email jobs run while the free Render server would be
// asleep. Without the right X-Tick-Secret it doesn't exist (404). It answers at once
// and works in the background: a cold start can take most of the caller's timeout.

const router = express.Router();

router.post('/tick', (req, res, next) => {
    if (!tickAllowed(req.get('X-Tick-Secret'), env.TICK_SECRET)) return next();
    runEmailJobs().catch((err) => console.error('Email jobs failed:', err.message));
    res.status(202).json({ success: true, message: 'Email jobs started' });
});

module.exports = router;
