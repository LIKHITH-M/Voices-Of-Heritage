# 🏛️ Voices of Heritage

> **A Cultural Heritage Travel & Research Platform** — Combining Indian heritage exploration, DEPKG/PTKG personalized AI trip planning, and behaviour-grounded evaluation.

---

## 🌐 Current Architecture (Implemented)

**Voices of Heritage** runs as a **React 18 + TypeScript + Vite** frontend backed by **3 Node.js/Express microservices** and a shared constraint verifier module:

```text
frontend (React 18 + Vite, :3000)
   ├── auth-service       (:4001) → Firebase RS256 verification + PostgreSQL + Redis config
   ├── ai-planner-service (:5002) → DEPKG + Groq / Gemini + MongoDB (JSON file fallback)
   └── research-service   (:5003) → PTKG + RAG + Behaviour-Grounded Evaluation + MongoDB
```

### Shared Backend Module
- **`backend/shared/constraintVerifier.js`** — Single source of truth for itinerary verification used by both `ai-planner-service` and `research-service` (strict thresholds: `50 km` max consecutive transit, `12 h` max daily load, `10 h` tight-schedule warning, duplicate/evening-variety checks, avoided preferences, budget warnings, and spatio-temporal efficiency metrics).

### Security & Inter-Service Auth
- End users authenticate via **Firebase Auth**; both `auth-service` and `research-service` verify RS256 Firebase ID tokens server-side against Google's cached X.509 signing certificates.
- `research-service` enforces ownership checks (`requireSelfOrInternal`) on user-scoped routes, allows signed-in users to read aggregate `/api/research/evaluation/metrics`, and keeps `GET /health` public.
- Server-to-server calls from `ai-planner-service` to `research-service` authenticate via the `X-Internal-Service-Key` header matching `INTERNAL_SERVICE_KEY`.

---

## 🗂️ Repository Structure

```text
VOH-main/
├── frontend/                  # React 18 + TypeScript + Vite SPA (:3000)
├── backend/
│   ├── shared/                # Shared constraintVerifier.js
│   ├── auth-service/          # Firebase RS256 auth & Postgres user sync (:4001)
│   ├── ai-planner-service/    # DEPKG trip planner, tickets, stays, guides (:5002)
│   └── research-service/      # PTKG, RAG, and evaluation engine (:5003)
├── infrastructure/k8s/        # Starter Kubernetes manifests (auth-service)
├── docs/                      # Tech stack reference & original 18-phase roadmap
├── research/                  # Research paper drafts, PDFs, and UI figures
├── docker-compose.yml         # Postgres 16, Mongo 7, Redis 7, 3 services + frontend
└── .github/workflows/ci.yml   # Strict CI (frontend type-check/build + backend tests)
```

---

## 🛠️ Implemented Tech Stack

| Layer        | Technology                                                    |
|--------------|---------------------------------------------------------------|
| Frontend     | React 18, TypeScript, Vite 5, Tailwind CSS, React Router v6   |
| 3D / Maps    | Three.js (`DEPKGGraph3D`), Photo Sphere Viewer, Leaflet       |
| Backend      | Node.js 20, Express (3 microservices)                         |
| Databases    | PostgreSQL 16 (users), MongoDB 7 (trips/PTKG/RAG), Redis 7    |
| Fallbacks    | Local JSON stores (`backend/ai-planner-service/data/*.json`)  |
| Auth         | Firebase Auth (RS256 verified on `auth-service` & `research-service`) + `X-Internal-Service-Key` |
| AI / RAG     | Groq (`llama-3.3-70b-versatile`), Gemini (`gemini-2.0-flash-exp`, `text-embedding-004` with 128-dim offline hash fallback) |
| Payments/QR  | Cashfree (aliased on `/razorpay-order` too), `qrcode`, `html5-qrcode`, Nodemailer |
| Infra & CI   | Docker, Docker Compose, starter K8s manifests, GitHub Actions |

See [`docs/TECH_STACK.md`](./docs/TECH_STACK.md) for the breakdown between implemented technologies and the broader future roadmap.

---

## 🚀 Quick Start (Local Development)

### Prerequisites
- Node.js 20+, Docker Desktop (optional), Git

### 1. Set up environment variables
```bash
cp .env.example .env
# Fill in required values (including INTERNAL_SERVICE_KEY for inter-service calls)
```

### 2. Start all services
```bash
./start.sh
# Windows: npm run start:win
```

Services launched:
- **Frontend Web App**: http://localhost:3000
- **Auth Service**: http://localhost:4001
- **AI Trip Planner API**: http://localhost:5002
- **Research Service API**: http://localhost:5003

### Alternative: Docker Compose
```bash
docker compose up --build
```
*(Builds `ai-planner-service` and `research-service` from `./backend` context so both include `backend/shared/constraintVerifier.js`.)*

---

## 🧪 Running Tests

Each backend service has its own automated test suite:
```bash
cd backend/auth-service && npm test        # Jest (auth middleware & Zod validation)
cd backend/ai-planner-service && npm test  # Node test runner (DEPKG math & shared verifier)
cd backend/research-service && npm test    # Jest (auth middleware, verifier & behavior evaluator)
```

Frontend type-checking and build:
```bash
cd frontend && npm run type-check && npm run build
```

---

## 🗺️ Planned / Future Roadmap

The original 18-phase blueprint (additional microservices such as WebRTC virtual tours, Python FastAPI ML models, and blockchain smart contracts) is archived in [`docs/pipeline.md`](./docs/pipeline.md) for long-term planning reference.

---

## 📄 License

Internal development document — © Voices of Heritage Team
