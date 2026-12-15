const express = require('express');
const env = require('../config/env');
const { readStopToken } = require('../utils/emailTokens');
const { updateProfile } = require('../services/auth.service');
const { COLORS, FONT } = require('../emails/theme');

// "Stop these emails", from the email itself — no sign-in. A GET only shows the page
// (mail scanners open every link); the Stop button POSTs. Mail apps' one-click
// unsubscribe (RFC 8058) POSTs to the same address.

const router = express.Router();

const WHAT = {
    shareChangeEmails: 'emails when a shared schedule changes',
    weekReminder: 'the weekly reminder when next week is empty',
    tipsEmails: 'tips and check-ins',
    weeklyPreview: 'the Sunday email with your week ahead',
    signInAlerts: 'emails about new sign-ins',
};

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>
<body style="margin:0;background:${COLORS.page};font-family:${FONT};color:${COLORS.ink}">
<main style="max-width:440px;margin:48px auto;padding:28px 24px;background:${COLORS.card};border-radius:12px">
<p style="margin:0 0 16px;font-size:13px;font-weight:600;color:${COLORS.sage}">ShiftBuddy</p>${body}</main></body></html>`;

const invalid = (res) =>
    res.status(400).type('html').send(page('Link not valid', '<h1 style="font-size:22px;margin:0 0 8px">This link isn’t valid</h1><p style="color:' + COLORS.soft + ';line-height:1.5">It may be incomplete. Turn emails off in ShiftBuddy under Settings › Features instead.</p>'));

router.get('/stop', (req, res) => {
    const stop = readStopToken(req.query.token, env.JWT_ACCESS_SECRET);
    if (!stop) return invalid(res);
    res.type('html').send(
        page(
            'Stop these emails',
            `<h1 style="font-size:22px;margin:0 0 8px">Stop ${WHAT[stop.feature]}?</h1>` +
                `<p style="color:${COLORS.soft};line-height:1.5;margin:0 0 20px">You can turn them back on any time in Settings › Features.</p>` +
                `<form method="post" action="?token=${encodeURIComponent(req.query.token)}"><button type="submit" style="font:inherit;font-weight:600;font-size:15px;padding:12px 20px;border:0;border-radius:10px;background:${COLORS.sage};color:${COLORS.onSage};cursor:pointer">Stop these emails</button></form>`
        )
    );
});

router.post('/stop', async (req, res, next) => {
    const stop = readStopToken(req.query.token, env.JWT_ACCESS_SECRET);
    if (!stop) return invalid(res);
    try {
        await updateProfile(stop.userId, { features: { [stop.feature]: false } });
    } catch (err) {
        // The account is gone: nothing left to send to
        if (err.statusCode !== 404 && err.code !== 'P2025') return next(err);
    }
    res.type('html').send(page('Stopped', `<h1 style="font-size:22px;margin:0 0 8px">Done</h1><p style="color:${COLORS.soft};line-height:1.5;margin:0">You won’t get ${WHAT[stop.feature]} any more.</p>`));
});

module.exports = router;
