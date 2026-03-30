# Tele MANAS 2.0 — Source Code

 

**National Tele Mental Health Programme of India — Version 2.0**

*Ministry of Health and Family Welfare, Government of India*

 

---

 

## Conceptualised & Architected by

 

**Hemen Parekh** (Age 92) | Mumbai

- Blog: http://myblogepage.blogspot.com

- Website: https://www.hemenparekh.ai

- Original concept blog (July 2016): http://myblogepage.blogspot.com/2016/07/share-your-soul-outsourcing-unlimited.html

 

---

 

## What is Tele MANAS 2.0?

 

This repository contains the proposed technical blueprint and source code for

upgrading India's existing Tele MANAS mental health helpline (14416) into a

comprehensive, AI-powered mental wellness platform.

 

Key innovations over the current version:

 

- **ASMI 2.0** — Emotion-aware AI chatbot supporting 22 Indian languages

- **Saathi Listener Network** — Trained volunteer peer listeners (solving

  the acute shortage of qualified mental health practitioners in India)

- **SwaSamvaad Module** — Positive self-talk / personal mantra engine,

  inspired by neuroscience research on how self-talk rewires the brain

- **Risk Scoring Engine** — Real-time detection of suicidal ideation with

  automatic escalation to clinical counsellors

- **ABHA Integration** — Linked to Ayushman Bharat Health Account for

  continuity of care

- **National MH Observatory** — Anonymised data analytics dashboard for

  Ministry policymakers and NIMHANS researchers

 

---

 

## Repository Structure

```

telemanas/

├── backend/

│   ├── server.js              # Main API server (Node.js + Express)

│   ├── .env.template          # Environment configuration template

│   ├── database/

│   │   └── schema.sql         # Complete PostgreSQL schema (18 tables)

│   └── routes/

│       ├── auth.js            # OTP authentication + JWT tokens

│       ├── ai.js              # ASMI chatbot, emotion AI, risk scoring

│       ├── sessions.js        # Session lifecycle + listener payments

│       └── mantra.js          # SwaSamvaad module (streaks, wall, insights)

└── mobile/

    └── App.js                 # React Native mobile app (iOS + Android)

```

 

---

 

## Technology Stack

 

| Layer | Technology |

|---|---|

| Backend API | Node.js 20 + Express.js |

| Database | PostgreSQL 15 |

| Cache | Redis 7 |

| AI Chatbot | GPT-4o / Sarvam-2B (India-hosted) |

| Indian Language NLP | AI4Bharat IndicBERT / IndicASR |

| Mobile App | React Native (iOS + Android) |

| Cloud | NIC Meghraj (data sovereignty) |

 

---

 

## Implementation Timeline

 

- **25 weeks** to national launch

- **~5,360 man-hours** across 6 phases

- **Estimated cost**: ₹1.15 – 1.47 Crore (Phases 1–5)

- **Team**: 15 specialists

 

Full implementation blueprint available on request.

 

---

 

## Licence

 

This code is offered freely to the Government of India for the benefit

of the mental health of every Indian citizen. No commercial rights reserved.

 

*"I am Good. I am Better. I am Best."*

— SwaSamvaad Mantra, Tele MANAS 2.0