# AidFast - Community Pharmacy Management & Medicine-Access Platform

**AidFast** is a multi-tenant web platform for **Community Pharmacy Management and Medicine Access**, developed for **IS Project for Community (IS5109)** by **Group 08-IS** at Sabaragamuwa University of Sri Lanka in partnership with **Gimshani Pharmacy, Kandana**.

The platform runs **one shared backend API** powering **two separate frontend portals**:

- **Pharmacy Portal (`VITE_APP_MODE=pharmacy`):** Authenticated, tenant-isolated workspace for `ADMIN`, `PHARMACIST`, `STAFF`, and `VERIFIER` roles.
- **Community Portal (`VITE_APP_MODE=community`):** Public-facing portal for searching simplified medicine availability, submitting medicine availability requests, and tracking request status without exposing exact stock quantities or internal data.

---

## Table of Contents

- [Key Features](#key-features)
- [Architecture](#architecture)
- [Technology Stack](#technology-stack)
- [Project Structure](#project-structure)
- [Getting Started (Local Development)](#getting-started-local-development)
- [Environment Variables](#environment-variables)
- [Testing & Quality Gates](#testing--quality-gates)
- [Seeding Anonymized Demo Data](#seeding-anonymized-demo-data)
- [Deployment (Staging & Production)](#deployment-staging--production)
- [Security, Privacy & Observability](#security-privacy--observability)
- [Documentation Index](#documentation-index)
- [Disclaimer](#disclaimer)
- [Project Information & License](#project-information--license)

---

## Key Features

### Platform, Multi-Tenancy & Security (M1)
- JWT authentication with issuer verification (`aidfast-api`) and live membership/pharmacy-status checks on every request.
- Multi-branch **pharmacy selection & workspace switching** (`POST /api/v1/auth/select-pharmacy`) with automatic UI state reset on switch.
- Standardized 4-role RBAC matrix (`ADMIN`, `PHARMACIST`, `STAFF`, `VERIFIER`) enforced on both backend routes and frontend UI.
- Tenant-isolated pharmacy settings: **IANA timezone**, **low-stock threshold**, **expiry alert bands (`12`, `9`, `6` months)**, **public availability visibility**, date format, and currency.
- Fail-safe operational **audit trail** covering logins, password changes, user/role management, settings updates, GRNs, sales, returns, stock adjustments, and safety actions.
- Hardened HTTP perimeter: security headers (`nosniff`, `DENY`, `no-referrer`, `Permissions-Policy`, HSTS in staging/production), `trust proxy`, `1mb` JSON payload limit, and structured JSON access logging with `X-Request-Id`.

### Medicine Catalog & Batch Inventory (M2)
- Shared master medicine catalog with per-pharmacy opt-in, search, category/manufacturer filters, and public visibility toggles.
- Batch-level tracking (expiry dates, received dates, supplier references, retail prices, operational status `ACTIVE`/`BLOCKED`/`QUARANTINED`).
- Public availability projection (`Available`, `Low Availability`, `Out of Stock`) excluding expired, unsafe, blocked, or quarantined stock—never exposing exact quantities.
- Stock adjustment workflow (`DRAFT → PENDING → APPROVED → POST`) and inventory status routes.

### Suppliers, Purchasing & GRN Verification (M3)
- Tenant-scoped supplier registry and purchase orders with exact decimal totals.
- Goods Received Note (GRN) draft, submission, verifier change-request/resubmission, and second-person confirmation workflow posting stock atomically with idempotency keys.

### Sales, FIFO Allocations & Returns (M4)
- FIFO batch allocation preview and transactional sale completion posting stock movements atomically.
- Customer and distributor return workflows with source-linked allocation/GRN item reservations, review decisions, and disposition tracking.

### Dashboard, Expiry Alerts & Batch Safety (M5)
- Pharmacy-scoped dashboard overview computing eligible stock, out-of-stock/low-stock counts, and expiry bands using pharmacy timezone & `expiryAlertMonths`.
- Expiry alert classification (`ALERT` ≤ 12 months, `WARNING` ≤ 9 months, `CRITICAL` ≤ 6 months, `EXPIRED`).
- Batch safety action controls (`BLOCK`, `QUARANTINE`, `RELEASE`) with full audit trails.
- *Note: Selected alert/notification and safety-notice CRUD endpoints return `501` and are tracked in [`Sprint-4-Day16-Security-Test-Report.md`](documentation/Sprint-4-Day16-Security-Test-Report.md).*

### Community Medicine Access Portal (M6)
- Public generic/brand medicine search and participating pharmacy directory.
- Anonymous medicine availability requests (`REFERENCE_ONLY` or consented `PHONE` encrypted with AES-256-GCM via `PHONE_ENCRYPTION_KEY`).
- Rate-limited public request tracking (`POST /api/v1/public/medicine-requests/track`) with uniform `404` responses to prevent reference enumeration.
- Pharmacy inbox restricted by role: requester phone numbers are decrypted **only** for `ADMIN` and `PHARMACIST` (`STAFF` and `VERIFIER` receive `null`).

---

## Architecture

```text
  Community Users                  Pharmacy Staff (Multi-Branch)
        │                                       │
        ▼                                       ▼
┌─────────────────────────┐          ┌─────────────────────────┐
│ Vercel: Community App   │          │ Vercel: Pharmacy App    │
│ (VITE_APP_MODE=community)          │ (VITE_APP_MODE=pharmacy)│
└────────────┬────────────┘          └────────────┬────────────┘
             │         HTTPS + CORS_ORIGINS       │
             └─────────────────┬──────────────────┘
                               ▼
              ┌─────────────────────────────────┐
              │ Render: Express 5 / TS API      │
              │ securityHeaders → accessLogger  │
              │ auth → pharmacy → RBAC → audit  │
              │ Health Check: GET /api/health   │
              └────────────────┬────────────────┘
                               ▼
              ┌─────────────────────────────────┐
              │ MongoDB Atlas (Replica Set)     │
              │ Multi-tenant scoped collections │
              │ ACID transactions enabled       │
              └─────────────────────────────────┘
```

---

## Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS 4, React Router 7, Axios |
| **Backend** | Node.js 20, Express 5, TypeScript 5, Zod 4, JWT (`jsonwebtoken`), `bcryptjs`, `express-rate-limit` |
| **Database** | MongoDB / MongoDB Atlas (Replica Set required for transactions), Mongoose 9 |
| **Testing & CI** | Node native test runner (`node --test`), ESLint, TypeScript (`tsc`), GitHub Actions |
| **Deployment** | Render (`render.yaml` for backend), Vercel (`frontend/vercel.json` for dual portals), MongoDB Atlas |

---

## Project Structure

```text
AidFast/
├── .github/workflows/ci.yml        # GitHub Actions CI (backend + community/pharmacy frontends)
├── render.yaml                     # Render Blueprint for staging & production backend services
├── backend/
│   ├── .env.staging.example        # Secret-free staging env template
│   ├── .env.production.example     # Secret-free production env template
│   └── src/
│       ├── config/                 # db.ts, env.ts (fail-fast validator), permissions.ts
│       ├── middleware/             # auth, matchPharmacyParam, permission, securityHeaders, accessLogger, errorHandler, rateLimit
│       ├── models/                 # Mongoose schemas (tenant-scoped indexes)
│       ├── routes/                 # /api/v1/* Express routers
│       ├── controllers/            # Request handlers across M1–M6
│       ├── services/               # Domain workflows (FIFO, stock posting, returns, sales, safety, routing)
│       ├── scripts/                # seedAdmin.ts, seedStagingDemo.ts, seedM2DemoBatches.ts
│       ├── tests/                  # 21 automated test suites (*.test.ts)
│       └── utils/                  # auditLogger, errors, generateToken, phoneEncryption
├── frontend/
│   ├── .env.staging.example        # Staging env template (pharmacy & community modes)
│   ├── .env.production.example     # Production env template
│   ├── vercel.json                 # SPA rewrite configuration
│   ├── scripts/checkM2Day4.cjs     # Medicine catalog validation script
│   └── src/
│       ├── pharmacy/               # Internal pharmacy workspace (dashboard, settings, GRN, sales, returns, switcher)
│       ├── community/              # Public availability search, request submission & tracking
│       └── shared/                 # AuthContext, API helper, shared UI components
└── documentation/                  # Integration contracts, sprint reviews, audit, isolation, staging & RC reports
```

---

## Getting Started (Local Development)

### Prerequisites
- **Node.js 20+** and **npm**
- **MongoDB Atlas replica-set URI** (required for multi-document transactions in sales, returns, stock adjustments, and purchasing)
- **Git**

### 1. Clone & Install Dependencies

```powershell
git clone https://github.com/aseka-dev/AidFast.git
cd AidFast
npm --prefix backend install
npm --prefix frontend install
```

### 2. Configure Local Backend Environment

Create `backend/.env` (never commit this file - it is ignored by `.gitignore`):

```env
NODE_ENV=development
PORT=8080
MONGO_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/<dev-db>?retryWrites=true&w=majority
JWT_SECRET=<random-secret-at-least-32-chars>
PHONE_ENCRYPTION_KEY=<64-char-hex-string>
CORS_ORIGINS=http://localhost:5173,http://localhost:5174,http://localhost:8080
ACCESS_LOG_ENABLED=true
```

Generate valid random secrets locally:

```powershell
node -e "console.log('JWT_SECRET=' + require('crypto').randomBytes(48).toString('hex'))"
node -e "console.log('PHONE_ENCRYPTION_KEY=' + require('crypto').randomBytes(32).toString('hex'))"
```

### 3. Run Backend & Frontend

**Terminal 1 - Backend API (`http://localhost:8080`):**
```powershell
npm --prefix backend run dev
```
Verify health check: `http://localhost:8080/api/health`

**Terminal 2 - Frontend Portal (`http://localhost:5173`):**
```powershell
# Pharmacy portal
$env:VITE_APP_MODE='pharmacy'
npm --prefix frontend run dev

# Or Community portal
$env:VITE_APP_MODE='community'
npm --prefix frontend run dev
```

Vite proxies `/api` requests to `http://localhost:8080` automatically during local development (see `frontend/vite.config.ts`).

---

## Environment Variables

Templates with placeholders are committed at:
- [`backend/.env.staging.example`](backend/.env.staging.example) & [`backend/.env.production.example`](backend/.env.production.example)
- [`frontend/.env.staging.example`](frontend/.env.staging.example) & [`frontend/.env.production.example`](frontend/.env.production.example)

### Backend
| Variable | Description |
| :--- | :--- |
| `NODE_ENV` | `development`, `staging`, `production`, or `test` |
| `PORT` | HTTP server port (default: `8080`) |
| `MONGO_URI` | MongoDB connection string (replica set required for transactions) |
| `JWT_SECRET` | Random secret (≥ 32 chars required in staging/production) |
| `PHONE_ENCRYPTION_KEY` | Strictly **64 hex characters (32 bytes)** for AES-256-GCM phone encryption |
| `CORS_ORIGINS` | Comma-separated exact origins (no wildcards `*`, no trailing paths) |
| `ACCESS_LOG_ENABLED` | Set `false` to disable structured JSON access logs (default enabled outside `test`) |

### Frontend (`VITE_APP_MODE` & `VITE_API_URL` required on Vercel builds)
| Variable | Description |
| :--- | :--- |
| `VITE_APP_MODE` | `pharmacy`, `community`, or `all` (combined portal; `/` opens the community portal and `/login` opens pharmacy sign-in) |
| `VITE_API_URL` | Backend origin only (e.g., `https://aidfast-api-staging.onrender.com`, no path or trailing slash) |

---

## Testing & Quality Gates

All checks match [`.github/workflows/ci.yml`](.github/workflows/ci.yml):

```powershell
# Backend build & all 21 test suites (237 active tests passing, 2 opt-in live-DB tests skipped)
npm --prefix backend run build
npm --prefix backend test

# Frontend lint & catalog validation
npm --prefix frontend run lint
node frontend/scripts/checkM2Day4.cjs

# Dual-portal frontend builds
$env:VITE_APP_MODE='community'; npm --prefix frontend run build
$env:VITE_APP_MODE='pharmacy'; npm --prefix frontend run build
```

---

## Seeding Anonymized Demo Data

[`backend/src/scripts/seedStagingDemo.ts`](backend/src/scripts/seedStagingDemo.ts) seeds **2 anonymized demo pharmacies**, all **4 RBAC roles**, default settings, and **4 anonymized accounts** (`@example.invalid`) into a dedicated staging database. It refuses to run in `production` or without matching `STAGING_SEED_TARGET_DB`.

```powershell
npm --prefix backend run build

$env:NODE_ENV='staging'
$env:AIDFAST_ALLOW_STAGING_SEED='YES'
$env:STAGING_SEED_TARGET_DB='aidfast_staging'
$env:MONGO_URI='<staging-mongodb-uri-pointing-to-aidfast_staging>'
$env:SEED_DEMO_PASSWORD='<strong-temp-password-min-12-chars>'

npm --prefix backend run seed:staging

# Clear temporary shell variables immediately after seeding
Remove-Item Env:SEED_DEMO_PASSWORD, Env:AIDFAST_ALLOW_STAGING_SEED, Env:STAGING_SEED_TARGET_DB, Env:MONGO_URI
```

---

## Deployment (Staging & Production)

1. **Database (MongoDB Atlas):** Use separate logical databases (e.g., `aidfast_staging`, `aidfast_production`) with dedicated `readWrite` DB users per database on a replica-set cluster.
2. **Backend (Render):** Deploy using [`render.yaml`](render.yaml) (`aidfast-api-staging` & `aidfast-api-production`, health check `/api/health`, `autoDeploy: false`, all secrets configured as `sync: false`).
3. **Frontends (Vercel):** Create **two separate Vercel projects** with Root Directory `frontend` (`VITE_APP_MODE=pharmacy` and `VITE_APP_MODE=community`), each pointing `VITE_API_URL` to the backend HTTPS origin.
4. **CORS Binding:** Set `CORS_ORIGINS` on Render to the exact comma-separated HTTPS origins of both Vercel portals and redeploy.

---

## Security, Privacy & Observability

- **Strict tenant isolation:** All selected-pharmacy routes enforce `authenticate → requireSelectedPharmacy → matchPharmacyParam → requirePermission`. Cross-pharmacy mismatches return JSON `403 CROSS_PHARMACY_ACCESS_DENIED`.
- **Instant revocation:** Every authenticated request re-verifies active pharmacy status, active `PharmacyUser` membership, and current role permissions.
- **PII minimization:** Public availability exposes status labels only (never exact stock counts, supplier names, or prices). Requester phone numbers are encrypted at rest with AES-256-GCM and decrypted only for `ADMIN` and `PHARMACIST`.
- **Observability:** Every request receives/propagates a safe `X-Request-Id` and emits a structured JSON access log with query strings stripped and zero credentials/bodies logged.
- **Startup fail-fast:** `assertRuntimeEnv()` validates required env vars before connecting to MongoDB.

---

## Documentation Index

- **Sprint 1 & 2:** [`Sprint-1-Integration-Contract.md`](documentation/Sprint-1-Integration-Contract.md) · [`Sprint-2-Review-Log.md`](documentation/Sprint-2-Review-Log.md)
- **Sprint 3:** [`Sprint-3-Day11-Audit-Coverage.md`](documentation/Sprint-3-Day11-Audit-Coverage.md) · [`Sprint-3-Day12-Settings-Workflow.md`](documentation/Sprint-3-Day12-Settings-Workflow.md) · [`Sprint-3-Day13-Isolation-Evidence.md`](documentation/Sprint-3-Day13-Isolation-Evidence.md) · [`Sprint-3-Day14-Staging-Config.md`](documentation/Sprint-3-Day14-Staging-Config.md) · [`Sprint-3-Day15-Integration-SignOff.md`](documentation/Sprint-3-Day15-Integration-SignOff.md)
- **Sprint 4:** [`Sprint-4-Day16-Security-Test-Report.md`](documentation/Sprint-4-Day16-Security-Test-Report.md) · [`Sprint-4-Day17-Release-Candidate.md`](documentation/Sprint-4-Day17-Release-Candidate.md) · [`Sprint-4-Member4-Verification.md`](documentation/Sprint-4-Member4-Verification.md)
- **Member 4 operations:** [`M4-Sales-Returns-Operations.md`](documentation/M4-Sales-Returns-Operations.md)
- **Module Contracts:** [`m3ApiContracts.md`](documentation/m3ApiContracts.md) · [`M5-Contracts-and-Workflows.md`](documentation/M5-Contracts-and-Workflows.md) · [`M5-Block-Quarantine-Contract.md`](documentation/M5-Block-Quarantine-Contract.md) · [`M5-Field-Mapping.md`](documentation/M5-Field-Mapping.md) · [`M5-Report-Card-Queries.md`](documentation/M5-Report-Card-Queries.md)

---

## Disclaimer

AidFast is an informational and pharmacy management platform. It does not provide medical advice, diagnosis, or treatment recommendations. Medicine availability information does not guarantee stock remains available, and the absence of a matching safety notice does not certify that a medicine or batch is safe, genuine, or suitable for a patient. Always consult a qualified healthcare professional regarding medical decisions.

---

## Project Information & License

| Detail | Value |
| :--- | :--- |
| **Project Name** | AidFast |
| **Module / Group** | IS5109 - IS Project for Community · Group 08 - IS |
| **Stakeholder** | Gimshani Pharmacy, Kandana |
| **University** | Sabaragamuwa University of Sri Lanka (Faculty of Computing, Dept. of Computing & Information Systems) |
| **Current Candidate** | `v1.0.0-rc1` (Sprint 4) |

Developed for academic and community purposes as part of the BSc (Hons) in Information Systems programme at Sabaragamuwa University of Sri Lanka.
