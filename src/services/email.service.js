const { Resend } = require('resend');

const env = require('../config/env');
const { mayEmail } = require('../emails/policy');
const { verificationEmail, resetEmail, deletionEmail, restoredEmail, welcomeEmail } = require('../emails/accountEmails');

const resend = new Resend(env.RESEND_API_KEY);

/**
 * One email through Resend. `idempotencyKey`: Resend drops a repeat of the same key
 * within 24 h, so a retry after "sent, but the 'sent' mark failed to save" isn't a
 * second email. Returns null when the address may not be mailed from here (logged).
 */
const send = async ({ to, subject, html, text, idempotencyKey, headers, replyTo }) => {
  if (!mayEmail(to, env)) {
    console.info(`Email to ${to} not sent (${env.isProduction ? 'reserved test domain' : 'not in EMAIL_ALLOWLIST'}): ${subject}`);
    return null;
  }
  const result = await resend.emails.send(
    {
      from: 'ShiftBuddy <noreply@manjeetyadav.me>', // domain verify hone ke baad ye badlenge
      to,
      subject,
      html,
      text,
      ...(headers && { headers }),
      ...(replyTo && { replyTo }),
    },
    idempotencyKey ? { idempotencyKey } : undefined,
  );

  // 📌 Resend ka SDK error THROW nahi karta — { data, error } return karta hai.
  // Isko check karna zaroori hai, warna failure bhi "success" jaisa dikhega.
  if (result.error) {
    console.error('Resend send failed:', result.error);
    const error = new Error(`Failed to send email: ${result.error.message}`);
    error.resendName = result.error.name; // e.g. daily_quota_exceeded, validation_error
    throw error;
  }
  return result.data;
};

const sendBuilt = async (to, built, options = {}) => send({ to, ...(await built), ...options });

const sendPasswordResetEmail = (toEmail, otpCode) => sendBuilt(toEmail, resetEmail(otpCode));
const sendVerificationEmail = (toEmail, code) => sendBuilt(toEmail, verificationEmail(code));
const sendDeletionScheduledEmail = (toEmail, purgeDate) => sendBuilt(toEmail, deletionEmail(purgeDate));
const sendAccountRestoredEmail = (toEmail) => sendBuilt(toEmail, restoredEmail());
const sendWelcomeEmail = (toEmail, name, userId) => sendBuilt(toEmail, welcomeEmail({ name, webUrl: env.WEB_APP_URL }), { idempotencyKey: `welcome/${userId}` });

module.exports = { send, sendPasswordResetEmail, sendVerificationEmail, sendDeletionScheduledEmail, sendAccountRestoredEmail, sendWelcomeEmail };
