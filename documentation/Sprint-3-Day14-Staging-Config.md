# AidFast — Sprint 3 Day 14: Staging Deployment Configuration & Anonymized Seed Report
**IS5109 Community Project | Group 08 | 6 Members | Sprint 3 Quality Gate**  
**Role / Platform Owner:** Member 1 (Platform, Authentication, RBAC & Multi-Tenant Infrastructure)  
**Date:** December 27, 2026  
**Status:** CONFIGURATION & TESTS VERIFIED — READY FOR LIVE CLOUD DEPLOYMENT  
**Output Deliverable:** Staging URL Candidate & Deployment Readiness Package (`Output: staging URL candidate`)  

---

## 1. Executive Summary & Scope

Sprint 3 Day 14 prepares AidFast for its first isolated staging deployment candidate with validated environment secrets, anonymized multi-tenant demo pharmacies, and automated pre-flight tests:

1. **Staging Deployment Config & Secret Templates:**
   - Added [`backend/.env.staging.example`] and [`frontend/.env.staging.example`] with placeholder-only values.
   - Added [`render.yaml`] Render Blueprint for the staging backend web service (`rootDir: backend`, `healthCheckPath: /api/health`, secrets marked `sync: false`).
   - Added root [`.gitignore`] protecting `.env` / `.env.*` across the entire repository while allowing `!.env.*.example` templates.
2. **Fail-Fast Startup Secret Validation:**
   - Created [`backend/src/config/env.ts`] (`validateRuntimeEnv`, `assertRuntimeEnv`) and wired it into [`backend/src/server.ts`] ahead of `connectDB()`.
   - Validates `MONGO_URI` scheme, `JWT_SECRET` length ($\ge 32$ in staging/production) and placeholder detection, `PHONE_ENCRYPTION_KEY` (64 hex chars = 32 bytes for AES-256-GCM), `CORS_ORIGINS` (no wildcard `*`, no paths), and `PORT` range — without ever echoing secret values in logs or errors.
3. **Safety-Gated Anonymized Staging Seed Script:**
   - Created [`backend/src/scripts/seedStagingDemo.ts`] and registered `"seed:staging"` in [`backend/package.json`].
   - Refuses to run when `NODE_ENV === 'production'`, without `AIDFAST_ALLOW_STAGING_SEED=YES`, when `STAGING_SEED_TARGET_DB` lacks `"staging"`, when `SEED_DEMO_PASSWORD` is shorter than 12 chars, or if the connected database name mismatches `STAGING_SEED_TARGET_DB`.
4. **Automated Pre-Flight Verification:**
   - Created [`backend/src/tests/stagingConfig.test.ts`] (`TC-STG-01` – `TC-STG-12`).
   - All **106 / 106** platform/security/isolation/staging tests passed (`4.14s`).
   - Both `VERCEL=1` frontend staging builds (`pharmacy` and `community`) succeeded with `0` errors.

---

## 2. Staging Architecture

```mermaid
flowchart LR
    U1["Pharmacy Staff / Reviewer"] --> VP["Vercel: aidfast-pharmacy-staging\n(VITE_APP_MODE=pharmacy)"]
    U2["Community User / Reviewer"] --> VC["Vercel: aidfast-community-staging\n(VITE_APP_MODE=community)"]
    VP -->|"HTTPS + CORS_ORIGINS"| API["Render: aidfast-api-staging\n(Node 20, /api/health)"]
    VC -->|"HTTPS + CORS_ORIGINS"| API
    API -->|"MONGO_URI (TLS)"| DB[("MongoDB Atlas Replica Set\nDB: aidfast_staging")]
```

---

## 3. Staging URL Candidate Table

*(Fill in the live URLs after completing the cloud steps in Section 6.)*

| Service | Platform | App Mode / Root | Expected Staging URL Candidate | Live Status |
| :--- | :--- | :--- | :--- | :---: |
| **Backend API** | Render (`render.yaml`) | `backend` | `https://aidfast-api-staging.onrender.com` | Pending Deploy |
| **Backend Health Check** | Render | `GET /api/health` | `https://aidfast-api-staging.onrender.com/api/health` | Pending Deploy |
| **Pharmacy Portal** | Vercel | `frontend` (`VITE_APP_MODE=pharmacy`) | `https://aidfast-pharmacy-staging.vercel.app` | Pending Deploy |
| **Community Portal** | Vercel | `frontend` (`VITE_APP_MODE=community`) | `https://aidfast-community-staging.vercel.app` | Pending Deploy |
| **Database** | MongoDB Atlas | Replica Set (transactions enabled) | `aidfast_staging` *(URI stored only in secret manager)* | Pending Provision |

---

## 4. Environment Variable Contract (No Secret Values)

### Backend (`aidfast-api-staging`)
| Variable | Required in Staging | Format / Rule | Secret? |
| :--- | :---: | :--- | :---: |
| `NODE_ENV` | Yes | `staging` | No |
| `PORT` | Yes | `8080` (integer `1..65535`) | No |
| `MONGO_URI` | Yes | `mongodb+srv://...` pointing to `aidfast_staging` replica set | **Yes** |
| `JWT_SECRET` | Yes | Random string, $\ge 32$ chars (96-char hex recommended), unique to staging | **Yes** |
| `PHONE_ENCRYPTION_KEY` | Yes | Strictly **64 hex characters** (32 bytes) for AES-256-GCM | **Yes** |
| `CORS_ORIGINS` | Yes | Comma-separated exact HTTPS origins of both Vercel portals (no wildcard `*`, no trailing slash/path) | No |
| `AIDFAST_ALLOW_STAGING_SEED` | Seed only | Set `YES` only during seed run, then remove / set `NO` | No |
| `STAGING_SEED_TARGET_DB` | Seed only | Must match connected DB name and contain `staging` (`aidfast_staging`) | No |
| `SEED_DEMO_PASSWORD` | Seed only | $\ge 12$ chars; remove/rotate after seeding | **Yes** |

### Frontend (2 Separate Vercel Projects — Root Directory `frontend`)
| Variable | Pharmacy Project | Community Project | Validation Rule (`vite.config.ts`) |
| :--- | :--- | :--- | :--- |
| `VITE_APP_MODE` | `pharmacy` | `community` | Required when `VERCEL` env is set |
| `VITE_API_URL` | `https://<backend-origin>` | `https://<backend-origin>` | Origin only — no path, query, hash, or credentials |

---

## 5. Anonymized Demo Data Inventory (`seedStagingDemo.ts`)

All synthetic identities use RFC 2606 `.invalid` email addresses and non-personal placeholder contact details. Zero real pharmacy names or PII are included.

### Demo Pharmacies (2)
| Name | Synthetic Reg. No. | Email | Contact | Default Low-Stock Threshold | Timezone |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `Demo Care Pharmacy - North` | `DEMO-REG-NORTH-001` | `demo-north@example.invalid` | `+94 00 000 0001` | `10` | `Asia/Colombo` |
| `Demo Health Pharmacy - South` | `DEMO-REG-SOUTH-002` | `demo-south@example.invalid` | `+94 00 000 0002` | `15` | `Asia/Colombo` |

### Demo Accounts (4) *(Password set via `SEED_DEMO_PASSWORD`; never committed or logged)*
| Full Name | Email | Tenant Memberships & Roles | Purpose |
| :--- | :--- | :--- | :--- |
| `Demo Administrator` | `demo-admin@example.invalid` | North (`ADMIN`), South (`ADMIN`) | Full admin & settings demos |
| `Demo Multi-Branch User` | `demo-multi@example.invalid` | North (`PHARMACIST`), South (`STAFF`) | Pharmacy switching & RBAC downgrade demo |
| `Demo Verifier Officer` | `demo-verifier@example.invalid` | North (`VERIFIER`) | GRN verification & safety action demo |
| `Demo Counter Staff` | `demo-staff@example.invalid` | South (`STAFF`) | Read-only settings & restricted access demo |

---

## 6. Cloud Deployment & Smoke-Test Runbook (Step 4)

1. **Provision MongoDB Atlas staging DB:** Create/select a replica-set cluster (required for ACID transactions), add a dedicated DB user scoped to `aidfast_staging`, and restrict network access as appropriate for Render.
2. **Generate fresh staging secrets locally** (never reuse dev secrets):
   ```powershell
   node -e "console.log('JWT_SECRET=' + require('crypto').randomBytes(48).toString('hex'))"
   node -e "console.log('PHONE_ENCRYPTION_KEY=' + require('crypto').randomBytes(32).toString('hex'))"
   ```
3. **Deploy Backend on Render:** Create a Blueprint / Web Service using [`render.yaml`], fill `MONGO_URI`, `JWT_SECRET`, `PHONE_ENCRYPTION_KEY`, and a temporary `CORS_ORIGINS` value, then deploy. Verify `GET /api/health` returns `200 OK`.
4. **Seed Anonymized Staging Data (One-Time):** Run from `backend/` with staging env vars set in your shell (never commit them):
   ```powershell
   $env:NODE_ENV='staging'
   $env:AIDFAST_ALLOW_STAGING_SEED='YES'
   $env:STAGING_SEED_TARGET_DB='aidfast_staging'
   $env:MONGO_URI='<your-staging-atlas-uri>'
   $env:SEED_DEMO_PASSWORD='<strong-temporary-password-min-12-chars>'
   npm --prefix backend run seed:staging
   # Immediately clear temporary shell secrets afterward
   Remove-Item Env:SEED_DEMO_PASSWORD, Env:AIDFAST_ALLOW_STAGING_SEED, Env:MONGO_URI
   ```
5. **Deploy Both Frontends on Vercel:** Create two projects with Root Directory `frontend`:
   - `aidfast-pharmacy-staging`: `VITE_APP_MODE=pharmacy`, `VITE_API_URL=<render-backend-origin>`
   - `aidfast-community-staging`: `VITE_APP_MODE=community`, `VITE_API_URL=<render-backend-origin>`
6. **Bind Exact CORS Origins:** Update `CORS_ORIGINS` on Render to `<pharmacy-vercel-origin>,<community-vercel-origin>` (no trailing slashes) and redeploy.
7. **Live Smoke-Test Checklist:**
   - [ ] `GET <backend>/api/health` returns `200 OK` JSON (`status: "OK"`).
   - [ ] Login on Pharmacy Portal with `demo-multi@example.invalid` succeeds and lands on `Demo Care Pharmacy - North` (`PHARMACIST`).
   - [ ] Switch branch to `Demo Health Pharmacy - South` — role updates to `STAFF`, settings page turns read-only, and stale North views are cleared.
   - [ ] Calling a North `:pharmacyId` endpoint with a South-scoped token returns JSON `403 CROSS_PHARMACY_ACCESS_DENIED`.
   - [ ] `demo-staff@example.invalid` calling `GET /api/v1/auth/audit-logs` returns `403 PERMISSION_DENIED`.
   - [ ] Community Portal loads public medicine search and submits a test request without `PHONE_ENCRYPTION_KEY` errors.
   - [ ] Requests from an unauthorized browser origin are rejected by CORS.
   - [ ] Temporary `SEED_DEMO_PASSWORD` and `AIDFAST_ALLOW_STAGING_SEED` are cleared from dashboards and local shells.

---

## 7. Automated Pre-Flight Verification Evidence

### `backend/src/tests/stagingConfig.test.ts` (`TC-STG-01` – `TC-STG-12`)
| Test ID | Description | Result |
| :--- | :--- | :---: |
| `TC-STG-01` | Valid staging env passes `validateRuntimeEnv` (0 errors, 0 warnings) | **PASS** |
| `TC-STG-02` | Missing or invalid-scheme `MONGO_URI` rejected | **PASS** |
| `TC-STG-03` | Missing, short (`<32`), or placeholder `JWT_SECRET` rejected without echoing value | **PASS** |
| `TC-STG-04` | Missing, short, or non-hex `PHONE_ENCRYPTION_KEY` rejected in staging | **PASS** |
| `TC-STG-05` | Missing, wildcard `*`, or path-bearing `CORS_ORIGINS` rejected; `http://` warns | **PASS** |
| `TC-STG-06` | Invalid/out-of-range `PORT` rejected | **PASS** |
| `TC-STG-07` | `assertRuntimeEnv` throws listing keys without leaking secrets | **PASS** |
| `TC-STG-08` | AES-256-GCM `encryptPhone`/`decryptPhone` round-trip succeeds & detects tampering | **PASS** |
| `TC-STG-09` | JWT sign/verify round-trip uses staging secret & `aidfast-api` issuer | **PASS** |
| `TC-STG-10` | Seed guard blocks `production`, missing opt-in, non-staging DB, short password, DB mismatch | **PASS** |
| `TC-STG-11` | Seed guard allows matching staging DB; all fixtures strictly anonymized (`@example.invalid`) | **PASS** |
| `TC-STG-12` | Both `.env.staging.example` templates contain placeholders only | **PASS** |

### Full Build & Suite Metrics
```text
# Backend TypeScript compilation
npm --prefix backend run build
→ Exited with code 0 (0 errors)

# Seed script safety check (default, unflagged execution)
node backend/dist/scripts/seedStagingDemo.js
→ Exited with code 1: [seed:staging blocked] Set AIDFAST_ALLOW_STAGING_SEED=YES to explicitly authorize staging seeding.

# Platform, Security, Audit, Settings, Isolation & Staging Test Suites
node --test backend/dist/tests/stagingConfig.test.js backend/dist/tests/tenantIsolation.test.js backend/dist/tests/security.test.js backend/dist/tests/auditTrail.test.js backend/dist/tests/settingsWorkflow.test.js
→ ℹ tests 106 | pass 106 | fail 0 | duration_ms 4135.44

# Vercel-mode frontend staging builds (VERCEL=1, VITE_API_URL=https://aidfast-api-staging.onrender.com)
VITE_APP_MODE=pharmacy  → ✓ built in 508ms (0 errors)
VITE_APP_MODE=community → ✓ built in 318ms (0 errors)
```

---

## 8. Sign-Off

The staging deployment configuration, secret validation layer, anonymized seed script, and pre-flight verification suite are complete and verified. Once the live Render and Vercel URLs are deployed using Section 6, update Section 3 with the final live staging URL candidates and mark each smoke test complete.

**Signed Off By:** Member 1 (Platform, Authentication, RBAC & Multi-Tenant Infrastructure)  
**Date:** December 27, 2026
