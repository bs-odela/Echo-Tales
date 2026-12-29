import nodemailer from 'nodemailer';

const requiredEmailSettings = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'EMAIL_FROM'];

export function isEmailConfigured() {
  const port = Number(process.env.SMTP_PORT);
  return requiredEmailSettings.every((name) => Boolean(process.env[name]?.trim()))
    && Number.isInteger(port) && port > 0 && port <= 65535;
}

export async function sendPasswordResetEmail({ to, token }) {
  if (!isEmailConfigured()) {
    throw new Error(`Email delivery is not configured. Set: ${requiredEmailSettings.join(', ')}`);
  }
  const clientUrl = (process.env.CLIENT_URL || 'http://localhost:5173').split(',')[0].trim();
  const resetUrl = new URL('/reset-password', clientUrl);
  resetUrl.searchParams.set('token', token);
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT),
    secure: process.env.SMTP_SECURE === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
  });

  try {
    await transporter.sendMail({
      from: process.env.EMAIL_FROM,
      to,
      subject: 'Reset your EchoTales password',
      text: `Use this link within 60 minutes to reset your EchoTales password: ${resetUrl}`,
      html: `<p>We received a request to reset your EchoTales password.</p><p><a href="${resetUrl}">Choose a new password</a></p><p>This link expires in 60 minutes. If you did not request a reset, you can ignore this email.</p>`
    });
  } catch (cause) {
    const error = new Error('Unable to deliver password reset email right now. Try again later.');
    error.status = 502;
    error.cause = cause;
    throw error;
  }
}
