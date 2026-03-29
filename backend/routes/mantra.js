/**
 * TELE MANAS 2.0 — MANTRA (SWASAMVAAD) ROUTES
 * Personal mantra management, practice logging, streak tracking, wall
 */
const express = require('express');
const { authenticate } = require('./auth');

module.exports = function mantraRouter(db, cache, logger) {
  const router = express.Router();
  router.use(authenticate);

  // GET /api/mantra/my — Get user's mantra and streak
  router.get('/my', async (req, res) => {
    const wp = await db.query(
      `SELECT mantra_text, mantra_language, mantra_streak, mantra_last_used
       FROM wellness_profiles WHERE user_id=$1`,
      [req.user.sub]
    );
    res.json(wp.rows[0] || { mantra_text: null, mantra_streak: 0 });
  });

  // PUT /api/mantra/save — Save personalised mantra
  router.put('/save', async (req, res) => {
    const { mantra_text, mantra_language } = req.body;
    await db.query(
      `INSERT INTO wellness_profiles (user_id, mantra_text, mantra_language)
       VALUES ($1,$2,$3)
       ON CONFLICT (user_id) DO UPDATE SET mantra_text=$2, mantra_language=$3`,
      [req.user.sub, mantra_text, mantra_language]
    );
    res.json({ saved: true });
  });

  // POST /api/mantra/practice — Log a mantra practice session
  router.post('/practice', async (req, res) => {
    const { pre_mood, post_mood, duration_sec, triggered_by = 'manual' } = req.body;
    const userId = req.user.sub;

    await db.query(
      `INSERT INTO mantra_logs (user_id,pre_mood,post_mood,duration_sec,triggered_by)
       VALUES ($1,$2,$3,$4,$5)`,
      [userId, pre_mood, post_mood, duration_sec, triggered_by]
    );

    // Update streak
    const lastPractice = await db.query(
      `SELECT mantra_last_used, mantra_streak FROM wellness_profiles WHERE user_id=$1`,
      [userId]
    );
    const profile = lastPractice.rows[0];
    const today   = new Date().toDateString();
    const lastDay = profile?.mantra_last_used
      ? new Date(profile.mantra_last_used).toDateString() : null;

    let newStreak = 1;
    if (lastDay) {
      const yesterday = new Date(Date.now() - 86400000).toDateString();
      newStreak = (lastDay === yesterday || lastDay === today)
        ? (profile.mantra_streak || 0) + (lastDay === today ? 0 : 1)
        : 1;
    }

    await db.query(
      `UPDATE wellness_profiles SET mantra_streak=$1, mantra_last_used=NOW()
       WHERE user_id=$2`,
      [newStreak, userId]
    );

    // Compute lift for personalised insight
    const lift = post_mood && pre_mood ? Math.round(((post_mood - pre_mood) / 5) * 100) : null;

    res.json({ streak: newStreak, mood_lift_pct: lift, message: streakMessage(newStreak) });
  });

  // GET /api/mantra/insights — Personal analytics
  router.get('/insights', async (req, res) => {
    const result = await db.query(
      `SELECT
         COUNT(*) as total_practices,
         ROUND(AVG(pre_mood),2) as avg_pre_mood,
         ROUND(AVG(post_mood),2) as avg_post_mood,
         ROUND(AVG(post_mood - pre_mood),2) as avg_lift,
         ROUND(AVG(duration_sec)) as avg_duration_sec
       FROM mantra_logs WHERE user_id=$1`,
      [req.user.sub]
    );
    res.json(result.rows[0]);
  });

  // GET /api/mantra/wall — Community mantra wall (anonymous)
  router.get('/wall', async (req, res) => {
    const result = await db.query(
      `SELECT id, mantra_text, language, resonance_count, shared_at
       FROM mantra_wall WHERE is_approved=TRUE
       ORDER BY is_featured DESC, resonance_count DESC LIMIT 30`
    );
    res.json(result.rows);
  });

  // POST /api/mantra/wall — Share mantra anonymously
  router.post('/wall', async (req, res) => {
    const { mantra_text, language } = req.body;
    // AI moderation check (async — starts approved=false)
    const result = await db.query(
      `INSERT INTO mantra_wall (mantra_text, language) VALUES ($1,$2) RETURNING id`,
      [mantra_text, language]
    );
    res.status(201).json({ id: result.rows[0].id, status: 'pending_moderation' });
  });

  // POST /api/mantra/wall/:id/resonate — Like/resonate with a mantra
  router.post('/wall/:id/resonate', async (req, res) => {
    await db.query(
      `UPDATE mantra_wall SET resonance_count=resonance_count+1 WHERE id=$1`,
      [req.params.id]
    );
    res.json({ ok: true });
  });

  return router;
};

function streakMessage(streak) {
  if (streak >= 90) return 'Extraordinary! 90-day Mantra Master 🏆';
  if (streak >= 30) return 'Amazing! 30-day streak achieved 🌟';
  if (streak >= 7)  return `${streak} days strong! Keep going 💪`;
  if (streak >= 2)  return `${streak}-day streak! Building a great habit 🌿`;
  return 'Great start! Come back tomorrow to build your streak.';
}
