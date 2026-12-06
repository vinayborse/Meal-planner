
import { query } from '../lib/db.js';
import {
  clearSessionCookie,
  generateOtpCode,
  getCurrentUser,
  hashPassword,
  isOtpValid,
  setSessionCookie,
  verifyPassword
} from '../lib/auth.js';
import { isEmailConfigured, sendOtpEmail, validateEmailAddress } from '../lib/email.js';
import { getParsedUrl, getSubRoute, readJsonBody, sendJson } from '../lib/http.js';

function attachDevOtp(payload, otp) {
  const configured = isEmailConfigured();
  payload.devMode = !configured;
  if (!configured && otp) {
    payload.devOtp = otp;
  }
  return payload;
}

export default async function handler(req, res) {
  try {
    const method = (req.method || 'GET').toUpperCase();
    const route = getSubRoute(req, 'auth');
    const url = getParsedUrl(req);

    if (method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    // GET /api/auth/check-email?email=...
    if (method === 'GET' && route === 'check-email') {
      const emailParam = url.searchParams.get('email') || '';
      const ev = await validateEmailAddress(emailParam);
      if (!ev.valid) {
        return sendJson(res, 200, { valid: false, available: false, email: ev.cleanEmail, message: ev.message });
      }
      const current = await getCurrentUser(req);
      const { rows } = await query(
        'SELECT id, verified FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1',
        [ev.cleanEmail]
      );
      const existing = rows[0];
      const taken = existing && existing.verified && (!current || existing.id !== current.id);
      if (taken) {
        return sendJson(res, 200, {
          valid: false,
          available: false,
          email: ev.cleanEmail,
          message: 'This email address is already registered.'
        });
      }
      return sendJson(res, 200, {
        valid: true,
        available: true,
        email: ev.cleanEmail,
        message: 'Valid & available email address.'
      });
    }

    // GET /api/auth/me
    if (method === 'GET' && route === 'me') {
      const user = await getCurrentUser(req);
      if (!user) {
        return sendJson(res, 200, { authenticated: false });
      }
      return sendJson(res, 200, {
        authenticated: true,
        id: user.id,
        username: user.username,
        email: user.email || '',
        pendingEmail: user.pending_email || '',
        verified: Boolean(user.verified)
      });
    }

    // POST /api/auth/logout
    if (method === 'POST' && route === 'logout') {
      clearSessionCookie(res, req);
      return sendJson(res, 200, { message: 'Signed out successfully.' });
    }

    const body = await readJsonBody(req);

    // POST /api/auth/register
    if (method === 'POST' && route === 'register') {
      const rawUsername = body.username;
      const rawEmail = body.email;
      const password = body.password;

      if (!rawUsername || String(rawUsername).trim().length < 2) {
        return sendJson(res, 400, { message: 'Username must be at least 2 characters long!' });
      }
      if (!password || String(password).length < 4) {
        return sendJson(res, 400, { message: 'Password must be at least 4 characters long!' });
      }

      const ev = await validateEmailAddress(rawEmail);
      if (!ev.valid) {
        return sendJson(res, 400, { message: ev.message });
      }
      const cleanEmail = ev.cleanEmail;
      const username = String(rawUsername).trim();

      const { rows: emailRows } = await query(
        'SELECT id, verified FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1',
        [cleanEmail]
      );
      const existingByEmail = emailRows[0];
      if (existingByEmail && existingByEmail.verified) {
        return sendJson(res, 400, { message: 'An account with this email already exists.' });
      }

      const { rows: userRows } = await query(
        'SELECT id, verified FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1',
        [username]
      );
      const existingByUser = userRows[0];
      if (existingByUser && (!existingByEmail || existingByUser.id !== existingByEmail.id)) {
        return sendJson(res, 400, {
          message: existingByUser.verified
            ? 'Username is already taken!'
            : 'Username is pending verification on another sign-up.'
        });
      }

      const otp = generateOtpCode();
      const otpNow = new Date();
      const hashed = await hashPassword(password);

      if (existingByEmail) {
        await query(
          `UPDATE users
           SET username = $1, email = $2, pending_email = NULL, password = $3,
               verified = FALSE, enabled = TRUE, otp = $4, otp_generated_at = $5
           WHERE id = $6`,
          [username, cleanEmail, hashed, otp, otpNow, existingByEmail.id]
        );
      } else {
        await query(
          `INSERT INTO users (username, email, password, role, verified, enabled, otp, otp_generated_at)
           VALUES ($1, $2, $3, 'ROLE_USER', FALSE, TRUE, $4, $5)`,
          [username, cleanEmail, hashed, otp, otpNow]
        );
      }

      await sendOtpEmail(cleanEmail, otp, 'Sign-Up Email Verification Code');

      const resp = attachDevOtp({
        requiresVerification: true,
        username,
        email: cleanEmail,
        message: isEmailConfigured()
          ? `Verification code sent to ${cleanEmail}. Enter the 6-digit code to activate your account.`
          : 'Development mode: use the 6-digit verification code below to activate your account.'
      }, otp);
      return sendJson(res, 200, resp);
    }

    // POST /api/auth/verify-signup-otp
    if (method === 'POST' && route === 'verify-signup-otp') {
      const cleanEmail = String(body.email || '').trim().toLowerCase();
      const otp = String(body.otp || '').trim();
      if (!cleanEmail || !otp) {
        return sendJson(res, 400, { message: 'Email and 6-digit verification code are required.' });
      }

      const { rows } = await query(
        'SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1',
        [cleanEmail]
      );
      const user = rows[0];
      if (!user) {
        return sendJson(res, 400, { message: 'Account not found for that email address.' });
      }
      if (!isOtpValid(user, otp)) {
        return sendJson(res, 400, { message: 'Invalid or expired verification code. Please try again or resend a code.' });
      }

      const { rows: updated } = await query(
        `UPDATE users SET verified = TRUE, otp = NULL, otp_generated_at = NULL
         WHERE id = $1
         RETURNING id, username, email, verified, token_version`,
        [user.id]
      );
      const verifiedUser = updated[0];
      setSessionCookie(res, req, verifiedUser);

      return sendJson(res, 200, {
        authenticated: true,
        verified: true,
        id: verifiedUser.id,
        username: verifiedUser.username,
        email: verifiedUser.email || '',
        message: 'Email verified! Welcome to Smart Recipe Planner.'
      });
    }

    // POST /api/auth/resend-signup-otp
    if (method === 'POST' && route === 'resend-signup-otp') {
      const cleanEmail = String(body.email || '').trim().toLowerCase();
      if (!cleanEmail) {
        return sendJson(res, 400, { message: 'Email address is required.' });
      }

      const { rows } = await query('SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1', [cleanEmail]);
      const user = rows[0];
      if (!user) {
        return sendJson(res, 400, { message: 'No pending account found for this email.' });
      }
      if (user.verified) {
        return sendJson(res, 400, { message: 'This email is already verified. Please sign in.' });
      }

      const otp = generateOtpCode();
      await query('UPDATE users SET otp = $1, otp_generated_at = $2 WHERE id = $3', [otp, new Date(), user.id]);
      await sendOtpEmail(user.email, otp, 'Sign-Up Email Verification Code');

      return sendJson(res, 200, attachDevOtp({
        email: user.email,
        message: isEmailConfigured()
          ? `A fresh verification code has been sent to ${user.email}.`
          : 'Fresh development verification code generated.'
      }, otp));
    }

    // POST /api/auth/login
    if (method === 'POST' && route === 'login') {
      const identifier = String(body.username || '').trim();
      const password = String(body.password || '');
      if (!identifier || !password) {
        return sendJson(res, 400, { message: 'Email or username and password are required!' });
      }

      const { rows } = await query(
        `SELECT * FROM users
         WHERE LOWER(username) = LOWER($1) OR LOWER(email) = LOWER($1)
         LIMIT 1`,
        [identifier]
      );
      const user = rows[0];
      if (!user || !(await verifyPassword(password, user.password))) {
        return sendJson(res, 400, { message: 'Invalid email/username or password!' });
      }

      if (!user.verified && user.email) {
        const otp = generateOtpCode();
        await query('UPDATE users SET otp = $1, otp_generated_at = $2 WHERE id = $3', [otp, new Date(), user.id]);
        await sendOtpEmail(user.email, otp, 'Sign-Up Email Verification Code');

        return sendJson(res, 403, attachDevOtp({
          requiresVerification: true,
          email: user.email,
          message: `Your email is not verified yet. Enter the verification code sent to ${user.email}.`
        }, otp));
      }

      setSessionCookie(res, req, user);
      return sendJson(res, 200, {
        message: 'Login successful!',
        id: user.id,
        username: user.username,
        email: user.email || '',
        verified: Boolean(user.verified)
      });
    }

    // POST /api/auth/change-password
    if (method === 'POST' && route === 'change-password') {
      const current = await getCurrentUser(req);
      if (!current) {
        return sendJson(res, 401, { message: 'Please sign in to change your password.' });
      }
      const { currentPassword, newPassword } = body;
      if (!currentPassword) {
        return sendJson(res, 400, { message: 'Current password is required.' });
      }
      if (!newPassword || String(newPassword).length < 4) {
        return sendJson(res, 400, { message: 'New password must be at least 4 characters long.' });
      }
      const { rows } = await query('SELECT password FROM users WHERE id = $1 LIMIT 1', [current.id]);
      const stored = rows[0];
      if (!stored || !(await verifyPassword(currentPassword, stored.password))) {
        return sendJson(res, 400, { message: 'Current password is incorrect.' });
      }
      if (await verifyPassword(newPassword, stored.password)) {
        return sendJson(res, 400, { message: 'New password must be different from your current password.' });
      }
      await query('UPDATE users SET password = $1 WHERE id = $2', [await hashPassword(newPassword), current.id]);
      return sendJson(res, 200, { message: 'Password changed successfully.' });
    }

    // POST /api/auth/update-username
    if (method === 'POST' && route === 'update-username') {
      const current = await getCurrentUser(req);
      if (!current) {
        return sendJson(res, 401, { message: 'Please sign in to update your username.' });
      }
      const cleanUsername = String(body.username || '').trim();
      if (cleanUsername.length < 2) {
        return sendJson(res, 400, { message: 'Username must be at least 2 characters long.' });
      }
      const { rows: existing } = await query(
        'SELECT id FROM users WHERE LOWER(username) = LOWER($1) AND id <> $2 LIMIT 1',
        [cleanUsername, current.id]
      );
      if (existing.length > 0) {
        return sendJson(res, 400, { message: 'That username is already taken.' });
      }
      await query('UPDATE users SET username = $1 WHERE id = $2', [cleanUsername, current.id]);
      return sendJson(res, 200, { message: 'Username updated successfully!', username: cleanUsername });
    }

    // POST /api/auth/request-email-change
    if (method === 'POST' && route === 'request-email-change') {
      const current = await getCurrentUser(req);
      if (!current) {
        return sendJson(res, 401, { message: 'Please sign in to update your email address.' });
      }
      const ev = await validateEmailAddress(body.email);
      if (!ev.valid) {
        return sendJson(res, 400, { message: ev.message });
      }
      const newEmail = ev.cleanEmail;
      if (current.email && current.email.toLowerCase() === newEmail && current.verified) {
        return sendJson(res, 400, { message: 'That email is already your verified account email.' });
      }
      const { rows: taken } = await query(
        'SELECT id, verified FROM users WHERE LOWER(email) = LOWER($1) AND id <> $2 LIMIT 1',
        [newEmail, current.id]
      );
      if (taken[0] && taken[0].verified) {
        return sendJson(res, 400, { message: 'This email address is already linked to another account.' });
      }

      const otp = generateOtpCode();
      await query(
        'UPDATE users SET pending_email = $1, otp = $2, otp_generated_at = $3 WHERE id = $4',
        [newEmail, otp, new Date(), current.id]
      );
      await sendOtpEmail(newEmail, otp, 'Confirm New Email Address');

      return sendJson(res, 200, attachDevOtp({
        pendingEmail: newEmail,
        message: isEmailConfigured()
          ? `Verification code sent to ${newEmail}. Enter the 6-digit code to finish updating your email.`
          : `Verification code generated for ${newEmail}. Enter the code below to confirm the change.`
      }, otp));
    }

    // POST /api/auth/verify-email-change
    if (method === 'POST' && route === 'verify-email-change') {
      const current = await getCurrentUser(req);
      if (!current) {
        return sendJson(res, 401, { message: 'Please sign in to verify your new email.' });
      }
      const { rows } = await query('SELECT * FROM users WHERE id = $1 LIMIT 1', [current.id]);
      const user = rows[0];
      if (!user || !user.pending_email) {
        return sendJson(res, 400, { message: 'No pending email change found. Request a new code first.' });
      }
      if (!isOtpValid(user, body.otp)) {
        return sendJson(res, 400, { message: 'Invalid or expired verification code.' });
      }

      const { rows: taken } = await query(
        'SELECT id, verified FROM users WHERE LOWER(email) = LOWER($1) AND id <> $2 LIMIT 1',
        [user.pending_email, user.id]
      );
      if (taken[0] && taken[0].verified) {
        return sendJson(res, 400, { message: 'This email was claimed by another account.' });
      }

      const finalEmail = user.pending_email;
      await query(
        `UPDATE users
         SET email = $1, pending_email = NULL, verified = TRUE, otp = NULL, otp_generated_at = NULL
         WHERE id = $2`,
        [finalEmail, user.id]
      );

      return sendJson(res, 200, {
        email: finalEmail,
        verified: true,
        message: 'Email address verified and updated successfully!'
      });
    }

    // POST /api/auth/forgot-password
    if (method === 'POST' && route === 'forgot-password') {
      const idVal = String(body.identifier || body.email || body.username || '').trim();
      if (!idVal) {
        return sendJson(res, 400, { message: 'Enter your registered email or username.' });
      }
      const { rows } = await query(
        idVal.includes('@')
          ? 'SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1'
          : 'SELECT * FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1',
        [idVal]
      );
      const user = rows[0];
      if (!user || !user.email) {
        return sendJson(res, 400, { message: 'No verified email account found for that identifier.' });
      }

      const otp = generateOtpCode();
      await query('UPDATE users SET otp = $1, otp_generated_at = $2 WHERE id = $3', [otp, new Date(), user.id]);
      await sendOtpEmail(user.email, otp, 'Password Reset OTP');

      return sendJson(res, 200, attachDevOtp({
        email: user.email,
        message: isEmailConfigured()
          ? `Password reset code sent to ${user.email}.`
          : `Password reset code generated for ${user.email}.`
      }, otp));
    }

    // POST /api/auth/reset-password
    if (method === 'POST' && route === 'reset-password') {
      const email = String(body.email || '').trim().toLowerCase();
      const otp = String(body.otp || '').trim();
      const newPassword = String(body.newPassword || '');
      if (!email || !otp) {
        return sendJson(res, 400, { message: 'Email and 6-digit verification code are required.' });
      }
      if (newPassword.length < 4) {
        return sendJson(res, 400, { message: 'New password must be at least 4 characters long.' });
      }

      const { rows } = await query('SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1', [email]);
      const user = rows[0];
      if (!user || !isOtpValid(user, otp)) {
        return sendJson(res, 400, { message: 'Invalid or expired reset code.' });
      }

      await query(
        `UPDATE users
         SET password = $1, verified = TRUE, otp = NULL, otp_generated_at = NULL, token_version = token_version + 1
         WHERE id = $2`,
        [await hashPassword(newPassword), user.id]
      );
      return sendJson(res, 200, { message: 'Password reset successful! You can now sign in.' });
    }

    // DELETE /api/auth/account
    if (method === 'DELETE' && route === 'account') {
      const current = await getCurrentUser(req);
      if (!current) {
        return sendJson(res, 401, { message: 'Please sign in to delete your account.' });
      }
      const password = String(body.password || '');
      if (!password) {
        return sendJson(res, 400, { message: 'Password confirmation is required to delete your account.' });
      }
      const { rows } = await query('SELECT password FROM users WHERE id = $1 LIMIT 1', [current.id]);
      if (!rows[0] || !(await verifyPassword(password, rows[0].password))) {
        return sendJson(res, 400, { message: 'Incorrect password. Account was not deleted.' });
      }

      await query('DELETE FROM users WHERE id = $1', [current.id]);
      clearSessionCookie(res, req);
      return sendJson(res, 200, { message: 'Your account and saved data have been permanently deleted.' });
    }

    return sendJson(res, 404, { message: `Unknown auth route: ${route}` });
  } catch (err) {
    console.error('Auth API error:', err);
    return sendJson(res, err?.statusCode || 500, { message: err?.message || 'Internal server error' });
  }
}
