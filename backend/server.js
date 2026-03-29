/**
 * TELE MANAS 2.0 — MAIN API SERVER
 * Node.js + Express + PostgreSQL + Redis
 * Government of India · Ministry of Health and Family Welfare
 * Technical Architecture by: Hemen Parekh (hemenparekh.ai)
 *
 * Run: node server.js
 * Requires: npm install express pg redis dotenv helmet cors express-rate-limit winston
 */

require('dotenv').config();
const express      = require('express');
const helmet       = require('helmet');
const cors         = require('cors');
const rateLimit    = require('express-rate-limit');
const winston      = require('winston');
const { Pool }     = require('pg');
const redis        = require('redis');

// ─── Logger ──────────────────────────────────────────────────────────────────
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
    new winston.transports.File({ filename: 'logs/combined.log' }),
    new winston.transports.Console({ format: winston.format.simple() }),
  ],
});

// ─── Database Pool ────────────────────────────────────────────────────────────
const db = new Pool({
  host:     process.env.DB_HOST     || 'localhost',
  port:     process.env.DB_PORT     || 5432,
  database: process.env.DB_NAME     || 'telemanas2',
  user:     process.env.DB_USER     || 'tm_admin',
  password: process.env.DB_PASSWORD || '',
  max: 20, idleTimeoutMillis: 30000, connectionTimeoutMillis: 2000,
});

// ─── Redis Client ─────────────────────────────────────────────────────────────
const cache = redis.createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379' });
cache.on('error', err => logger.error('Redis error', { err }));
cache.connect();

// ─── App ──────────────────────────────────────────────────────────────────────
const app = express();
app.use(helmet());
app.use(cors({ origin: process.env.ALLOWED_ORIGINS?.split(',') || '*' }));
app.use(express.json({ limit: '10mb' }));

// Rate limiting — protect the API
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 200 });
app.use('/api/', limiter);

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/health', async (req, res) => {
  try {
    await db.query('SELECT 1');
    await cache.ping();
    res.json({ status: 'ok', time: new Date().toISOString() });
  } catch (err) {
    res.status(503).json({ status: 'degraded', error: err.message });
  }
});

// ─── Route Modules ────────────────────────────────────────────────────────────
app.use('/api/auth',      require('./routes/auth')(db, cache, logger));
app.use('/api/users',     require('./routes/users')(db, cache, logger));
app.use('/api/sessions',  require('./routes/sessions')(db, cache, logger));
app.use('/api/ai',        require('./routes/ai')(db, cache, logger));
app.use('/api/listeners', require('./routes/listeners')(db, cache, logger));
app.use('/api/mantra',    require('./routes/mantra')(db, cache, logger));
app.use('/api/analytics', require('./routes/analytics')(db, cache, logger));
app.use('/api/admin',     require('./routes/admin')(db, cache, logger));
app.use('/api/abha',      require('./routes/abha')(db, cache, logger));

// ─── Global Error Handler ─────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  logger.error('Unhandled error', { err: err.message, path: req.path });
  res.status(500).json({ error: 'Internal server error', ref: req.id });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => logger.info(`Tele MANAS 2.0 API running on port ${PORT}`));

module.exports = { app, db, cache };
