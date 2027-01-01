# 🛠️ Voices of Heritage — Tech Stack Reference

This document separates what is **currently implemented** in the repository from the **planned long-term roadmap**.

---

## Implemented Stack (Current)

### Frontend (`frontend/`)
| Technology | Purpose |
|---|---|
| **React 18 + TypeScript + Vite 5** | SPA framework, routing, and bundling |
| **Tailwind CSS 3** | Utility-first styling |
| **React Router v6 + TanStack Query v5** | Client routing and server state |
| **Framer Motion** | UI transitions and animations |
| **Three.js** | 3D knowledge graph visualization (`DEPKGGraph3D`) |
| **@photo-sphere-viewer/core** | 360° panoramic viewer |
| **Leaflet / react-leaflet** | Interactive heritage trip maps |
| **Firebase Auth SDK** | Client sign-in and ID token issuance |
| **qrcode / html5-qrcode / jsPDF** | Ticket QR generation/scanning and PDF itinerary export |

### Backend Microservices (`backend/`)
| Service | Port | Stack & Purpose |
|---|---|---|
| **`auth-service`** | `4001` | Node.js 20, Express, PostgreSQL (`pg`), Redis config, Zod, Firebase RS256 verification |
| **`ai-planner-service`** | `5002` | Node.js 20, Express, Mongoose (with local JSON fallbacks), DEPKG engine, Groq & Gemini, Cashfree, QR, Nodemailer |
| **`research-service`** | `5003` | Node.js 20, Express, Mongoose, PTKG, RAG, behaviour-grounded evaluation, Firebase RS256 + `X-Internal-Service-Key` auth |
| **`shared/`** | — | Single-source `constraintVerifier.js` shared by `ai-planner-service` and `research-service` |

### Databases & Caching
| Database | Role |
|---|---|
| **PostgreSQL 16** | User profiles, roles, email verifications, password resets (`auth-service`) |
| **MongoDB 7** | Trips, experiences, DEPKG/PTKG nodes & edges, RAG chunks, evaluation logs |
| **Redis 7** | Cache/session config in `auth-service` |
| **Local JSON Stores** | Offline fallback in `backend/ai-planner-service/data/*.json` |

### AI, RAG & Knowledge Graph
| Technology | Purpose |
|---|---|
| **Groq (`llama-3.3-70b-versatile`)** | Primary LLM for heritage itinerary generation |
| **Google Gemini (`gemini-2.0-flash-exp`)** | Fallback LLM when Groq is unavailable |
| **Gemini (`text-embedding-004`) + 128-dim local hash fallback** | Vector embeddings for RAG chunks |
| **MongoDB `rag_chunks` + 5-min in-memory cosine cache** | Lightweight vector retrieval without a separate vector DB |
| **MongoDB `ptkg_nodes` / `ptkg_edges`** | Per-user Personal Travel Knowledge Graph |

### Testing, CI & Infrastructure
| Tool | Purpose |
|---|---|
| **Jest** | Automated tests for `auth-service` and `research-service` |
| **Node.js `node --test`** | Automated tests for `ai-planner-service` |
| **Docker & Docker Compose** | Local multi-service stack (`postgres`, `mongo`, `redis`, 3 services, `frontend`) |
| **Kubernetes (starter)** | Deployment, Service, and HPA manifests for `auth-service` |
| **GitHub Actions** | Strict CI running frontend type-check/build and backend syntax + tests |

---

## Planned / Future Roadmap (Not Yet Implemented)

The items below come from the original 18-phase blueprint ([`docs/pipeline.md`](./pipeline.md)) and are **not** currently present in the codebase:
- Next.js SSR frontend and 12 additional domain microservices
- Python/FastAPI ML services (LangChain, scikit-learn, TensorFlow, D-Wave quantum-inspired routing)
- Dedicated WebRTC streaming servers (Mediasoup/Janus)
- Ethereum / Hyperledger Fabric smart contracts, Hardhat, IPFS
- Dedicated vector database (e.g., `pgvector`, Atlas Vector Search, or Qdrant) or graph DB (Neo4j) if scale requires it
- Full production observability stack (Prometheus, Grafana, Sentry) and Kong/Nginx API gateway
