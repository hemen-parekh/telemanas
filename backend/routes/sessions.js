/**
 * TELE MANAS 2.0 — SESSIONS ROUTES
 * Create, manage and close counselling sessions
 */

const express = require('express');
const { authenticate } = require('./auth');
const crypto = require('crypto');

function generateSessionCode() {
  const year  = new Date().getFullYear();
  const rand  = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `TM-${year}-${rand}`;
}

module.exports = function sessionsRouter(db, cache, logger) {
  const router = express.Router();
  router.use(authenticate);

  // POST /api/sessions — Create new session
  router.post('/', async (req, res) => {
    const { channel = 'app_chat', language = 'hi', listener_id } = req.body;
    const userId = req.user.sub;

    const code = generateSessionCode();
    const result = await db.query(
      `INSERT INTO sessions (session_code, user_id, listener_id, channel, language, status, started_at)
       VALUES ($1,$2,$3,$4,$5,'active',NOW())
       RETURNING id, session_code, started_at`,
      [code, userId, listener_id || null, channel, language]
    );
    const session = result.rows[0];

    // Cache active session for real-time lookup
    await cache.setEx(`session:${session.id}`, 3600, JSON.stringify({ userId, listenerId: listener_id, channel }));

    logger.info('Session created', { sessionId: session.id, channel });
    res.status(201).json(session);
  });

  // GET /api/sessions/:id — Get session details
  router.get('/:id', async (req, res) => {
    const result = await db.query(
      `SELECT s.*, u.display_name as user_name, l.id as listener_user_id
       FROM sessions s
       JOIN users u ON s.user_id = u.id
       LEFT JOIN listeners l ON s.listener_id = l.id
       WHERE s.id=$1 AND (s.user_id=$2 OR $3='admin')`,
      [req.params.id, req.user.sub, req.user.role]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Session not found' });
    res.json(result.rows[0]);
  });

  // PATCH /api/sessions/:id/end — End session
  router.patch('/:id/end', async (req, res) => {
    const { user_rating, user_feedback, recording_consent } = req.body;

    const result = await db.query(
      `UPDATE sessions
       SET status='completed', ended_at=NOW(),
           duration_seconds=EXTRACT(EPOCH FROM (NOW()-started_at))::INT,
           user_rating=$2, user_feedback=$3, recording_consent=$4
       WHERE id=$1 RETURNING *`,
      [req.params.id, user_rating, user_feedback, recording_consent]
    );

    // Trigger AI summary generation (async)
    // await generateSessionSummary(req.params.id);

    // Trigger listener payment if applicable
    if (result.rows[0].listener_id) {
      await calculateListenerPayment(result.rows[0], db);
    }

    await cache.del(`session:${req.params.id}`);
    res.json(result.rows[0]);
  });

  // GET /api/sessions/history — User's past sessions
  router.get('/user/history', async (req, res) => {
    const { page = 1, limit = 20 } = req.query;
    const offset = (page - 1) * limit;
    const result = await db.query(
      `SELECT s.id, s.session_code, s.channel, s.language, s.status,
              s.started_at, s.duration_seconds, s.user_rating, s.risk_level
       FROM sessions s
       WHERE s.user_id=$1 ORDER BY s.created_at DESC LIMIT $2 OFFSET $3`,
      [req.user.sub, limit, offset]
    );
    res.json({ sessions: result.rows, page: +page });
  });

  return router;
};

async function calculateListenerPayment(session, db) {
  if (!session.duration_seconds || session.duration_seconds < 300) return; // min 5 min
  const ratePerSecond = 3; // ₹0.03/sec ≈ ₹108/hour in paise
  const grossPaise    = Math.floor(session.duration_seconds * ratePerSecond);
  const feePaise      = Math.floor(grossPaise * 0.10);
  const netPaise      = grossPaise - feePaise;

  await db.query(
    `INSERT INTO listener_payments (listener_id,session_id,amount_paise,platform_fee,net_paise,status)
     VALUES ($1,$2,$3,$4,$5,'pending')`,
    [session.listener_id, session.id, grossPaise, feePaise, netPaise]
  );

  await db.query(
    `UPDATE listeners SET total_earnings_paise=total_earnings_paise+$1 WHERE id=$2`,
    [netPaise, session.listener_id]
  );
}
