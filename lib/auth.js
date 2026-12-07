import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { query, getConnectionString } from './db.js';

const scryptAsync = promisify(crypto.scrypt);

export const AUTH_COOKIE_NAME = 'RECIPE_AUTH_TOKEN';
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 7; // 7 days

function getSessionSecret() {
  return (
    process.env.SESSION_SECRET ||
    getConnectionString() ||
    'local-dev-recipe-planner-secret'
  );
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(String(password), salt, 64);
  return `scrypt:${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password, storedHash) {
  if (!password || !storedHash) return false;
  if (!storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, hex] = parts;
  const expected = Buffer.from(hex, 'hex');
  const actual = await scryptAsync(String(password), salt, expected.length);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function signTokenPayload(payloadObj) {
  const encoded = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySignedToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.uid !== 'number' || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookies(req) {
  const raw = req.headers?.cookie || '';
  const map = {};
  if (!raw) return map;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        map[k] = decodeURIComponent(v);
      } catch {
        map[k] = v;
      }
    }
  }
  return map;
}

function isHttpsRequest(req) {
  const proto = req.headers?.['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') return true;
  return Boolean(req.socket?.encrypted);
}

export function setSessionCookie(res, req, user) {
  const token = signTokenPayload({
    uid: Number(user.id),
    tv: Number(user.token_version ?? 1),
    exp: Date.now() + SESSION_MAX_AGE_SEC * 1000
  });
  const attrs = [
    `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_MAX_AGE_SEC}`
  ];
  if (isHttpsRequest(req)) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function clearSessionCookie(res, req) {
  const attrs = [
    `${AUTH_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0'
  ];
  if (isHttpsRequest(req)) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export async function getCurrentUser(req) {
  const cookies = parseCookies(req);
  const token = cookies[AUTH_COOKIE_NAME];
  const payload = verifySignedToken(token);
  if (!payload) return null;

  const { rows } = await query(
    `SELECT id, username, email, pending_email, role, verified, enabled, token_version
     FROM users
     WHERE id = $1 AND enabled = TRUE AND token_version = $2
     LIMIT 1`,
    [payload.uid, payload.tv ?? 1]
  );
  return rows[0] || null;
}

export function generateOtpCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

export function isOtpValid(user, submittedOtp) {
  if (!user || !user.otp || !user.otp_generated_at || !submittedOtp) return false;
  const cleanSubmitted = String(submittedOtp).replace(/\D/g, '');
  if (cleanSubmitted.length !== 6) return false;
  const generatedMs = new Date(user.otp_generated_at).getTime();
  if (!Number.isFinite(generatedMs)) return false;
  const ageMs = Date.now() - generatedMs;
  if (ageMs > 10 * 60 * 1000) return false;
  return String(user.otp) === cleanSubmitted;
}
