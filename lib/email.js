import dns from 'node:dns/promises';
import nodemailer from 'nodemailer';

const EMAIL_PATTERN = /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/;

const COMMON_TYPO_DOMAINS = new Set([
  'gamil.com', 'gmial.com', 'gnail.com', 'gmaill.com', 'gmail.co', 'gmail.con',
  'yaho.com', 'yahooo.com', 'yhoo.com', 'hotmal.com', 'hotnail.com',
  'outlok.com', 'outllok.com', 'iclod.com'
]);

const dnsCache = new Map();

export function getMailConfig() {
  const user = (
    process.env.MAIL_USERNAME ||
    process.env.SMTP_USER ||
    process.env.GMAIL_USER ||
    process.env.EMAIL_USER ||
    ''
  ).trim();
  const pass = (
    process.env.MAIL_PASSWORD ||
    process.env.SMTP_PASS ||
    process.env.GMAIL_PASS ||
    process.env.EMAIL_PASS ||
    ''
  ).replace(/\s+/g, '');
  const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number(process.env.SMTP_PORT || 587);
  return { user, pass, host, port };
}

export function isEmailConfigured() {
  const { user, pass } = getMailConfig();
  return Boolean(
    user &&
    pass &&
    !user.includes('your-email@') &&
    !pass.includes('your-16-char-app-password')
  );
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error('DNS timeout'), { code: 'ETIMEOUT' })), ms))
  ]);
}

export async function validateEmailAddress(rawEmail) {
  if (!rawEmail || !String(rawEmail).trim()) {
    return { valid: false, cleanEmail: '', message: 'Email address is required.' };
  }

  const cleanEmail = String(rawEmail).trim().toLowerCase();
  if (cleanEmail.length > 254 || !EMAIL_PATTERN.test(cleanEmail)) {
    return { valid: false, cleanEmail, message: 'Invalid email format (example: name@gmail.com).' };
  }

  const atIdx = cleanEmail.indexOf('@');
  const local = cleanEmail.slice(0, atIdx);
  const domain = cleanEmail.slice(atIdx + 1);

  if (
    local.startsWith('.') || local.endsWith('.') || local.includes('..') ||
    domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')
  ) {
    return { valid: false, cleanEmail, message: 'Invalid email address syntax.' };
  }

  if (domain === 'local' || domain.endsWith('.local')) {
    return { valid: false, cleanEmail, message: 'Please use a real email address (not @local).' };
  }

  if (COMMON_TYPO_DOMAINS.has(domain)) {
    return { valid: false, cleanEmail, message: `Email domain '${domain}' looks like a typo. Please check the spelling.` };
  }

  if (dnsCache.has(domain)) {
    const ok = dnsCache.get(domain);
    return ok
      ? { valid: true, cleanEmail, message: 'Valid email address.' }
      : { valid: false, cleanEmail, message: `Email domain '${domain}' cannot receive emails.` };
  }

  try {
    const mx = await withTimeout(dns.resolveMx(domain), 900);
    if (Array.isArray(mx) && mx.length > 0) {
      const hasValidMx = mx.some((rec) => rec.exchange && rec.exchange !== '.');
      dnsCache.set(domain, hasValidMx);
      return hasValidMx
        ? { valid: true, cleanEmail, message: 'Valid email address.' }
        : { valid: false, cleanEmail, message: `Domain '${domain}' does not accept emails.` };
    }
  } catch (err) {
    if (err?.code === 'ENOTFOUND' || err?.code === 'ENODATA') {
      try {
        const a = await withTimeout(dns.resolve4(domain), 700);
        if (Array.isArray(a) && a.length > 0) {
          dnsCache.set(domain, true);
          return { valid: true, cleanEmail, message: 'Valid email address.' };
        }
      } catch {
        dnsCache.set(domain, false);
        return { valid: false, cleanEmail, message: `Email domain '${domain}' does not exist.` };
      }
    }
    if (err?.code === 'ETIMEOUT') {
      return { valid: true, cleanEmail, message: 'Email format looks valid.' };
    }
  }

  return { valid: true, cleanEmail, message: 'Valid email address.' };
}

let cachedTransporter = null;
let cachedTransporterKey = '';

function getMailTransporter() {
  const { user, pass, host, port } = getMailConfig();
  const key = `${host}:${port}:${user}:${pass}`;
  if (cachedTransporter && cachedTransporterKey === key) {
    return { transporter: cachedTransporter, user };
  }
  const transportOpts = host.toLowerCase() === 'smtp.gmail.com'
    ? {
        service: 'gmail',
        auth: { user, pass },
        pool: true,
        maxConnections: 2,
        connectionTimeout: 6000,
        greetingTimeout: 6000,
        socketTimeout: 6000
      }
    : {
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
        pool: true,
        maxConnections: 2,
        connectionTimeout: 6000,
        greetingTimeout: 6000,
        socketTimeout: 6000
      };
  cachedTransporter = nodemailer.createTransport(transportOpts);
  cachedTransporterKey = key;
  return { transporter: cachedTransporter, user };
}

export async function sendOtpEmail(toEmail, otp, purposeLabel = 'Email Verification Code') {
  if (!isEmailConfigured()) {
    console.log(`[DEV OTP] ${purposeLabel} for ${toEmail}: ${otp}`);
    return { devMode: true };
  }

  const { transporter, user } = getMailTransporter();
  try {
    await transporter.sendMail({
      from: `"Smart Recipe Planner" <${user}>`,
      to: toEmail,
      subject: `Smart Recipe Planner - ${purposeLabel}`,
      text: `Your verification code is: ${otp}\n\nThis code is valid for 10 minutes. If you did not request this, you can safely ignore this email.`
    });
  } catch (err) {
    console.error('SMTP email send failed:', err?.message || err);
    const wrapped = new Error('Could not send OTP email. Verify MAIL_USERNAME and your 16-char Gmail App Password in environment variables.');
    wrapped.statusCode = 502;
    throw wrapped;
  }

  return { devMode: false };
}
