-- ============================================================
-- TELE MANAS 2.0 — COMPLETE DATABASE SCHEMA
-- PostgreSQL 15+
-- Ministry of Health and Family Welfare, Government of India
-- ============================================================

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";   -- for fuzzy text search

-- ─── ENUMS ───────────────────────────────────────────────────────────────────

CREATE TYPE user_role        AS ENUM ('user', 'peer_listener', 'counsellor', 'psychiatrist', 'admin', 'researcher');
CREATE TYPE session_status   AS ENUM ('pending', 'active', 'completed', 'escalated', 'emergency');
CREATE TYPE risk_level       AS ENUM ('low', 'moderate', 'high', 'crisis');
CREATE TYPE channel_type     AS ENUM ('voice', 'whatsapp', 'app_chat', 'app_video', 'ivr');
CREATE TYPE language_code    AS ENUM (
  'hi','en','bn','te','mr','ta','ur','gu','kn','ml','or','pa','as',
  'mai','bho','kok','doi','ks','ne','sa','sat','mni'
);  -- All 22 scheduled languages
CREATE TYPE gender_type      AS ENUM ('male','female','non_binary','prefer_not_to_say');
CREATE TYPE mood_score       AS ENUM ('1','2','3','4','5');

-- ─── USERS ───────────────────────────────────────────────────────────────────

CREATE TABLE users (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  abha_id           VARCHAR(17) UNIQUE,              -- Ayushman Bharat Health Account ID (format: XX-XXXX-XXXX-XXXX)
  phone             VARCHAR(15) UNIQUE NOT NULL,
  phone_verified    BOOLEAN DEFAULT FALSE,
  email             VARCHAR(255) UNIQUE,
  full_name         VARCHAR(255),
  display_name      VARCHAR(100),                    -- name shown in app (can be pseudonym)
  gender            gender_type,
  date_of_birth     DATE,
  state_code        CHAR(2),                         -- ISO 3166-2:IN state codes
  district          VARCHAR(100),
  preferred_language language_code DEFAULT 'hi',
  role              user_role DEFAULT 'user',
  is_active         BOOLEAN DEFAULT TRUE,
  is_anonymous      BOOLEAN DEFAULT FALSE,           -- anonymous mode - no PII stored
  consent_research  BOOLEAN DEFAULT FALSE,           -- consent to use anonymised data for research
  consent_given_at  TIMESTAMPTZ,
  last_login        TIMESTAMPTZ,
  created_at        TIMESTAMPTZ DEFAULT NOW(),
  updated_at        TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_users_phone       ON users(phone);
CREATE INDEX idx_users_abha        ON users(abha_id) WHERE abha_id IS NOT NULL;
CREATE INDEX idx_users_state       ON users(state_code);
CREATE INDEX idx_users_role        ON users(role);

-- ─── USER WELLNESS PROFILES ───────────────────────────────────────────────────

CREATE TABLE wellness_profiles (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id         UUID REFERENCES users(id) ON DELETE CASCADE,
  baseline_phq9   SMALLINT,          -- PHQ-9 depression screener score (0-27)
  baseline_gad7   SMALLINT,          -- GAD-7 anxiety screener score (0-21)
  primary_concerns TEXT[],           -- ['sleep', 'grief', 'work_stress', ...]
  medications     TEXT,              -- encrypted - current psychiatric medications
  past_treatment  BOOLEAN,
  emergency_contact_name  VARCHAR(255),
  emergency_contact_phone VARCHAR(15),
  mantra_text     TEXT,              -- personalised SwaSamvaad mantra
  mantra_language language_code,
  mantra_streak   INT DEFAULT 0,
  mantra_last_used TIMESTAMPTZ,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id)
);

-- ─── PEER LISTENERS (SAATHI) ──────────────────────────────────────────────────

CREATE TABLE listeners (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id             UUID REFERENCES users(id) ON DELETE CASCADE,
  is_available        BOOLEAN DEFAULT FALSE,
  languages           language_code[] NOT NULL,
  specialisations     TEXT[],                       -- ['grief','anxiety','family','addiction',...]
  gender              gender_type,
  state_code          CHAR(2),
  certification_level SMALLINT DEFAULT 0,          -- 0=trainee, 1=certified, 2=senior, 3=trainer
  certification_date  DATE,
  total_sessions      INT DEFAULT 0,
  avg_rating          NUMERIC(3,2) DEFAULT 0.00,
  total_earnings_paise BIGINT DEFAULT 0,            -- stored in paise (1 INR = 100 paise)
  bank_account        TEXT,                         -- encrypted
  upi_id              VARCHAR(255),
  available_from      TIME,
  available_to        TIME,
  available_days      SMALLINT[],                   -- 0=Sun, 1=Mon ... 6=Sat
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  updated_at          TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id)
);

CREATE INDEX idx_listeners_available ON listeners(is_available) WHERE is_available = TRUE;
CREATE INDEX idx_listeners_languages ON listeners USING GIN(languages);
CREATE INDEX idx_listeners_state     ON listeners(state_code);

-- ─── SESSIONS ────────────────────────────────────────────────────────────────

CREATE TABLE sessions (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  session_code      VARCHAR(12) UNIQUE NOT NULL,    -- human-readable: TM-2026-XXXXXX
  user_id           UUID REFERENCES users(id),
  listener_id       UUID REFERENCES listeners(id),
  channel           channel_type NOT NULL,
  language          language_code,
  status            session_status DEFAULT 'pending',
  risk_level        risk_level DEFAULT 'low',
  ai_handled        BOOLEAN DEFAULT FALSE,           -- TRUE if ASMI resolved without human
  escalated_to_clinical BOOLEAN DEFAULT FALSE,
  escalated_to_psychiatrist BOOLEAN DEFAULT FALSE,
  started_at        TIMESTAMPTZ,
  ended_at          TIMESTAMPTZ,
  duration_seconds  INT,
  user_rating       SMALLINT CHECK (user_rating BETWEEN 1 AND 5),
  user_feedback     TEXT,
  ai_emotion_scores JSONB,                          -- {joy:0.1, sadness:0.7, anxiety:0.6, ...}
  ai_risk_flags     TEXT[],                         -- ['suicidal_ideation','self_harm',...]
  session_summary   TEXT,                           -- AI-generated summary for records
  recording_path    TEXT,                           -- encrypted S3/object-store path
  recording_consent BOOLEAN DEFAULT FALSE,
  created_at        TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_sessions_user      ON sessions(user_id);
CREATE INDEX idx_sessions_listener  ON sessions(listener_id);
CREATE INDEX idx_sessions_status    ON sessions(status);
CREATE INDEX idx_sessions_risk      ON sessions(risk_level);
CREATE INDEX idx_sessions_created   ON sessions(created_at);

-- ─── MOOD LOGS ───────────────────────────────────────────────────────────────

CREATE TABLE mood_logs (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID REFERENCES users(id) ON DELETE CASCADE,
  session_id  UUID REFERENCES sessions(id),
  mood        mood_score NOT NULL,                  -- 1=very bad, 5=great
  notes       TEXT,
  logged_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_mood_user ON mood_logs(user_id, logged_at);

-- ─── MANTRA PRACTICE LOGS ────────────────────────────────────────────────────

CREATE TABLE mantra_logs (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id       UUID REFERENCES users(id) ON DELETE CASCADE,
  pre_mood      SMALLINT,      -- mood before mantra (1-5)
  post_mood     SMALLINT,      -- mood after mantra (1-5)
  duration_sec  SMALLINT,      -- seconds spent on practice
  triggered_by  VARCHAR(50),   -- 'scheduled','ai_detected','manual'
  practised_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_mantra_user ON mantra_logs(user_id, practised_at);

-- ─── COMMUNITY MANTRA WALL ────────────────────────────────────────────────────

CREATE TABLE mantra_wall (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  mantra_text     TEXT NOT NULL,
  language        language_code,
  resonance_count INT DEFAULT 0,
  is_approved     BOOLEAN DEFAULT FALSE,   -- moderated by AI + human
  is_featured     BOOLEAN DEFAULT FALSE,
  shared_at       TIMESTAMPTZ DEFAULT NOW()
  -- NOTE: no user_id — fully anonymous
);

-- ─── LISTENER RATINGS ────────────────────────────────────────────────────────

CREATE TABLE listener_ratings (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  session_id  UUID REFERENCES sessions(id) ON DELETE CASCADE UNIQUE,
  listener_id UUID REFERENCES listeners(id),
  rating      SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  feedback    TEXT,
  rated_at    TIMESTAMPTZ DEFAULT NOW()
);

-- ─── LISTENER PAYMENTS ───────────────────────────────────────────────────────

CREATE TABLE listener_payments (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  listener_id     UUID REFERENCES listeners(id),
  session_id      UUID REFERENCES sessions(id),
  amount_paise    INT NOT NULL,
  platform_fee    INT NOT NULL,                -- 10% commission
  net_paise       INT NOT NULL,
  payment_method  VARCHAR(20),                 -- 'upi','bank_transfer'
  payment_ref     VARCHAR(100),
  status          VARCHAR(20) DEFAULT 'pending',
  paid_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

-- ─── AI CONVERSATION HISTORY ─────────────────────────────────────────────────

CREATE TABLE ai_messages (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  session_id    UUID REFERENCES sessions(id) ON DELETE CASCADE,
  role          VARCHAR(10) NOT NULL,          -- 'user' or 'assistant'
  content       TEXT NOT NULL,
  language      language_code,
  emotion_tags  JSONB,                         -- AI emotion analysis of this message
  risk_score    NUMERIC(4,3),                  -- 0.000 to 1.000
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_ai_messages_session ON ai_messages(session_id, created_at);

-- ─── RESEARCH DATA (ANONYMISED) ───────────────────────────────────────────────

CREATE TABLE research_snapshots (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  snapshot_date   DATE NOT NULL,
  state_code      CHAR(2),
  district        VARCHAR(100),
  age_band        VARCHAR(10),                  -- '18-25','26-35','36-50','51+'
  gender          gender_type,
  language        language_code,
  concern_type    TEXT,
  risk_level      risk_level,
  session_count   INT,
  avg_mood_pre    NUMERIC(3,2),
  avg_mood_post   NUMERIC(3,2),
  ai_resolution_rate NUMERIC(5,4),
  mantra_adoption_rate NUMERIC(5,4),
  created_at      TIMESTAMPTZ DEFAULT NOW()
  -- NOTE: No individual PII — district is lowest granularity
);

-- ─── ABHA SYNC LOG ───────────────────────────────────────────────────────────

CREATE TABLE abha_sync_log (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID REFERENCES users(id),
  abha_id     VARCHAR(17),
  sync_type   VARCHAR(30),                     -- 'pull_profile','push_summary','link_account'
  status      VARCHAR(20),
  payload     JSONB,
  synced_at   TIMESTAMPTZ DEFAULT NOW()
);

-- ─── AUDIT LOG ───────────────────────────────────────────────────────────────

CREATE TABLE audit_log (
  id          BIGSERIAL PRIMARY KEY,
  actor_id    UUID,
  actor_role  user_role,
  action      VARCHAR(100),
  entity      VARCHAR(50),
  entity_id   UUID,
  ip_address  INET,
  user_agent  TEXT,
  details     JSONB,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_audit_actor  ON audit_log(actor_id);
CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id);
CREATE INDEX idx_audit_time   ON audit_log(created_at);

-- ─── TRIGGERS: auto-update updated_at ────────────────────────────────────────

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_users_updated           BEFORE UPDATE ON users           FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_wellness_updated        BEFORE UPDATE ON wellness_profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_listeners_updated       BEFORE UPDATE ON listeners        FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ─── TRIGGER: update listener avg_rating after each rating ───────────────────

CREATE OR REPLACE FUNCTION refresh_listener_rating()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE listeners
  SET avg_rating = (SELECT ROUND(AVG(rating)::numeric, 2) FROM listener_ratings WHERE listener_id = NEW.listener_id),
      total_sessions = (SELECT COUNT(*) FROM listener_ratings WHERE listener_id = NEW.listener_id)
  WHERE id = NEW.listener_id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_refresh_rating AFTER INSERT OR UPDATE ON listener_ratings
  FOR EACH ROW EXECUTE FUNCTION refresh_listener_rating();

-- ─── VIEW: national mental health dashboard ────────────────────────────────────

CREATE OR REPLACE VIEW v_national_dashboard AS
SELECT
  s.created_at::DATE                               AS session_date,
  u.state_code,
  s.channel,
  s.language,
  s.risk_level,
  s.ai_handled,
  COUNT(*)                                          AS session_count,
  AVG(s.duration_seconds)                           AS avg_duration_sec,
  AVG(s.user_rating)                                AS avg_rating,
  SUM(CASE WHEN s.escalated_to_clinical THEN 1 ELSE 0 END) AS clinical_escalations,
  SUM(CASE WHEN s.escalated_to_psychiatrist THEN 1 ELSE 0 END) AS psych_escalations
FROM sessions s
JOIN users u ON s.user_id = u.id
WHERE s.status = 'completed'
GROUP BY 1, 2, 3, 4, 5, 6;

-- ─── GRANT PERMISSIONS ───────────────────────────────────────────────────────

-- App user (read/write normal operations)
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO tm_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO tm_app;

-- Research user (read-only, only anonymised tables)
GRANT SELECT ON research_snapshots, v_national_dashboard, mantra_wall TO tm_researcher;

-- Admin user (full access)
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO tm_admin;
