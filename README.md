<p align="center">
  <img src="docs/images/banner.jpg" alt="Illustration: the Synapsed logo beside a ranked table of customer problems, each with an impact bar and a Negative tone pill" width="820">
</p>
<p align="center"><sub>Illustration. The real screens are on the <a href="https://synapsed-web.vercel.app">landing page</a>, drawn from a sample campaign.</sub></p>

<h1 align="center">Synapsed</h1>

<p align="center"><b>Turn interviews, support tickets and survey answers into ranked pain points, a roadmap and PRDs, with a real customer quote behind every claim. Built for product teams.</b></p>

| Site | API | Frontend | Backend |
|---|---|---|---|
| [synapsed-web.vercel.app](https://synapsed-web.vercel.app) | [synapsed-api.vercel.app](https://synapsed-api.vercel.app) (`GET /health`) | React 19, TypeScript, Vite, Tailwind CSS 4 | FastAPI, Neon Postgres with pgvector, LangGraph |

> **Short on time?** Start here:
> - [Evaluation results](evals/results/RESULTS.md): hybrid search against vector and keyword search on labelled questions, grounding and prompt-injection checks, and what each finding changed.
> - [`retrieval.py`](backend/ai_pipeline/retrieval.py): vector plus full-text search, merged with Reciprocal Rank Fusion. [`chunking.py`](backend/app/ingestion/chunking.py): how sources are split ([why](#chunking-and-search)).
> - [`clustering.py`](backend/ai_pipeline/analysis/clustering.py): the tool-calling agent that places unclear pain points, with a step limit and a fallback. [`providers.py`](backend/ai_pipeline/providers.py): the provider chain and its failover.

---

## Contents

- [Features](#features)
  - [A closer look](#a-closer-look)
- [Using it](#using-it)
- [How it works](#how-it-works)
  - [Architecture](#architecture)
  - [An analysis run](#an-analysis-run)
  - [Where the model is, and where it is not](#where-the-model-is-and-where-it-is-not)
  - [Chunking and search](#chunking-and-search)
  - [Who can see what](#who-can-see-what)
- [Evaluation](#evaluation)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
  - [Requirements](#requirements)
  - [Database](#database)
  - [Backend](#backend)
  - [Frontend](#frontend)
  - [Environment variables](#environment-variables)
  - [Tests](#tests)
- [Deployment](#deployment)
- [Project structure](#project-structure)
- [Security and privacy](#security-and-privacy)
- [Limitations](#limitations)
- [Issues and credits](#issues-and-credits)
- [License](#license)

---

## Features

| Area | What it does |
|---|---|
| **Knowledge Vault** | Upload text, Markdown, JSON, PDF, images, audio, CSV and Excel files. Add web research (a search and up to 10 pages), Hacker News threads and GitHub issues. Everything lands in a staging area first and is only analysed once you approve it. |
| **Personal-detail scrub** | Names, emails and phone numbers are replaced with tokens such as `<PERSON>` before any text is stored or sent to a model. |
| **Source quality** | Each source gets a 0 to 100 trust score with the reasons that lowered it, and near-duplicates of an approved source are flagged. |
| **Analysis** | An agent pipeline reads each approved source, extracts pain points and feature requests, checks every quote against the stored text, groups them into themes and ranks them. The run streams its steps as they happen. |
| **Business Impact and ICE** | A theme's impact is segment weight times severity, so the customer groups you value count more. Roadmap items are scored Impact x Confidence x Ease. |
| **Problem space** | Every pain point and feature request with its quote, searchable and filtered by theme, segment, severity, kind and tone, paged, and downloadable as a CSV of everything that matches. |
| **Roadmap board** | A Now / Next / Later board you can drag, with a PRD that can be drafted for any card. A PRD's evidence section is built from the stored quotes, not written by the model. |
| **Chat with your data** | Ask a question and get an answer with numbered citations that open the source passage. Retrieval combines vector search and keyword search, and each passage read is labelled by how it was found. |
| **Personas (optional)** | One persona per customer segment, written from that segment's own evidence. You can talk to one in chat, and personas show up in PRDs, roadmap cards and the executive report. Nothing depends on them. |
| **Insights Studio** | Charts built from a validated spec (the model picks from fixed lists and never writes SQL). Up to 20 dashboards per campaign as tabs, each with its last 20 saved versions, and your own arrangement on top. Export one as a `.synds` file and import it into another campaign or workspace. |
| **Scenario** | A weekly trend forecast and a what-if on segment weights, labelled as estimates, plus a list of themes that changed lately. |
| **Executive report** | One page for stakeholders: health score with its working, numbers, top themes with a recommendation, priority matrix and Now / Next / Later. Download it as a PDF, send it to Notion or share it as a read-only link that lasts 1, 7, 30 or 90 days. Owners and PMs can refresh it. |
| **Laboratory** | A workflow builder for the analysis pipeline, with run history and replay. Like dashboards, workflows are tabs (up to 20 per campaign) with versions, and export to and import from `.synfl` files. |
| **Teams** | Workspaces with the roles owner, PM, researcher and viewer. Owners and PMs invite people by an emailed link (valid 7 days, works once; if the email fails the link is shown once to copy) and change or remove members from Settings, Members. Also notifications, an opt-in weekly email, and per-workspace Jira and Notion connections. |
| **English and Malay** | Sources are language-detected, Malay names are found with a local model, and non-English text goes down a different provider chain that includes a Malay and Tamil specialist model (SEA-LION). |
| **Your own models** | An owner can point a workspace at any OpenAI-compatible endpoint from Settings, AI models. Synapsed tests it first (chat, JSON, tool calls, 768-number embeddings, and optionally images and transcription), re-reads the stored sources with the new embedding model, and then sends that workspace's model calls nowhere else. |
| **Demo sandbox** | A finished sample campaign loaded from files with no model calls, in English and Malay. |

### A closer look

These are illustrations, not screenshots. They were drawn from the landing page's examples, which use the sample campaign of an invented finance app, so the numbers on them are that sample's and small text is left as placeholder lines.

| | |
|---|---|
| <img src="docs/images/feature-problem-space.jpg" alt="Illustration: a ranked theme table with impact bars, and a heatmap of which customer segments raise which theme" width="400"> | <img src="docs/images/feature-insights-studio.jpg" alt="Illustration: a dashboard with a chart prompt bar, a bar chart of themes by weighted pain points, a sentiment-by-segment chart and an insights count" width="400"> |
| **Problem space.** Themes ranked by customer weight times severity, and who raises what. | **Insights Studio.** Ask for a chart in plain words; click a bar to filter the rest. |
| <img src="docs/images/feature-workflow-builder.jpg" alt="Illustration: a canvas with Source, Filter, Themes, Chart and Roadmap steps joined by lines, each marked Done" width="400"> | <img src="docs/images/feature-roadmap-board.jpg" alt="Illustration: Now, Next and Later columns of roadmap cards, each with an ICE score" width="400"> |
| **Laboratory.** Join steps on a canvas and see each result inside its step. | **Roadmap board.** Now, Next and Later, scored by impact, confidence and ease. |
| <img src="docs/images/feature-executive-report.jpg" alt="Illustration: a one-page executive report with a health gauge, number cards, top themes and a Now, Next, Later strip" width="400"> | |
| **Executive report.** Health, the numbers, the top themes and the plan on one page. | |

---

## Using it

Open [synapsed-web.vercel.app](https://synapsed-web.vercel.app). What a visitor can reach:

| Address | What it is |
|---|---|
| `/` | The landing page. Its examples (dashboard, problem space, charts, workflow builder, board, executive report) are the real components on a frozen sample, so nothing is saved and the API is not called |
| `/signup`, `/login` | Create an account or sign in with email or Google |
| `/dashboard` | Your campaign's overview. A new campaign offers the demo sandbox so every screen has data to look at |
| `/shared/<token>` | A read-only executive report or dashboard shared by a link that expires. No account needed |
| `/invite/<token>` | An invitation to join a workspace. Signed out, it asks you to sign in and brings you back; signed in, one button joins |
| `/docs`, `/docs/<page>` | The documentation: six groups of pages with search, an outline of each page, and previous and next links. No account needed |
| `/privacy`, `/terms` | The privacy policy and terms |

Roughly: add sources in the Vault and approve them, run the analysis, then read the problem space, arrange charts in the Insights Studio, plan on the board, and share the executive report.

---

## How it works

### Architecture

```mermaid
flowchart LR
  U["Browser<br/>React single-page app"]

  subgraph Vercel
    FE["Frontend project<br/>static build + /neon-auth proxy"]
    API["API project<br/>FastAPI in a container · sin1"]
  end

  DB[("Neon Postgres<br/>data · vectors · row-level security")]
  AUTH["Neon Auth<br/>sign-in and tokens"]
  OBJ[("Neon Object Storage<br/>uploaded files")]
  LLM["Model providers<br/>Groq · Gemini · SEA-LION"]
  GH["GitHub Actions<br/>weekly email schedule"]
  EXT["Jira · Notion"]

  U --> FE
  U -->|"JSON + event streams"| API
  U -->|"presigned uploads"| OBJ
  FE --> AUTH
  API --> DB
  API --> OBJ
  API --> LLM
  API --> EXT
  GH -->|"POST /api/v1/cron/weekly-digest"| API
```

| Piece | Runs in | Job |
|---|---|---|
| `frontend/` | Vercel (Vite build) | The app, plus `api/neon-auth.ts`, a small proxy that keeps sign-in on the app's own origin and checks the Cloudflare Turnstile token when its secret is set |
| `backend/app/api/` | Vercel container function | The REST API. One router per area: sources, ingestion, runs, insights, chat, personas, PRDs, report, executive report, shares, workspaces, integrations and more |
| `backend/ai_pipeline/` | Inside the API | The analysis graph, retrieval, extraction, scoring, forecasting, chat, PRD and persona writers, and the provider chain |
| `backend/app/ingestion/` | Inside the API | Parsing, cleaning, chunking, OCR, transcription, web research, quality scoring |
| `schema.sql` | Neon Postgres | All tables and the row-level security policies, in numbered sections |
| `.github/workflows/weekly-digest.yml` | GitHub Actions | Calls the API every Monday 01:00 UTC to send the opt-in weekly email |
| `.github/workflows/prune-api-deployments.yml` | GitHub Actions | Daily, deletes all but the newest two API deployments and their container images, so they stay under the 10 GB storage limit |

### An analysis run

A run executes inside one request and streams its trace as Server-Sent Events, because a serverless function stops working when the response ends. Each request takes one batch of sources (4 by default, so a batch fits in the 300-second request limit even when grouping calls the agent) and the closing summary says how many are still waiting, so the browser calls again until none remain.

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant G as Analysis graph
  participant D as Postgres

  B->>A: POST /api/v1/analyze (one batch)
  A->>G: select approved, unread sources
  G->>G: extract pain points with quotes
  G->>G: embed, then cluster into themes
  G->>G: name themes, score, build roadmap
  G-->>A: a trace event per step
  A-->>B: event stream (steps, then a summary)
  A->>D: every event is also stored for run history
  B->>A: again, while the summary says sources remain
```

The graph is `select -> extract -> embed -> cluster -> name_themes -> score -> roadmap`, built with LangGraph for control flow and streaming. The nodes call the project's own provider layer, so no LangChain model wrappers are used.

Every step, model call and agent turn is stored, and the Laboratory shows it under the Analyse step's **Run details**: the model, tokens, time, prompt and reply, and any provider the chain moved past. The demo campaign includes one real run, recorded on four of its sources (`backend/data/demo/recorded_run.json`, made by `backend/scripts/record_demo_run.py`). One of its close calls, as recorded:

```json
{
  "input": {
    "pain_point": "Reconciliation is painful and support took four days to reply about my bank sync problem.",
    "candidates": [
      {"label": "Bank connection drops silently", "similarity": 0.866},
      {"label": "Bank matching is unreliable", "similarity": 0.85},
      {"label": "Missing accounting and payroll integrations", "similarity": 0.821}
    ]
  },
  "output": {"step": 1, "tool": "append_pain_point", "arguments": {"theme_id": "<Bank connection drops silently>"}}
}
```

The nearest theme was at 0.866, between the new-theme line (0.81) and the join line (0.90), so code did not decide and the agent did. It weighed a sync failure against a matching problem and put the pain point with the bank connection. Theme ids are shortened to their labels here.

### Where the model is, and where it is not

The model is used where language is the job, and kept out of the numbers.

| Step | Done by | Why |
|---|---|---|
| Pain points and quotes | One model call per source | The free tiers cannot afford a call per chunk. Each quote is checked against the stored text, so an invented quote is dropped. |
| Which theme a pain point joins | Similarity in code for clear cases, a tool-using agent for the unclear middle, a plain similarity rule if the agent runs out of steps or every provider fails | Cheap and predictable where it can be, with judgement only where needed |
| Business Impact, ICE, health score, forecast, anomalies | Plain code | The same data always gives the same numbers |
| Summaries and forecast narrative | Model, then checked | Text that states a figure not in the data is dropped |
| Persona quotes and PRD evidence | Real stored quotes attached in code | The model only picks evidence numbers |
| Search | Vectors plus Postgres full text over passage text and source titles, merged with Reciprocal Rank Fusion. Keywords are used only for words that are rare in the campaign, the vector search keeps looking past other campaigns' passages, and if the question can't be embedded it falls back to keywords alone | Embeddings blur feature names and short Malay words, keywords catch them; common words ("install", "using") match everything and would push the right source down |

A request goes down a provider chain (`groq-fast, gemini, sealion` for English, `gemini, sealion, groq-fast` otherwise). A provider is skipped when it is not configured, cooling down after a rate limit, or would have to wait too long, and is abandoned for the next one on errors or an empty reply. A workspace that uses its own endpoint has no chain: the endpoint answers or the request fails with its error, so its research never reaches a shared provider.

### Chunking and search

An approved source is split into passages for search and chat (`backend/app/ingestion/chunking.py`):

| Choice | Value | Why |
|---|---|---|
| Size | Up to 1,200 characters | A few paragraphs of an interview or a whole support ticket: enough for a quote and its context. The chat reads 6 passages, so its sources stay around 7,200 characters |
| Overlap | 150 characters | A sentence cut at a boundary still appears whole in one of the two passages |
| Where it breaks | A paragraph break, else a line break, else a sentence end, never before half the size | Passages end on whole thoughts instead of mid-sentence |
| Offsets | Exact start and end in the stored text | A citation in chat opens the source at the quoted words |

The size and overlap were measured after the fact: on the larger eval corpus, 600-character passages were no better and needed 78% more of them, while 2,000-character passages, and to a lesser degree no overlap, ranked worse in vector search, so 1,200 / 150 stays ([results](evals/results/RESULTS.md#chunk-size-and-overlap)).

Each passage is embedded with `gemini-embedding-001` at 768 dimensions into an HNSW index, and its text and its source's title get stored full-text search columns. Extraction does not use these passages: it reads a whole source in one call, or in 6,000-character windows with 400 characters of overlap when the source is longer.

A question is searched both ways, each list's top 12 is merged with Reciprocal Rank Fusion (k = 60), and the chat gets the top 6. Why it is built that way, and the numbers behind each choice, are under [Evaluation](#evaluation).

### Who can see what

Every tenant table carries a workspace, and the API connects as a database role that row-level security applies to. Each request runs in a transaction that sets the signed-in user, so a query cannot read another workspace's rows even if the API code forgot a filter. Row-level security only knows whether you are a member; what a member may do is checked by the API on every write, and the screens hide the controls a role cannot use.

| Can | Owner | PM | Researcher | Viewer |
|---|---|---|---|---|
| Read everything, chat, own Studio layout, export files | Yes | Yes | Yes | Yes |
| Add, approve, reject and edit sources, run analysis, write personas and PRDs | Yes | Yes | Yes | No |
| Move or edit roadmap cards, save dashboards and workflows, share, refresh the executive report, send to Jira or Notion | Yes | Yes | No | No |
| Create campaigns, load the demo, change settings and connections, invite people, change or remove members | Yes | Yes | No | No |
| Change or remove an owner | Yes | No | No | No |

A workspace always keeps one owner: the last owner cannot leave or be demoted. People join by invitation. An owner or PM enters an email and a role; the person gets a link that works once, for 7 days, and only if they sign in with that address. Membership changes go through database functions (`list_members`, `accept_invite`, `set_member_role`, `remove_member`), because the API's database role cannot read other people's rows or the auth users.

---

## Evaluation

Search and chat are measured with the scripts in [`evals/`](evals/README.md). The full report, with the experiments that were not shipped, is [evals/results/RESULTS.md](evals/results/RESULTS.md).

On the demo campaign (58 hand-labelled questions, 53 with an answer in the sources; run of 2026-12-14):

| Search | Right source first | In the 6 passages the chat reads | MRR |
|---|---|---|---|
| Hybrid (what the app uses) | 85% | 98% | 0.90 |
| Vector only | 70% | 94% | 0.79 |
| Keyword only | 62% | 81% | 0.70 |

What the measurements changed:

| Finding | Change |
|---|---|
| A question about "ticket 5130" was refused because keyword search dropped digit-only words | Keep numbers and search source titles (PR #234) |
| On 361 passages from 60 READMEs the hybrid lost to vector alone (76% against 82% first place), because common words matched almost every passage | Keyword search uses only words that are rare in the campaign; the hybrid went to 78-81% with 93-94% in the top 6 (PR #240) |
| With 20,165 passages, a mid-sized campaign got 13% recall from the vector index, and keyword search took 493 ms for a large campaign | Iterative index scan: 98% recall (PR #238). Text-search columns per campaign: 27 ms (PR #236) |
| An instruction hidden in a source was obeyed in 12 of 16 runs | Each source is fenced in the prompt and marked as never an instruction: 0 of 12 (PR #246) |

The chat's answers are checked through the real answer code: on 15 questions, 10 of 10 answerable ones were answered with a citation to an expected source, all 30 citations matched the source's exact words, and 5 of 5 questions with no answer were refused.

Chat with tools, on 10 questions about counts, segments and the roadmap (three runs each, 2026-12-14):

| | Tools off | Tools on |
|---|---|---|
| Correct answers | 0 of 30 | 28 of 30 |
| Refused | 20 of 30 | 0 of 30 |
| Right tool chosen, with valid arguments | (no tools) | 28 of 30 |
| Tokens per answer (median) | about 1,000 | about 4,900 |

Without tools the chat refused, or invented a count from the passages it read ("16 distinct themes" for a campaign with 7) while citing real quotes. The usual grounding questions did not get worse with tools. As first shipped, tools got 19 of 30; the eval showed why (counting search results instead of reading the theme data, answers without their figure, empty answers after a lookup), and the fixes are measured step by step in the [full report](evals/results/RESULTS.md#chat-with-tools). Adding five analysis tools (forecast, what-if, recent changes, opportunity matrix, health score) kept those questions at 18 of 20 in two comparable runs, and took six analysis questions from 2 of 12 to 9 of 12.

---

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| UI | **React 19**, **TypeScript**, **Vite**, **Tailwind CSS 4** | Fast dev loop and typed contracts |
| Data fetching | **TanStack Query**, **openapi-fetch**, types generated from the API's OpenAPI document | The client cannot drift from the server |
| Interface pieces | **Radix** dialogs and menus, **React Flow** (workflow builder), **dnd-kit** (board), **Recharts**, **react-grid-layout**, **motion** | Accessible primitives, and motion that respects reduced-motion settings |
| API | **FastAPI**, **Pydantic**, **psycopg** with a connection pool | Typed endpoints and streaming responses |
| Database | **Neon Postgres** with **pgvector**, row-level security | Vectors and tenant isolation in one database |
| Auth | **Neon Auth**, **Cloudflare Turnstile** on sign-in | Managed sign-in with a human check |
| Files | **Neon Object Storage** (S3-compatible) | Browsers upload straight to storage with presigned URLs |
| Agents | **LangGraph** | Control flow, streaming and a diagram of the graph |
| Models | **Groq**, **Google Gemini**, **SEA-LION** over one provider layer | Free tiers with automatic failover; Gemini also does embeddings and OCR, Groq does transcription |
| Privacy | **Presidio**, **spaCy**, a Malay name model run on **PyTorch** (CPU) | Names found locally, before anything leaves the server |
| Tests | **pytest**, **Vitest**, **Testing Library**, **Playwright** | 1,179 backend tests, 1,219 frontend tests, 14 end-to-end spec files |

---

## Getting started

### Requirements

- Python 3.12
- Node.js 24 and npm
- A Neon project with Auth and Object Storage enabled, and free API keys for Groq and Google AI Studio (SEA-LION is optional)

### Database

Run `schema.sql` on your database as the owner role. It is split into numbered sections and is safe to run twice. The API connects as a separate non-owner role so row-level security applies to it.

### Backend

```bash
cd backend
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements-dev.txt   # on macOS or Linux: .venv/bin/python
.venv/Scripts/python -m spacy download en_core_web_sm
cp .env.example .env                                           # then fill in the values
.venv/Scripts/python -m uvicorn app.main:app --reload --port 8000
```

`GET http://localhost:8000/health` should answer `{"status": "healthy", "database": true}`. The first Malay upload loads the name model, which takes 15 to 25 seconds; set `PII_WARMUP=true` to load it at startup instead.

### Frontend

```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

The app opens at `http://localhost:5173` and talks to the API on `http://localhost:8000`, as `.env.example` sets. Keep it that way: the deployed API's CPU allowance is small and shared. `npm run api:types` regenerates `src/api/schema.d.ts` from a running API's OpenAPI document.

### Environment variables

Backend (`backend/.env`, names only; `backend/.env.example` has the defaults):

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | Yes | Pooled connection string for the non-owner role, so row-level security applies |
| `DATABASE_URL_ADMIN` | Migrations and tests only | The owner role. Never set it on the deployed server |
| `NEON_AUTH_BASE_URL` | Yes | Used to verify sign-in tokens |
| `NEON_STORAGE_ENDPOINT`, `NEON_STORAGE_REGION`, `NEON_STORAGE_ACCESS_KEY`, `NEON_STORAGE_SECRET_KEY`, `NEON_STORAGE_BUCKET` | Yes | Uploaded files |
| `FRONTEND_ORIGIN` | Deployed only | Allowed origin(s) for CORS. `http://localhost:5173` is always allowed |
| `PUBLIC_WEB_URL` | Deployed only | The app's public address, the start of the share, invite and email links. Defaults to `https://synapsed-web.vercel.app` |
| `GROQ_API_KEY`, `GOOGLE_API_KEY` | Yes | Chat and transcription, embeddings and OCR |
| `SEALION_API_KEY` | No | The Malay and Tamil specialist model in the provider chain |
| `GROQ_MODEL_FAST`, `GROQ_MODEL_WHISPER`, `GEMINI_MODEL`, `GEMINI_EMBED_MODEL`, `SEALION_MODEL`, `LLM_CHAIN_EN`, `LLM_CHAIN_OTHER`, `LLM_MAX_WAIT_SECONDS` | No | Model names and provider order |
| `MAX_UPLOAD_MB`, `ANALYZE_BATCH_SIZE`, `ANALYZE_STALE_MINUTES` | No | Upload and batch limits, and how long a run may go without finishing before it counts as dead |
| `CLUSTER_JOIN_SIMILARITY`, `CLUSTER_NEW_SIMILARITY`, `CLUSTER_AGENT_MAX_STEPS` | No | When a pain point joins a theme, starts a new one, or is left to the agent, and how many steps the agent gets |
| `CHAT_TOOLS`, `CHAT_TOOL_MAX_STEPS` | No | Whether chat may look up counts, rankings and the roadmap before it answers (on by default), and how many lookup rounds it gets |
| `CHAT_ANALYSIS_TOOLS` | No | Whether chat may also use the forecast, what-if, recent changes, opportunity matrix and health score (on by default) |
| `RATE_LIMIT_ENABLED`, `RATE_LIMITS` | No | Per-user rate limits; `RATE_LIMITS` overrides single buckets as JSON, for example `{"chat": [30, 600]}` (per minute, per day) |
| `GITHUB_TOKEN` | No | A token with no scopes, for GitHub issues as a source; raises GitHub's limit from about 60 to 5,000 requests an hour |
| `PUBLIC_API_URL` | Deployed only | The API's public address, used for the unsubscribe link in the weekly email |
| `PII_MALAY_MODEL`, `PII_WARMUP`, `PII_MALAY_INT8` | No | The Malay name model: which one, when to load it, whether to compress it |
| `ATLASSIAN_CLIENT_ID`, `ATLASSIAN_CLIENT_SECRET`, `ATLASSIAN_REDIRECT_URI` | No | Jira connections |
| `NOTION_CLIENT_ID`, `NOTION_CLIENT_SECRET`, `NOTION_REDIRECT_URI` | No | Notion connections |
| `INTEGRATIONS_SECRET_KEY` | With Jira, Notion or own models | Fernet key that encrypts stored connection tokens and workspaces' own model API keys |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_SENDER`, `SMTP_SENDER_NAME` | No | The mailbox that sends the weekly email and invitations. Blank means nothing is sent (an invite then shows its link once, to copy) |
| `CRON_SECRET` | With the weekly email | Authorises the scheduled call and signs unsubscribe links |

Frontend (`frontend/.env.local`, public values that ship in the browser bundle):

| Variable | Required | Purpose |
|---|---|---|
| `VITE_API_URL` | Yes | The API's address |
| `VITE_NEON_AUTH_PATH` | Yes | Where the browser reaches Neon Auth, normally `/neon-auth` |
| `VITE_TURNSTILE_SITE_KEY` | No | Cloudflare Turnstile site key. Blank shows no human check |

The frontend project also reads `TURNSTILE_SECRET_KEY` on the server (Vercel, Production only). The proxy only checks tokens when it exists.

### Tests

```bash
# Backend: the maths and logic run anywhere; the endpoint tests need DATABASE_URL and DATABASE_URL_ADMIN
cd backend && .venv/Scripts/python -m pytest

# Frontend: type check, lint, unit tests
cd frontend && npm run typecheck && npm run lint && npm test

# End to end, against the API on your own machine (http://localhost:8000 unless E2E_API_URL says otherwise)
cd frontend && npx playwright test --project=desktop
```

Endpoint tests create their own workspace on the database and delete it afterwards, and they skip themselves when the database variables are not set. Signed-in end-to-end journeys also need `E2E_EMAIL` and `E2E_PASSWORD`; without them those tests are skipped.

---

## Deployment

The frontend and the API are two Vercel projects built from this repository.

| Project | Root directory | What runs |
|---|---|---|
| `synapsed-web` | `frontend` | The Vite build and the `/neon-auth` proxy function |
| `synapsed-api` | `backend` | A container built from `backend/Dockerfile.vercel`, in `sin1` next to the database |

The API ships as a container because its dependencies (PyTorch for the Malay model, spaCy, Presidio) are about 1.1 GB, over the limit of Vercel's Python runtime. The model weights are baked into the image so a cold start never downloads them. The full steps, the Vercel settings, Jira, Google sign-in and Turnstile setup are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

Order for a first deploy:

1. Create the Neon project, enable Auth and Object Storage, and run `schema.sql`.
2. Create the API project, set its environment variables, and deploy.
3. Check `GET /health`.
4. Create the frontend project with `VITE_API_URL` pointing at the API, and deploy.
5. Add the frontend's address to the Neon Auth trusted domains, and narrow the storage bucket's CORS rule to it.

---

## Project structure

```
.
├── schema.sql                 # every table and policy, in numbered sections
├── evals/                     # retrieval, grounding and prompt-injection evals, and the results report
├── docs/
│   ├── DEPLOYMENT.md          # Vercel settings, Jira, Google sign-in, Turnstile, limits
│   └── images/                # README banner and feature illustrations
├── PRIVACY.md                 # points to the in-app privacy policy
├── .github/workflows/         # weekly email schedule
├── backend/
│   ├── app/
│   │   ├── api/               # one router per area (sources, runs, chat, report, shares, ...)
│   │   ├── core/              # config, auth, database, rate limits, storage, PII scrub
│   │   ├── ingestion/         # parsers, cleaning, chunking, OCR, transcription, web research
│   │   ├── integrations/      # Jira, Notion, token encryption
│   │   └── models/            # request and response schemas
│   ├── ai_pipeline/           # analysis graph, retrieval, scoring, forecast, chat, PRD, personas
│   ├── data/demo/             # the demo campaign and its vectors
│   ├── scripts/               # demo data, the landing sample, model prefetch, storage CORS
│   ├── tests/                 # pytest
│   └── Dockerfile.vercel      # the API's container image
└── frontend/
    ├── api/                   # Vercel functions: the sign-in proxy and the Turnstile check
    ├── e2e/                   # Playwright specs and fixtures
    ├── public/                # sample files, and the landing pictures shown while an example loads
    └── src/
        ├── pages/             # one file per screen
        ├── components/        # grouped by area (vault, board, chat, executive, lab, landing, ...)
        ├── landing/           # the frozen sample the landing page draws from
        ├── lib/               # data hooks and pure logic, each with its test
        ├── stores/            # client state (theme, campaign, layout, guide)
        └── api/               # generated OpenAPI types
```

---

## Security and privacy

- **What is stored:** the text of the sources you add, after the personal-detail scrub, with its embeddings, plus the pain points, themes, roadmap items and the quotes that support them. Uploaded files sit in object storage, and browsers upload to it with presigned URLs.
- **What leaves the server:** scrubbed text goes to the model providers to be analysed or embedded. Images and scanned PDFs go to Gemini before scrubbing, because scrubbing needs text first, and audio goes to Groq for transcription. Everything after those steps works on scrubbed text. A workspace that uses its own models sends all of this to its endpoint instead; scanned PDFs are then refused, and images and recordings are read only if the owner turned that on. The endpoint must be a public `https` address, checked before every call, and its API key is stored encrypted and shown only by its last 4 characters.
- **Isolation:** row-level security on every tenant table, with the API connecting as a non-owner role. The owner connection string is for migrations and tests and is not set on the server.
- **Secrets:** Jira and Notion tokens are encrypted in the database and never returned by an endpoint. Share links and invitations store only the SHA-256 of the token.
- **Abuse limits:** per-user rate limits on the expensive actions (uploads, research, analysis, chat, PRDs, charts, personas, forecasts), and a Cloudflare Turnstile check on sign-in when configured.
- **Browser:** a Content Security Policy and the usual hardening headers are set in `frontend/vercel.json`.
- **Never:** it does not crawl; web research and community sources are fetched on request, and Hacker News and GitHub usernames are left out.

The privacy policy and terms are part of the app, at `/privacy` and `/terms` (source: `frontend/src/content/legal.tsx`). The documentation is at `/docs` (source: `frontend/src/content/docs/`, one file per group of pages).

---

## Limitations

- **Free tiers.** Analysis runs in batches and is rate limited because the model providers' free plans are the budget. A large backlog takes several batches. When Groq and Gemini are both rate-limited, chat falls back to SEA-LION, which rarely uses the lookup tools, so counts and roadmap questions are answered less well until the limits reset.
- **Hosting.** The API runs on Vercel Hobby, which allows 4 hours of active CPU a month, 300 seconds a request and scales to zero, so the first request after a pause takes about 10 seconds. Hobby is for non-commercial use.
- **Scrubbing is best effort.** Names, emails and phone numbers are found by a model and a regex pass, so some personal details can be missed. Check sources before approving them.
- **Estimates are estimates.** The forecast refuses to run on fewer than 4 complete weeks of data, and themes are only flagged as changed when there are at least two earlier weeks to compare against.
- **Languages.** English and Malay are supported and tested; other languages are detected but have no specific handling.
- **Own models** must be reachable from the internet over `https` (private networks are refused) and give 768-number embeddings, or accept a `dimensions` setting. Switching pauses chat, search and analysis while the sources are re-read, which runs in about 40-second steps while anyone in the workspace has Settings, Chat or the Vault open. Data is still stored in Synapsed's database.
- **Jira and Notion** each need their own OAuth app registered by whoever runs the server.
- **Invitations** are emailed only when SMTP is configured. Otherwise the link is shown once when it is made and cannot be shown again; sending it again makes a new link and ends the old one.
- **The landing examples** are a frozen sample of the demo sandbox. If the sandbox changes, rebuild it with `scripts/build_landing_sample.py` (run from `backend/`).
- **Sign-in screen.** Google sign-in shows a Neon address on its consent screen, because the sign-in runs on Neon Auth.

---

## Issues and credits

Bugs and ideas go to the [issue tracker](https://github.com/PravinRaj01/Synapsed/issues). For a bug, say what you did, what you expected and what happened, and which page you were on.

Built on open work, with thanks to: [Presidio](https://github.com/microsoft/presidio) and [spaCy](https://spacy.io) for finding personal details, [mesolitica's Malay name model](https://huggingface.co/mesolitica/ner-t5-small-standard-bahasa-cased), [SEA-LION](https://sea-lion.ai) for Malay and Tamil, [LangGraph](https://github.com/langchain-ai/langgraph), [React Flow](https://reactflow.dev) and [dnd-kit](https://dndkit.com). The demo sandbox and the landing page's example data are invented.

---

## License

There is no license file in this repository yet, so all rights are reserved by the author.
