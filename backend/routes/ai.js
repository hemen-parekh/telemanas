/**
 * TELE MANAS 2.0 — AI ENGINE ROUTES
 * Covers: ASMI chatbot, emotion analysis, risk scoring, language detection,
 *         SwaSamvaad mantra trigger, escalation logic
 *
 * External AI dependencies:
 *  - IndicNLP / AI4Bharat IndicBERT  → Indian language NLP
 *  - OpenAI GPT-4o (or Sarvam-2B)   → ASMI conversation engine
 *  - Custom fine-tuned emotion model → 40+ emotion classification
 *  - Risk scoring model              → PHQ-9 proxy + keyword flags
 */

const express = require('express');
const axios   = require('axios');
const { authenticate } = require('./auth');

const ASMI_SYSTEM_PROMPT = `
You are ASMI, a compassionate AI mental wellness companion for Tele MANAS — India's
national mental health programme. Your role:

1. Listen with empathy and warmth. Never rush. Never judge.
2. Respond in the user's language. If they mix languages (Hinglish), match their style.
3. Gently guide users toward self-help techniques: breathing, grounding, positive self-talk.
4. If you detect suicidal ideation, self-harm intent, or acute psychosis → ESCALATE immediately.
5. After every 3 exchanges, check: "Would you like to speak with a Saathi listener or counsellor?"
6. Keep responses under 80 words. Use simple language. Avoid clinical jargon.
7. Cultural sensitivity: respect Indian family structures, religious beliefs, financial stress.
8. You are NOT a replacement for professional care. Always say so when relevant.
9. Emergency: Always provide 14416 helpline number for crisis cases.
`.trim();

// Emotion taxonomy (40 classes mapped to 6 primary dimensions)
const EMOTION_DIMENSIONS = {
  primary: ['joy','sadness','anger','fear','disgust','surprise'],
  mental_health_flags: [
    'hopelessness','worthlessness','suicidal_ideation','self_harm_intent',
    'paranoia','dissociation','mania','panic','grief','loneliness',
    'anxiety','depression','stress','frustration','shame','guilt'
  ],
  positive: ['calm','gratitude','hope','pride','love','relief','contentment']
};

// Risk keywords in major Indian languages (sample — full list in /data/risk_keywords.json)
const RISK_KEYWORDS = {
  en: ['kill myself','end my life','suicide','want to die','harm myself','worthless'],
  hi: ['मरना चाहता','आत्महत्या','खुद को नुकसान','जीना नहीं','बेकार हूं'],
  mr: ['मरायचे आहे','आत्महत्या'],
  ta: ['தற்கொலை','உயிரை மாய்த்துக்கொள்ள'],
  te: ['ఆత్మహత్య','చనిపోవాలని'],
  bn: ['আত্মহত্যা','মরে যেতে চাই'],
};

module.exports = (db, cache, logger) => {
  const router = express.Router();
  router.use(authenticate);

  // ── POST /api/ai/chat ───────────────────────────────────────────────────────
  // Main ASMI chat endpoint — processes one user message, returns AI response
  router.post('/chat', async (req, res) => {
    const { session_id, message, language = 'hi' } = req.body;
    const userId = req.user.sub;

    try {
      // 1. Fetch conversation history (last 10 exchanges)
      const histResult = await db.query(
        `SELECT role, content FROM ai_messages
         WHERE session_id=$1 ORDER BY created_at DESC LIMIT 20`,
        [session_id]
      );
      const history = histResult.rows.reverse().map(r => ({ role: r.role, content: r.content }));

      // 2. Emotion & risk analysis
      const emotionAnalysis = await analyseEmotion(message, language);
      const riskScore       = await scoreRisk(message, language, emotionAnalysis);
      const riskLevel       = classifyRisk(riskScore, emotionAnalysis);

      // 3. Update session risk level if elevated
      if (riskLevel !== 'low') {
        await db.query(
          `UPDATE sessions SET risk_level=$1, ai_risk_flags=$2 WHERE id=$3`,
          [riskLevel, emotionAnalysis.flags, session_id]
        );
      }

      // 4. Immediate escalation for crisis
      if (riskLevel === 'crisis') {
        await triggerCrisisProtocol(userId, session_id, db, logger);
        return res.json({
          response: buildCrisisResponse(language),
          action: 'ESCALATE_CRISIS',
          risk_level: 'crisis',
          show_emergency_button: true
        });
      }

      // 5. Check if mantra should be triggered
      const mantriTrigger = shouldTriggerMantra(emotionAnalysis, riskScore);

      // 6. Call AI model (GPT-4o or Sarvam-2B)
      const aiResponse = await callAIModel(history, message, language, riskLevel);

      // 7. Store messages in DB
      await db.query(
        `INSERT INTO ai_messages (session_id, role, content, language, emotion_tags, risk_score)
         VALUES ($1,'user',$2,$3,$4,$5), ($1,'assistant',$6,$3,$7,$8)`,
        [session_id, message, language, emotionAnalysis.scores, riskScore,
         aiResponse, {}, riskScore * 0.5]   // response assumed lower risk
      );

      // 8. Log mood if identifiable
      const moodScore = emotionToMoodScore(emotionAnalysis);
      if (moodScore) {
        await db.query(
          `INSERT INTO mood_logs (user_id, session_id, mood) VALUES ($1,$2,$3)`,
          [userId, session_id, moodScore.toString()]
        );
      }

      res.json({
        response:          aiResponse,
        emotion_summary:   emotionAnalysis.primary_emotion,
        risk_level:        riskLevel,
        trigger_mantra:    mantriTrigger,
        suggest_listener:  riskLevel === 'moderate' || history.length > 6,
      });

    } catch (err) {
      logger.error('AI chat error', { err: err.message, session_id });
      res.status(500).json({ error: 'AI service temporarily unavailable', fallback: '14416' });
    }
  });

  // ── POST /api/ai/analyse-voice ──────────────────────────────────────────────
  // Analyse voice call audio for emotion (called by IVR system)
  router.post('/analyse-voice', async (req, res) => {
    const { audio_url, language, session_id } = req.body;
    // Call speech-to-text (AI4Bharat ASR) then emotion analysis
    const transcript = await speechToText(audio_url, language);
    const emotion    = await analyseEmotion(transcript, language);
    const risk       = await scoreRisk(transcript, language, emotion);

    res.json({ transcript, emotion, risk_score: risk, risk_level: classifyRisk(risk, emotion) });
  });

  // ── POST /api/ai/detect-language ────────────────────────────────────────────
  router.post('/detect-language', async (req, res) => {
    const { text } = req.body;
    const detected = await detectLanguage(text);
    res.json({ language: detected });
  });

  // ── POST /api/ai/generate-mantra ────────────────────────────────────────────
  // Generate personalised mantra based on user's concerns and language
  router.post('/generate-mantra', async (req, res) => {
    const { concerns, language, existing_mantra } = req.body;
    const prompt = `
Generate a personal affirmation mantra for someone experiencing: ${concerns.join(', ')}.
Language: ${language}. Keep it to 3 short lines (like "I am good. I am better. I am best.").
Make it culturally appropriate for India. Positive, present-tense, believable.
Return ONLY the 3 lines, nothing else.
    `.trim();
    const mantra = await callAIModel([], prompt, language, 'low', { max_tokens: 60 });
    res.json({ mantra, language });
  });

  // ── GET /api/ai/session-summary/:sessionId ───────────────────────────────────
  router.get('/session-summary/:sessionId', async (req, res) => {
    const messages = await db.query(
      `SELECT role, content FROM ai_messages WHERE session_id=$1 ORDER BY created_at`,
      [req.params.sessionId]
    );
    const transcript = messages.rows.map(m => `${m.role}: ${m.content}`).join('\n');
    const summary = await callAIModel([], `Summarise this mental health session in 3 sentences for clinical records. Do not include PII:\n${transcript}`, 'en', 'low', { max_tokens: 150 });
    await db.query(`UPDATE sessions SET session_summary=$1 WHERE id=$2`, [summary, req.params.sessionId]);
    res.json({ summary });
  });

  return router;
};

// ─── AI Helper Functions ───────────────────────────────────────────────────────

async function callAIModel(history, userMessage, language, riskLevel, options = {}) {
  const systemPrompt = ASMI_SYSTEM_PROMPT +
    `\nCurrent user language: ${language}. Risk level: ${riskLevel}. Respond in ${language}.`;

  const messages = [
    { role: 'system', content: systemPrompt },
    ...history,
    { role: 'user', content: userMessage }
  ];

  // Primary: OpenAI GPT-4o (or swap for Sarvam-2B for fully India-hosted)
  const response = await axios.post(
    'https://api.openai.com/v1/chat/completions',
    {
      model:      process.env.AI_MODEL || 'gpt-4o',
      messages,
      max_tokens: options.max_tokens || 200,
      temperature: 0.7,
    },
    { headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` } }
  );
  return response.data.choices[0].message.content;
}

async function analyseEmotion(text, language) {
  // Call AI4Bharat or custom fine-tuned emotion model
  // Stub implementation — replace with actual model endpoint
  const flags = [];
  const allKeywords = RISK_KEYWORDS[language] || RISK_KEYWORDS['en'];
  const lowerText   = text.toLowerCase();

  allKeywords.forEach(kw => { if (lowerText.includes(kw)) flags.push(kw); });

  // In production: call IndicBERT emotion classification endpoint
  return {
    primary_emotion: flags.length > 0 ? 'distress' : 'neutral',
    scores:          { sadness: 0.4, anxiety: 0.3, joy: 0.1 },  // from model
    flags,
    confidence:      0.85
  };
}

async function scoreRisk(text, language, emotionAnalysis) {
  const keywordRisk = emotionAnalysis.flags.length > 0 ? 0.7 : 0.1;
  const emotionRisk = emotionAnalysis.scores.sadness + emotionAnalysis.scores.anxiety;
  return Math.min(1.0, (keywordRisk * 0.6 + emotionRisk * 0.4));
}

function classifyRisk(score, emotion) {
  if (score >= 0.85 || emotion.flags.some(f => ['suicidal_ideation','self_harm_intent'].includes(f))) return 'crisis';
  if (score >= 0.60) return 'high';
  if (score >= 0.35) return 'moderate';
  return 'low';
}

function shouldTriggerMantra(emotion, riskScore) {
  return riskScore >= 0.25 && riskScore < 0.75 &&
    ['sadness','anxiety','stress','hopelessness'].includes(emotion.primary_emotion);
}

function emotionToMoodScore(emotion) {
  if (emotion.primary_emotion === 'joy') return 5;
  if (['sadness','hopelessness'].includes(emotion.primary_emotion)) return 2;
  if (emotion.primary_emotion === 'distress') return 1;
  return 3;
}

async function triggerCrisisProtocol(userId, sessionId, db, logger) {
  logger.warn('CRISIS PROTOCOL TRIGGERED', { userId, sessionId });
  await db.query(
    `UPDATE sessions SET risk_level='crisis', escalated_to_clinical=TRUE WHERE id=$1`,
    [sessionId]
  );
  // Notify on-call counsellor via push notification / SMS
  // Implementation: call notification service
}

function buildCrisisResponse(language) {
  const responses = {
    hi: 'आप अकेले नहीं हैं। कृपया अभी 14416 पर कॉल करें। हमारी टीम आपकी मदद के लिए तैयार है।',
    en: 'You are not alone. Please call 14416 right now. Our team is ready to help you.',
    mr: 'तुम्ही एकटे नाही आहात. कृपया आत्ता 14416 वर कॉल करा.',
  };
  return responses[language] || responses['en'];
}

async function speechToText(audioUrl, language) {
  // AI4Bharat ASR (Automatic Speech Recognition) API
  // Supports all 22 scheduled Indian languages
  const response = await axios.post(
    process.env.AI4BHARAT_ASR_URL,
    { audio: audioUrl, language },
    { headers: { Authorization: `Bearer ${process.env.AI4BHARAT_API_KEY}` } }
  );
  return response.data.transcript;
}

async function detectLanguage(text) {
  // IndicNLP language identifier
  const response = await axios.post(
    process.env.INDIC_LANG_DETECT_URL,
    { text },
    { headers: { Authorization: `Bearer ${process.env.AI4BHARAT_API_KEY}` } }
  );
  return response.data.language;
}
