/**
 * TELE MANAS 2.0 — AUTH ROUTES
 * OTP-based authentication via SMS (no password required)
 * JWT access token (15 min) + refresh token (30 days)
 */

const express = require('express');
const jwt     = require('jsonwebtoken');
const crypto  = require('crypto');

const JWT_SECRET  = process.env.JWT_SECRET;
const JWT_REFRESH = process.env.JWT_REFRESH_SECRET;
const OTP_TTL     = 300;   // 5 minutes in seconds

module.exports = (db, cache, logger) => {
  const router = express.Router();

  // ── POST /api/auth/request-otp ──────────────────────────────────────────────
  // Step 1: User enters phone number → system sends OTP via SMS
  router.post('/request-otp', async (req, res) => {
    const { phone } = req.body;
    if (!phone || !/^\+91[6-9]\d{9}$/.test(phone)) {
      return res.status(400).json({ error: 'Valid Indian mobile number required' });
    }
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const key = `otp:${phone}`;
    await cache.setEx(key, OTP_TTL, otp);

    // Send via SMS gateway (stub — replace with actual provider: MSG91, Textlocal, etc.)
    await sendSMS(phone, `Your Tele MANAS OTP is ${otp}. Valid for 5 minutes. Do not share.`);
    logger.info('OTP sent', { phone: phone.slice(-4) });   // log only last 4 digits
    res.json({ message: 'OTP sent', expires_in: OTP_TTL });
  });

  // ── POST /api/auth/verify-otp ───────────────────────────────────────────────
  // Step 2: User submits OTP → receive JWT tokens
  router.post('/verify-otp', async (req, res) => {
    const { phone, otp } = req.body;
    const stored = await cache.get(`otp:${phone}`);
    if (!stored || stored !== otp) {
      return res.status(401).json({ error: 'Invalid or expired OTP' });
    }
    await cache.del(`otp:${phone}`);

    // Find or create user
    let result = await db.query(
      `INSERT INTO users (phone, phone_verified) VALUES ($1, TRUE)
       ON CONFLICT (phone) DO UPDATE SET phone_verified=TRUE, last_login=NOW()
       RETURNING id, role, preferred_language, full_name`,
      [phone]
    );
    const user = result.rows[0];

    const accessToken  = jwt.sign({ sub: user.id, role: user.role }, JWT_SECRET,  { expiresIn: '15m' });
    const refreshToken = jwt.sign({ sub: user.id },                  JWT_REFRESH, { expiresIn: '30d' });

    // Store refresh token hash in Redis
    const hash = crypto.createHash('sha256').update(refreshToken).digest('hex');
    await cache.setEx(`refresh:${user.id}`, 30 * 24 * 3600, hash);

    res.json({ access_token: accessToken, refresh_token: refreshToken, user });
  });

  // ── POST /api/auth/refresh ──────────────────────────────────────────────────
  router.post('/refresh', async (req, res) => {
    const { refresh_token } = req.body;
    try {
      const decoded = jwt.verify(refresh_token, JWT_REFRESH);
      const hash    = crypto.createHash('sha256').update(refresh_token).digest('hex');
      const stored  = await cache.get(`refresh:${decoded.sub}`);
      if (!stored || stored !== hash) return res.status(401).json({ error: 'Invalid token' });

      const user = await db.query('SELECT id, role FROM users WHERE id=$1', [decoded.sub]);
      if (!user.rows.length) return res.status(401).json({ error: 'User not found' });

      const newAccess = jwt.sign({ sub: decoded.sub, role: user.rows[0].role }, JWT_SECRET, { expiresIn: '15m' });
      res.json({ access_token: newAccess });
    } catch {
      res.status(401).json({ error: 'Token expired or invalid' });
    }
  });

  // ── POST /api/auth/logout ───────────────────────────────────────────────────
  router.post('/logout', authenticate, async (req, res) => {
    await cache.del(`refresh:${req.user.sub}`);
    res.json({ message: 'Logged out' });
  });

  return router;
};

// ─── Middleware: authenticate JWT ─────────────────────────────────────────────
function authenticate(req, res, next) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return res.status(401).json({ error: 'No token' });
  try {
    req.user = jwt.verify(header.slice(7), process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
}

// ─── SMS gateway stub ─────────────────────────────────────────────────────────
async function sendSMS(phone, message) {
  // Replace with: MSG91, Textlocal, AWS SNS, or NIC SMS gateway
  if (process.env.NODE_ENV === 'development') {
    console.log(`[SMS STUB] To ${phone}: ${message}`);
    return;
  }
  // Production: POST to SMS provider API
}

module.exports.authenticate = authenticate;
