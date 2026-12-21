const { Resend } = require('resend');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');

// Resend Receiving, behind two calls the tests replace: checking a webhook is really
// Resend's, and fetching the email it is about (the webhook itself carries no body)
const client = () => new Resend(env.RESEND_API_KEY);

const resendInbound = {
    /** The event, or a 401 when the signature is missing or wrong */
    verify(rawBody, headers) {
        try {
            return client().webhooks.verify({
                payload: rawBody,
                headers: { id: headers['svix-id'], timestamp: headers['svix-timestamp'], signature: headers['svix-signature'] },
                webhookSecret: env.RESEND_WEBHOOK_SECRET,
            });
        } catch {
            throw new ApiError(401, 'Bad signature');
        }
    },

    async fetchEmail(id) {
        const { data, error } = await client().emails.receiving.get(id);
        if (error || !data) throw new ApiError(502, 'Could not fetch the received email');
        return data;
    },
};

module.exports = resendInbound;
