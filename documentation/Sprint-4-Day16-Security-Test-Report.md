# AidFast — Sprint 4 Day 16: Full Security Regression Test Report
**IS5109 Community Project | Group 08 | 6 Members | Sprint 4 Security Gate**  
**Role / Security Lead:** Member 1 (Platform, Authentication, RBAC & Multi-Tenant Infrastructure)  
**Date:** December 31, 2026  
**Status:** 100% PASSING (`228 / 228` active backend tests, `0` failed, `2` skipped)  
**Output Deliverable:** Security Test Report (`Output: security test report`)  

---

## 1. Executive Summary

Sprint 4 Day 16 executed a full regression across AidFast's **authentication, role-based access control (RBAC), PII masking, tenant isolation, and public anti-enumeration** layers—explicitly covering all routes added in **PR #82 (M2/M5)** and **PR #83 (M6)** alongside all Sprint 2–3 controls.

1. **New Regression Suite ([`backend/src/tests/sprint4SecurityRegression.test.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/tests/sprint4SecurityRegression.test.ts)):**
   - Added **19 new security assertions** (`TC-S4-01` – `TC-S4-19`).
   - Reproduced and resolved a defense-in-depth router gap (`S4-SEC-01`), middleware inconsistency (`S4-SEC-02`), and reverse-proxy rate-limiting configuration gap (`OBS-S4-01`).
2. **Full Monorepo Regression Verification:**
   - **Backend (`npm --prefix backend test`):** `tsc` **0 errors** | **`230` tests: `228` passed, `0` failed, `2` skipped** (`10.35s`).
   - **Frontend CI:** `eslint .`, `checkM2Day4.cjs`, `community` build, and `pharmacy` build **all passing** (confirmed green in GitHub Actions PR check).

---

## 2. Prioritized Security Defect Register

| ID | Priority | Severity | Module(s) | Description & Root Cause | Status / Disposition |
| :--- | :---: | :---: | :---: | :--- | :--- |
| **`S4-SEC-01`** | **P1** | **Low–Med** | M2 / M1 | [`inventoryStatusRoutes.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/routes/inventoryStatusRoutes.ts) lacked self-contained `router.use(authenticate, requireSelectedPharmacy, matchPharmacyParam)`, relying only on `server.ts` wrapping the mount (failing `TC-S4-08`, `TC-S4-09`, `TC-S4-10` on direct mount). | **FIXED (Day 16):** Added `router.use(authenticate, requireSelectedPharmacy, matchPharmacyParam)` inside `inventoryStatusRoutes.ts`. |
| **`S4-SEC-02`** | **P2** | **Low** | M6 / M1 | `POST .../community-requests/:requestId/responses` in [`communityRequestRoutes.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/routes/communityRequestRoutes.ts#L26-L33) omitted explicit `requireSelectedPharmacy` ahead of `matchPharmacyParam`. | **FIXED (Day 16):** Added `requireSelectedPharmacy` to align middleware ordering uniformly. |
| **`OBS-S4-01`** | **P2** | **Medium** *(Prod)* | M1 / DevOps | Express did not set `trust proxy`, meaning `express-rate-limit` and audit logs behind Render/Vercel reverse proxies could key on the proxy IP instead of each real client IP. | **FIXED (Day 16):** Added `app.set('trust proxy', 1)` in [`server.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/server.ts#L50-L53). |
| **`S4-SEC-03`** | — | **Verified** | M6 | `DEF-04` (`requests:read`) confirmed fixed and `phone` decryption in [`communityRequestController.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/controllers/communityRequestController.ts#L64-L72) confirmed restricted to `ADMIN` / `PHARMACIST` (`STAFF`/`VERIFIER` receive `null`). | **Locked in by `TC-S4-12` & `TC-S4-19`.** |
| **`DEF-02`** | **P3** | **Medium** *(Completeness)* | M5 | `501` stubs remain in `alertController.ts` (7 endpoints) and `safetyController.ts` (6 endpoints; `applySafetyAction` is implemented and audited). | **Open — Sprint 4 M5** |
| **`DEF-03`** | **P4** | **Low** | M3 | `501` stubs remain: `POST /grns/:id/reverse` and `PATCH /suppliers/:id/deactivate`. | **Open — Sprint 4 M3** |
| **`DEF-05`** | **P2** | **Medium** *(Release)* | M1 / DevOps | Live Render backend + 2 Vercel staging portal deployments and final `CORS_ORIGINS` binding. | **Open — Sprint 4 Deployment** |
| **`OBS-S4-02`** | **P3** | **Low** *(Scale)* | M6 / DevOps | `publicRequestRateLimit.ts` uses the default in-memory store; works for single-instance Render staging, should move to Redis/shared store if horizontally scaled. | **Track for Production** |

---

## 3. Security Regression Suite Coverage Matrix

| Suite | File | Scope | Subtests | Result |
| :--- | :--- | :--- | :---: | :---: |
| **Sprint 4 Regression** | [`sprint4SecurityRegression.test.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/tests/sprint4SecurityRegression.test.ts) | Auth (`401` missing/forged/expired/wrong-issuer), `dashboard/overview`, `inventoryStatusRoutes`, `stockAdjustmentRoutes`, `community-requests` PII masking & response RBAC, public anti-enumeration, `ROLE_PERMISSIONS` integrity | 19 | **PASS** |
| **Cross-Tenant & Switching** | [`tenantIsolation.test.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/tests/tenantIsolation.test.ts) | 12 parameterized route groups + write verbs, unselected JWTs, `select-pharmacy` role downgrade, mid-session revocation, audit log isolation (`F-01`/`F-02`), `my-pharmacies` (`F-03`), foreign IDs & body spoofing, `matchPharmacyParam` edge cases (`F-05`) | 37 | **PASS** |
| **Auth, RBAC & Errors** | [`security.test.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/tests/security.test.ts) | JWT lifecycle, settings RBAC, admin self-demotion/removal guards, centralized JSON error mapping (`CastError`, `ValidationError`, `E11000`), user audit logs | 22 | **PASS** |
| **Operational Audit Trail** | [`auditTrail.test.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/tests/auditTrail.test.ts) | GRN, sales, returns, safety actions, stock adjustments (`DEF-01` verified), unauthorized zero-audit guarantees | 12 | **PASS** |
| **Settings & Tenant Validation** | [`settingsWorkflow.test.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/tests/settingsWorkflow.test.ts) | IANA timezone, low-stock threshold, expiry alert bands, public availability toggle, cross-pharmacy `403`, `SETTINGS_UPDATED` audit | 18 | **PASS** |
| **Staging Env & Secrets** | [`stagingConfig.test.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/tests/stagingConfig.test.ts) | Fail-fast `assertRuntimeEnv`, AES-256-GCM phone key round-trip & tamper detection, JWT secret round-trip, seed safety guard | 12 | **PASS** |
| **Domain Suites (M2–M6)** | `grn*`, `purchasing`, `salesService`, `returnsService`, `stock*`, `fifo*`, `EligibleStock`, `day8Rules`, `stockCalculations`, `StockSchemas` | Domain tenancy, FIFO, atomic rollback contracts, expiry/availability projection | 108 active (+2 skipped opt-in DB) | **PASS** |

---

## 4. Verification Evidence

### Backend Build & Full 20-Suite Run
```text
npm --prefix backend test
> backend@1.0.0 build -> tsc (0 errors)
> node --test dist/tests/*.test.js
ℹ tests 230
ℹ suites 0
ℹ pass 228
ℹ fail 0
ℹ cancelled 0
ℹ skipped 2
ℹ todo 0
ℹ duration_ms 10345.3784
```

---

## 5. Summary of Day 16 Fixes & Sign-Off

- **Zero Critical or High security defects remain open** across authentication, role authorization, PII masking, or multi-tenant isolation.
- Fixes applied directly to resolve CI and hardening findings:
  - [`backend/src/routes/inventoryStatusRoutes.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/routes/inventoryStatusRoutes.ts) (`S4-SEC-01`)
  - [`backend/src/routes/communityRequestRoutes.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/routes/communityRequestRoutes.ts) (`S4-SEC-02`)
  - [`backend/src/server.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/server.ts) (`OBS-S4-01`: `app.set('trust proxy', 1)`)

**Signed Off By:** Member 1 (Platform, Authentication, RBAC & Multi-Tenant Infrastructure)  
**Date:** December 31, 2026
