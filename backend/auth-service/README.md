# auth-service

> Core authentication and user profile microservice for **Voices of Heritage**.

## Responsibility

- Verifies **Firebase ID tokens** (`RS256`) against Google's cached X.509 signing certificates.
- Syncs authenticated users into **PostgreSQL** (`POST /api/auth/sync`).
- Manages user profiles and activity history (`/api/users/*`), validated with Zod.
- Exposes health/readiness probes (`/health`, `/ready`).

## Port

`4001` (override with `PORT` env var)

## Tech

- Node.js 20 + Express 4
- PostgreSQL 16 (`pg`)
- Redis 7 (`ioredis` config)
- `helmet`, `express-rate-limit`, `zod`, `jsonwebtoken`, `jest`

## Getting Started

```bash
npm install
cp ../../.env.example .env   # fill in Postgres, Redis, and FIREBASE_PROJECT_ID vars
npm run dev
```

## API Routes

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | Public | Liveness probe |
| `GET` | `/ready` | Public | Readiness probe |
| `POST` | `/api/auth/sync` | Firebase Bearer | Upsert authenticated Firebase user into PostgreSQL |
| `GET` | `/api/users/profile` | Firebase Bearer | Get authenticated user profile |
| `PUT` | `/api/users/profile` | Firebase Bearer | Update profile (Zod validated) |
| `GET` | `/api/users/activity` | Firebase Bearer | Fetch user activity history |
| `POST` | `/api/users/activity` | Firebase Bearer | Log user activity |

## Tests

```bash
npm test
```
