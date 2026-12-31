# AidFast — Sprint 4 Day 17: Release Candidate & Hardening Report
**IS5109 Community Project | Group 08 | 6 Members | Sprint 4 Release Candidate Gate**  
**Role / Platform Owner:** Member 1 (Platform, Authentication, RBAC, Observability & Release Engineering)  
**Date:** December 31, 2026  
**Candidate Version:** `v1.0.0-rc1`  
**Status:** HARDENED & VERIFIED (`237` passed, `0` failed, `2` skipped across 21 backend suites + both frontend builds green)  
**Output Deliverable:** Release Candidate Package (`Output: release candidate`)  

---

## 1. Executive Summary

Sprint 4 Day 17 delivers the hardened **AidFast `v1.0.0-rc1` Release Candidate**:

1. **Structured HTTP Access Logging & Request Correlation ([`accessLogger.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/middleware/accessLogger.ts)):**
   - Attaches/propagates safe `X-Request-Id` headers (`crypto.randomUUID()` fallback, rejects malformed/control-character values).
   - Emits single-line structured JSON access logs (`timestamp`, `level`, `type`, `requestId`, `method`, `path`, `statusCode`, `durationMs`, `ip`, `userId`, `pharmacyId`, `userAgent`).
   - Strips query strings and **never logs** `Authorization`, cookies, passwords, request bodies, or decrypted phone numbers.
   - Maps levels automatically (`info` `<400`, `warn` `4xx`, `error` `5xx`) and respects `ACCESS_LOG_ENABLED=false` (and silences automatically when `NODE_ENV=test`).
2. **HTTP Security Headers & Payload Size Cap ([`securityHeaders.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/middleware/securityHeaders.ts), [`server.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/server.ts)):**
   - Disabled `X-Powered-By: Express`.
   - Enforced `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and `Strict-Transport-Security: max-age=31536000; includeSubDomains` in `staging`/`production`.
   - Bounded JSON payloads to `1mb` (`express.json({ limit: '1mb' })`), rejecting oversized payloads with `413`.
   - Retains `app.set('trust proxy', 1)` (from Day 16) for accurate client IPs behind Render/Vercel proxies.
3. **Production & Staging Environment Blueprints:**
   - Added secret-free production templates: [`backend/.env.production.example`](file:///c:/Users/aseka/Downloads/AidFast/backend/.env.production.example) and [`frontend/.env.production.example`](file:///c:/Users/aseka/Downloads/AidFast/frontend/.env.production.example) (zero seed flags, HTTPS-only origins, `ACCESS_LOG_ENABLED=true`).
   - Updated [`render.yaml`](file:///c:/Users/aseka/Downloads/AidFast/render.yaml) to define **both** `aidfast-api-staging` and `aidfast-api-production` (`healthCheckPath: /api/health`, `autoDeploy: false`, all secrets `sync: false`).
4. **Release Candidate Automated Suite ([`releaseCandidate.test.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/tests/releaseCandidate.test.ts)):**
   - Verified `TC-RC-01` – `TC-RC-08` (**9 / 9** tests passing, `148.5ms`).

---

## 2. Access Log Schema Specification

```json
{
  "timestamp": "2026-12-31T13:34:00.000Z",
  "level": "info",
  "type": "http_access",
  "requestId": "req-trace_2026.01",
  "method": "GET",
  "path": "/api/v1/pharmacies/6b36.../settings",
  "statusCode": 200,
  "durationMs": 14,
  "ip": "203.0.113.10",
  "userId": "6b36...",
  "pharmacyId": "6b36...",
  "userAgent": "Mozilla/5.0 ..."
}
```

- **Correlation:** Callers may supply a safe `X-Request-Id` (`^[A-Za-z0-9._-]{1,64}$`); invalid values are replaced with a UUID.
- **PII / Secret Safety:** Query strings are stripped (`?trackingToken=...` removed), and headers/bodies are never serialized.

---

## 3. Staging vs. Production Environment Matrix

| Setting | Staging (`aidfast-api-staging`) | Production (`aidfast-api-production`) |
| :--- | :--- | :--- |
| **`NODE_ENV`** | `staging` | `production` |
| **`PORT`** | `8080` | `8080` |
| **`ACCESS_LOG_ENABLED`** | `"true"` | `"true"` |
| **Database (`MONGO_URI`)** | `aidfast_staging` (replica set, `sync: false`) | `aidfast_production` (isolated replica set, `sync: false`) |
| **`JWT_SECRET`** | Unique 96-char hex (`sync: false`) | Separate unique 96-char hex (`sync: false`) |
| **`PHONE_ENCRYPTION_KEY`** | Unique 64-char hex / 32 bytes (`sync: false`) | Separate unique 64-char hex / 32 bytes (`sync: false`) |
| **`CORS_ORIGINS`** | Exact HTTPS staging Vercel origins (`sync: false`) | Exact HTTPS production Vercel origins (`sync: false`) |
| **Demo Seed Flags** | Allowed once (`AIDFAST_ALLOW_STAGING_SEED=YES`, then cleared) | **Prohibited** (blocked by `NODE_ENV=production`) |
| **HSTS Header** | Enabled (`max-age=31536000; includeSubDomains`) | Enabled (`max-age=31536000; includeSubDomains`) |
| **Render Plan** | `free` (`autoDeploy: false`) | `starter` (`autoDeploy: false`) |
| **Health Check** | `GET /api/health` | `GET /api/health` |

---

## 4. Release Candidate Verification Evidence

### `releaseCandidate.test.ts` (`TC-RC-01` – `TC-RC-08`)
| Test ID | Description | Result |
| :--- | :--- | :---: |
| `TC-RC-01` | Generates `X-Request-Id` and logs structured JSON entry with `userId`/`pharmacyId` | **PASS** |
| `TC-RC-02` | Propagates valid caller `X-Request-Id` and replaces invalid/unsafe values | **PASS** |
| `TC-RC-03` | Strips query strings; never leaks `Authorization`, `Cookie`, or body password | **PASS** |
| `TC-RC-04` | Maps `4xx -> warn`, `5xx -> error`, and respects `ACCESS_LOG_ENABLED=false` | **PASS** |
| `TC-RC-05` | Sets security headers, hides `X-Powered-By`, enables HSTS in `staging`/`production` only | **PASS** |
| `TC-RC-06` | Rejects oversized JSON payloads (`>1mb`) with `413` | **PASS** |
| `TC-RC-07` | Production `.env` templates contain placeholders only and zero seed flags | **PASS** |
| `TC-RC-08` | `render.yaml` declares staging + production services with `/api/health` & `sync: false` | **PASS** |

### Full Monorepo Gate Metrics
```text
Backend (21 test suites):
  tsc build                  → 0 errors
  Existing 20 suites         → 228 passed, 0 failed, 2 skipped (opt-in live DB tests)
  releaseCandidate.test.js   →   9 passed, 0 failed
  Total across 21 suites     → 237 passed, 0 failed, 2 skipped

Frontend:
  eslint .                   → 0 errors, 0 warnings
  checkM2Day4.cjs            → 11 / 11 passed
  build (community)          → 73 modules, built in 392ms
  build (pharmacy)           → 73 modules, built in 346ms
```

---

## 5. Open Non-Blocking Items (Tracked for Final Polish / Post-RC1)

- **`DEF-02` (M5):** `501` stubs remain in `alertController.ts` (7 endpoints) and `safetyController.ts` (6 endpoints; `applySafetyAction` is live and audited).
- **`DEF-03` (M3):** `501` stubs remain for `POST /grns/:id/reverse` and `PATCH /suppliers/:id/deactivate`.
- **`OBS-S4-02` (Scale):** `publicRequestRateLimit.ts` uses an in-memory store (acceptable for single-instance Render; move to Redis before horizontal scaling).
- **Live Cloud Provisioning:** Connect Render (`render.yaml`) and both Vercel projects (`community` + `pharmacy`), fill secret managers, bind exact `CORS_ORIGINS`, and run final smoke checks.

---

## 6. Tagging & Promoting the Release Candidate

After committing and merging this PR into `main` with all 3 GitHub Actions checks green:

```powershell
git checkout main
git pull origin main
git tag -a v1.0.0-rc1 -m "AidFast Sprint 4 Day 17 Release Candidate 1"
git push origin v1.0.0-rc1
```

**Signed Off By:** Member 1 (Platform, Authentication, RBAC, Observability & Release Engineering)  
**Date:** December 31, 2026
