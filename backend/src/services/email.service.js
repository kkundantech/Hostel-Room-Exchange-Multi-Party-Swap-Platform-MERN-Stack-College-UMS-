const nodemailer = require('nodemailer');
const env = require('../config/env');
const logger = require('../config/logger');
const { EMAIL_OUTBOX_LOGS } = require('../constants/statuses');

let cachedTransporter = null;

function getSmtpTransporter() {
  if (cachedTransporter) return cachedTransporter;
  if (!env.emailHost || !env.emailUser || !env.emailPass) {
    return null;
  }
  cachedTransporter = nodemailer.createTransport({
    host: env.emailHost,
    port: env.emailPort,
    secure: env.emailSecure,
    auth: {
      user: env.emailUser,
      pass: env.emailPass,
    },
  });
  return cachedTransporter;
}

function recordOutbox({ to, subject, text, provider, status = 'SENT' }) {
  EMAIL_OUTBOX_LOGS.unshift({
    to,
    subject,
    preview: env.isTest ? text : '[REDACTED_IN_NON_TEST]',
    provider,
    status,
    sent_at: new Date().toISOString(),
  });
  if (EMAIL_OUTBOX_LOGS.length > 200) {
    EMAIL_OUTBOX_LOGS.length = 200;
  }
}

async function sendEmail({ to, subject, text, html = null }) {
  const provider = env.emailProvider;

  if (provider === 'brevo' && env.brevoApiKey) {
    const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': env.brevoApiKey,
      },
      body: JSON.stringify({
        sender: { email: env.emailUser || 'noreply@hostel.edu', name: 'RoomSwap Security' },
        to: [{ email: to }],
        subject,
        textContent: text,
        htmlContent: html || `<p>${text.replace(/\n/g, '<br/>')}</p>`,
      }),
    });
    if (!resp.ok) {
      throw new Error(`Brevo API error (${resp.status})`);
    }
    recordOutbox({ to, subject, text, provider: 'brevo' });
    return { provider: 'brevo', delivered: true };
  }

  if (provider === 'resend' && env.resendApiKey) {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.resendApiKey}`,
      },
      body: JSON.stringify({
        from: env.defaultFromEmail,
        to: [to],
        subject,
        text,
        html: html || undefined,
      }),
    });
    if (!resp.ok) {
      throw new Error(`Resend API error (${resp.status})`);
    }
    recordOutbox({ to, subject, text, provider: 'resend' });
    return { provider: 'resend', delivered: true };
  }

  if (provider === 'smtp') {
    const transporter = getSmtpTransporter();
    if (!transporter) {
      if (env.isProduction) {
        throw new Error('SMTP provider enabled without configured credentials.');
      }
      logger.warn('SMTP credentials absent; using console fallback in non-production', { to, subject });
    } else {
      await transporter.sendMail({
        from: env.defaultFromEmail,
        to,
        subject,
        text,
        html: html || undefined,
      });
      recordOutbox({ to, subject, text, provider: 'smtp' });
      return { provider: 'smtp', delivered: true };
    }
  }

  // Console / test transport (never logs raw OTP strings into persistent logs)
  recordOutbox({ to, subject, text, provider: 'console' });
  logger.info('Email dispatched via console transport', { to, subject });
  return { provider: 'console', delivered: true };
}

async function sendOtpEmail({ to, fullName, otp, purposeLabel, expiresMinutes }) {
  const safeName = fullName || 'Member';
  const subject = `RoomSwap Security — ${purposeLabel} Code`;
  const text = [
    `Hello ${safeName},`,
    '',
    `Your 6-digit verification code for ${purposeLabel} is: ${otp}`,
    `This code expires in ${expiresMinutes} minutes.`,
    '',
    'If you did not request this verification, please ignore this email or contact Hostel Administration.',
  ].join('\n');

  return sendEmail({ to, subject, text });
}

function getEmailOutboxLogs() {
  return [...EMAIL_OUTBOX_LOGS];
}

function clearEmailOutboxLogs() {
  EMAIL_OUTBOX_LOGS.length = 0;
}

module.exports = {
  sendEmail,
  sendOtpEmail,
  getEmailOutboxLogs,
  clearEmailOutboxLogs,
};
