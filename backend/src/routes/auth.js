import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { db } from '../db/index.js';
import { signToken } from '../utils/jwt.js';
import { authCookieOptions, SESSION_COOKIE } from '../utils/cookies.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts, try again later.' },
});

// Registration is a public, unauthenticated endpoint that writes to the DB — rate-limit harder
// than login to prevent mass fake-account creation (see the admin approval flow in specification.md).
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many sign-up requests from this address, try again later.' },
});

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

const SUCCESS_MESSAGE = 'An administrator must approve your account before you can sign in.';

router.post('/register', registerLimiter, (req, res) => {
  const { username, email, password, confirmPassword, website } = req.body || {};

  // Honeypot: a hidden field real users never fill in, but bots blindly fill every input.
  // Pretend success without creating anything, so scripted spam can't tell it was rejected.
  if (website) {
    return res.status(201).json({ message: SUCCESS_MESSAGE });
  }

  if (!username || !email || !password || !confirmPassword) {
    return res.status(400).json({ error: 'All fields are required.' });
  }
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Invalid email.' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'The password must be at least 8 characters long.' });
  }
  if (password !== confirmPassword) {
    return res.status(400).json({ error: 'The passwords do not match.' });
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ? OR username = ?').get(email, username);
  if (existing) {
    return res.status(409).json({ error: 'An account with this email or username already exists.' });
  }

  const password_hash = bcrypt.hashSync(password, 12);
  const info = db.prepare(`INSERT INTO users (username, email, password_hash, role, status)
    VALUES (?, ?, ?, 'user', 'pending')`).run(username, email, password_hash);

  res.status(201).json({
    id: info.lastInsertRowid,
    message: SUCCESS_MESSAGE,
  });
});

router.post('/login', loginLimiter, (req, res) => {
  const { identifier, password } = req.body || {};
  if (!identifier || !password) {
    return res.status(400).json({ error: 'Login and password are required.' });
  }

  const user = db.prepare('SELECT * FROM users WHERE email = ? OR username = ?').get(identifier, identifier);
  if (!user) {
    return res.status(401).json({ error: 'Wrong login or password.' });
  }

  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    return res.status(423).json({ error: 'Account temporarily locked after several failed attempts. Try again later.' });
  }

  const valid = bcrypt.compareSync(password, user.password_hash);
  if (!valid) {
    const attempts = user.failed_login_attempts + 1;
    const lockedUntil = attempts >= 5
      ? new Date(Date.now() + 15 * 60 * 1000).toISOString()
      : null;
    db.prepare('UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?')
      .run(attempts, lockedUntil, user.id);
    return res.status(401).json({ error: 'Wrong login or password.' });
  }

  if (user.status === 'pending') {
    return res.status(403).json({ error: 'Your account is waiting for an administrator to approve it.' });
  }
  if (user.status === 'refused') {
    return res.status(403).json({ error: 'Your sign-up was refused.' });
  }
  if (user.status === 'disabled') {
    return res.status(403).json({ error: 'Your account has been disabled.' });
  }

  db.prepare('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?').run(user.id);

  const token = signToken(user);
  res.cookie(SESSION_COOKIE, token, authCookieOptions());
  res.json({
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      avatar: user.avatar,
      language: user.language,
      discord_webhook_url: user.discord_webhook_url,
      discord_message_template: user.discord_message_template,
    },
  });
});

router.post('/logout', (req, res) => {
  const { maxAge, ...options } = authCookieOptions();
  res.clearCookie(SESSION_COOKIE, options);
  res.json({ message: 'Signed out.' });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

export default router;
