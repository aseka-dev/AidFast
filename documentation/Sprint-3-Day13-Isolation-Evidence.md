# AidFast — Sprint 3 Day 13: Cross-Tenant Isolation & Pharmacy-Switching Evidence Report
**IS5109 Community Project | Group 08 | 6 Members | Sprint 3 Quality Gate**  
**Role / Platform Owner:** Member 1 (Platform, Authentication, RBAC & Multi-Tenant Infrastructure)  
**Date:** December 27, 2026  
**Status:** 100% VERIFIED & REMEDIATED  
**Output Deliverable:** Cross-Tenant Isolation Evidence Report (`Output: isolation evidence`)  

---

## 1. Executive Summary & Scope

Sprint 3 Day 13 executed a structured cross-tenant penetration assessment covering all **18 selected-pharmacy route groups**, the **pharmacy-switching lifecycle** (`POST /api/v1/auth/select-pharmacy`), **mid-session revocation**, **foreign ObjectId/body spoofing**, and **client-side branch-switching state hygiene**.

1. **Automated Penetration Test Suite ([`backend/src/tests/tenantIsolation.test.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/tests/tenantIsolation.test.ts)):**
   - Authored **37 subtests** (`TC-ISO-01` – `TC-ISO-34`, including `12b`, `17b`, `17c`) executed via Node's native test runner (`node --test`) over an isolated in-memory Express server mirroring `server.ts`.
   - Captured authentic **before-fix baseline failures** (`33 passed, 4 subtests failed`) reproducing real isolation and authorization defects.
2. **Findings Remediated (`F-01` – `F-06`):**
   - Fixed a **High-severity cross-tenant audit log leak** on pharmacy switching (`F-01`).
   - Closed a **Medium-severity missing RBAC guard** on `GET /api/v1/auth/audit-logs` (`F-02`).
   - Hardened `GET /api/v1/pharmacies/my-pharmacies` against orphaned roles and aligned permission merging (`F-03`).
   - Standardized explicit `requireSelectedPharmacy` ordering across M5 and M6 pharmacy-scoped routes (`F-04`).
   - Tightened `matchPharmacyParam` against empty-string and array parameter bypass edge cases (`F-05`).
   - Eliminated stale cross-tenant UI state on client-side pharmacy switching (`F-06`).
3. **Final Verification:**
   - Re-ran the full platform, security, audit, settings, and isolation suites: **93 passed, 0 failed (`2.14s`)**.
   - Backend TypeScript compilation (`tsc`): **0 errors**.
   - Frontend ESLint (`eslint .`) & Vite production build: **0 errors, 0 warnings (`440ms`)**.

---

## 2. Selected-Pharmacy Route Inventory Audited

All tenant-scoped routes mounted in [`backend/src/server.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/server.ts) were audited:

### Parameterized (`:pharmacyId`) Route Groups (12)
| # | Route Prefix | Module | Middleware Perimeter |
| :---: | :--- | :--- | :--- |
| 1 | `/api/v1/pharmacies/:pharmacyId/settings` | M1 Settings | `authenticate` → `requireSelectedPharmacy` → `matchPharmacyParam` → `requirePermission` |
| 2 | `/api/v1/pharmacies/:pharmacyId/suppliers` | M3 Purchasing | `authenticate` → `requireSelectedPharmacy` → `matchPharmacyParam` → `requirePermission` |
| 3 | `/api/v1/pharmacies/:pharmacyId/purchase-orders` | M3 Purchasing | `authenticate` → `requireSelectedPharmacy` → `matchPharmacyParam` → `requirePermission` |
| 4 | `/api/v1/pharmacies/:pharmacyId/grns` | M3 GRN | `authenticate` → `requireSelectedPharmacy` → `matchPharmacyParam` → `requirePermission` |
| 5 | `/api/v1/pharmacies/:pharmacyId/sales` | M4 Sales | `authenticate` → `requireSelectedPharmacy` → `matchPharmacyParam` → `requirePermission` |
| 6 | `/api/v1/pharmacies/:pharmacyId/returns` | M4 Returns | `authenticate` → `requireSelectedPharmacy` → `matchPharmacyParam` → `requirePermission` |
| 7 | `/api/v1/pharmacies/:pharmacyId/medicines` | M2 Catalog | `authenticate` → `requireSelectedPharmacy` → `matchPharmacyParam` → `requirePermission` |
| 8 | `/api/v1/pharmacies/:pharmacyId/batches` | M2 Inventory | `authenticate` → `requireSelectedPharmacy` → `matchPharmacyParam` → `requirePermission` |
| 9 | `/api/v1/pharmacies/:pharmacyId/stock-adjustments` | M4 Adjustments | `authenticate` → `requireSelectedPharmacy` → `matchPharmacyParam` → `requirePermission` |
| 10 | `/api/v1/pharmacies/:pharmacyId/alerts` & `/notifications` | M5 Alerts | `authenticate` → `requireSelectedPharmacy` → `matchPharmacyParam` → `requirePermission` *(hardened F-04)* |
| 11 | `/api/v1/pharmacies/:pharmacyId/safety-matches` & `/safety-notices/:noticeId/match` | M5 Safety | `authenticate` → `requireSelectedPharmacy` → `matchPharmacyParam` → `requirePermission` *(hardened F-04)* |
| 12 | `/api/v1/pharmacies/:pharmacyId/community-requests` | M6 Requests | `authenticate` → `requireSelectedPharmacy` → `matchPharmacyParam` → `requirePermission` *(hardened F-04)* |

### Token-Scoped (Non-Parameterized) Tenant Routes (6)
| # | Route | Module | Enforcement Summary |
| :---: | :--- | :--- | :--- |
| 13 | `POST /api/v1/auth/select-pharmacy` | M1 Auth | Verifies active `PharmacyUser` membership, `ACTIVE` pharmacy status, valid role, and issues fresh tenant-scoped JWT |
| 14 | `GET /api/v1/auth/audit-logs` | M1 Audit | Strictly scoped to `req.user.pharmacyId`; gated by `pharmacy:settings` *(fixed F-01 & F-02)* |
| 15 | `GET /api/v1/pharmacies/my-pharmacies` | M1 Platform | Filters active pharmacies and valid roles; merges `ROLE_PERMISSIONS` *(fixed F-03)* |
| 16 | `GET /api/v1/pharmacies/selected` | M1 Platform | Requires valid selected-pharmacy JWT (`400 PHARMACY_SELECTION_REQUIRED` if unset) |
| 17 | `GET / PUT /api/v1/settings` | M1 Settings | Uses `req.user.pharmacyId` exclusively; spoofed body `pharmacyId` ignored |
| 18 | `GET / POST / PUT /:membershipId/role / DELETE /:membershipId` on `/api/v1/users` | M1 Users | Queries strictly include `pharmacyId: req.user.pharmacyId`; foreign IDs return `404` |

---

## 3. Penetration Test Findings & Remediation Log

| ID | Severity | Location | Root Cause | Before Fix | Fix Applied | After Fix |
| :--- | :---: | :--- | :--- | :--- | :--- | :---: |
| **F-01** | **High** | [`authController.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/controllers/authController.ts#L396-L413) | `getAuditLogs` queried `$or: [{ pharmacyId }, { userId: req.user?.userId }]`. Multi-tenant users switching from Pharmacy A to Pharmacy B received Pharmacy A audit logs matching their `userId`. | `TC-ISO-26` **FAIL** (`1 !== 0`: leaked 1 Pharmacy A log while scoped to B) | Scoped query strictly to `{ pharmacyId }` and added defensive `400 PHARMACY_SELECTION_REQUIRED` check. | **PASS** (0 leaked) |
| **F-02** | **Medium** | [`authRoutes.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/routes/authRoutes.ts#L44-L50) | `GET /api/v1/auth/audit-logs` had no `requirePermission` guard, allowing low-privilege `STAFF` roles to read tenant audit history. | `TC-ISO-27` **FAIL** (`200 !== 403`: `STAFF` received `200 OK`) | Added `requirePermission(PERMISSIONS.SETTINGS_MANAGE)` (`pharmacy:settings`) so only `ADMIN` and `PHARMACIST` can read audit logs. | **PASS** (`403 PERMISSION_DENIED`) |
| **F-03** | **Low–Med** | [`pharmacyController.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/controllers/pharmacyController.ts#L22-L38) | `getMyPharmacies` dereferenced `item.roleId.name` without null-checking orphaned roles and omitted `ROLE_PERMISSIONS` fallback merging. | `TC-ISO-28` **FAIL** (`500 !== 200`: `"Unable to retrieve pharmacies"`) | Filtered `item.pharmacyId && item.roleId?.name` and merged `ROLE_PERMISSIONS` consistently with `login` and `selectPharmacy`. | **PASS** (`200`, merged perms) |
| **F-04** | **Low** | [`alertRoutes.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/routes/alertRoutes.ts), [`safetyRoutes.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/routes/safetyRoutes.ts), [`communityRequestRoutes.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/routes/communityRequestRoutes.ts) | M5/M6 pharmacy-scoped routes skipped explicit `requireSelectedPharmacy` ahead of `matchPharmacyParam`; shared `/safety-notices` routes relied on `requirePermission` returning `403`. | Inconsistent middleware ordering | Inserted `requireSelectedPharmacy` uniformly across all pharmacy-scoped and shared notice routes. | **PASS** (`400 PHARMACY_SELECTION_REQUIRED`) |
| **F-05** | **Low** | [`matchPharmacyParam.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/middleware/matchPharmacyParam.ts#L20-L37) | Truthiness check (`if (req.params.pharmacyId && ...)`) bypassed validation for empty-string `""` and did not reject array params. | `TC-ISO-34` **FAIL** (`true !== false`: `""` bypassed check) | Checked `rawPharmacyParam !== undefined`, rejecting arrays, non-strings, empty/whitespace strings, and mismatches with `403 CROSS_PHARMACY_ACCESS_DENIED`. | **PASS** (`403`) |
| **F-06** | **Medium** | [`DashboardLayout.tsx`](file:///c:/Users/aseka/Downloads/AidFast/frontend/src/pharmacy/layout/DashboardLayout.tsx#L32-L87), [`DashboardSidebar.tsx`](file:///c:/Users/aseka/Downloads/AidFast/frontend/src/pharmacy/layout/DashboardSidebar.tsx#L22-L204) | `<Outlet />` was not keyed by `currentPharmacy?.pharmacyId`, and neither `DashboardHeader` nor `DashboardSidebar` passed `onPharmacySwitched`. Switching branches kept stale Pharmacy A views mounted. | Stale tenant view persisted until manual reload/navigation | Wired `handlePharmacySwitched` (closes mobile drawer + navigates to `/dashboard`) into header and both sidebar switchers, and keyed `<Outlet key={currentPharmacy?.pharmacyId || 'no-pharmacy'} />`. | **Clean remount & reset** |

### Cross-Team Observation (Logged for Member 6)
- [`communityRequestRoutes.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/routes/communityRequestRoutes.ts#L22) enforces permission key `'community-requests:read'`, while [`permissions.ts`](file:///c:/Users/aseka/Downloads/AidFast/backend/src/config/permissions.ts#L51) defines `REQUESTS_READ: 'requests:read'`. Tenant isolation blocks cross-pharmacy access cleanly (`403 CROSS_PHARMACY_ACCESS_DENIED`); Member 6 should align the permission key string when finalizing inbox authorization.

---

## 4. Before vs. After Penetration Test Results

### Baseline Run (`tenantIsolation.test.ts` — Before Fixes)
```text
ℹ tests 38
ℹ suites 0
ℹ pass 33
ℹ fail 5   (4 subtest failures: TC-ISO-26, TC-ISO-27, TC-ISO-28, TC-ISO-34 + parent suite)
ℹ duration_ms 4265.58
```

### Final Verification Matrix (`tenantIsolation.test.ts` — After Fixes)

| Group | Test IDs | Coverage Description | Expected Status / Code | Result |
| :--- | :--- | :--- | :--- | :---: |
| **A. URL Mismatch** | `TC-ISO-01` – `TC-ISO-12` | Pharmacy A JWT requests Pharmacy B URL across all 12 parameterized route groups | `403 CROSS_PHARMACY_ACCESS_DENIED` (JSON) | **12 / 12 PASS** |
| **A2. Write Mismatch** | `TC-ISO-12b` | Cross-pharmacy `PUT`/`POST` writes on settings, alerts, safety, stock adjustments | `403 CROSS_PHARMACY_ACCESS_DENIED` (JSON) | **PASS** |
| **B. Unselected JWT** | `TC-ISO-13` – `TC-ISO-17c` | Post-login JWT without `pharmacyId` hits platform, settings, users, audit logs, M5 & M6 routes | `400 PHARMACY_SELECTION_REQUIRED` | **7 / 7 PASS** |
| **C. Pharmacy Switching** | `TC-ISO-18` – `TC-ISO-23` | Switch `A (PHARMACIST) -> B (STAFF)`: new JWT downgrades role/perms, blocks writes & A URLs; rejects unlinked (`403`), inactive (`404`), malformed (`400`) IDs | `200` / `403` / `404` / `400` | **6 / 6 PASS** |
| **D. Mid-Session Revocation** | `TC-ISO-24` – `TC-ISO-25` | Replaying valid JWT after membership deactivation or pharmacy status -> `INACTIVE` | `403` immediately | **2 / 2 PASS** |
| **E. Audit Log Isolation** | `TC-ISO-26` – `TC-ISO-27` | Zero Pharmacy A logs leaked while scoped to B (`F-01`); `STAFF` denied (`F-02`) | `200` (0 leaked) / `403 PERMISSION_DENIED` | **2 / 2 PASS** |
| **F. `my-pharmacies` Resilience** | `TC-ISO-28` | Skips inactive pharmacy & orphaned roleId; merges `ROLE_PERMISSIONS` (`F-03`) | `200` (2 valid pharmacies, no `500`) | **PASS** |
| **G. Foreign ID & Spoofing** | `TC-ISO-29` – `TC-ISO-33` | Foreign `membershipId`, `batchId`, `medicineId`, stock adjustment `batchId`, spoofed `PUT /settings` body `pharmacyId` | `404` / ignored (`Pharmacy B` untouched) | **5 / 5 PASS** |
| **H. Param Edge Cases** | `TC-ISO-34` | `matchPharmacyParam` rejects `""` and `[pharmacyB, pharmacyA]` array params (`F-05`) | `403 CROSS_PHARMACY_ACCESS_DENIED` | **PASS** |

---

## 5. Integrated Quality Gate Verification

### 1. Backend Build (`tsc`)
```bash
npm --prefix backend run build
# Exited with code 0 (0 TypeScript errors)
```

### 2. Integrated Platform, Security & Isolation Test Suites
```bash
node --test backend/dist/tests/tenantIsolation.test.js backend/dist/tests/security.test.js backend/dist/tests/auditTrail.test.js backend/dist/tests/settingsWorkflow.test.js
# ℹ tests 93
# ℹ suites 0
# ℹ pass 93
# ℹ fail 0
# ℹ duration_ms 2140.32
```

### 3. Frontend Lint & Build
```bash
npm --prefix frontend run lint
# Exited with code 0 (0 errors, 0 warnings)

npm --prefix frontend run build
# ✓ 72 modules transformed.
# ✓ built in 440ms
# Exited with code 0
```

---

## 6. Sign-Off Checklist

- [x] All 12 parameterized route groups verified to reject cross-pharmacy URL mismatches with JSON `403 CROSS_PHARMACY_ACCESS_DENIED`.
- [x] All selected-pharmacy routes verified to reject unselected JWTs with `400 PHARMACY_SELECTION_REQUIRED`.
- [x] Pharmacy switching (`POST /api/v1/auth/select-pharmacy`) verified to re-scope tokens and downgrade/upgrade permissions per tenant.
- [x] Mid-session membership deactivation and pharmacy inactivation verified to invalidate active tokens immediately.
- [x] High-severity cross-tenant audit log leak (`F-01`) and missing audit RBAC guard (`F-02`) reproduced, fixed, and verified.
- [x] Client-side branch switching (`F-06`) hardened to navigate cleanly and remount tenant views immediately.
- [x] Foreign ObjectId references (`users`, `batches`, `medicines`, `stock-adjustments`) and body `pharmacyId` spoofing verified isolated.
- [x] Cross-team note logged for Member 6 (`community-requests:read` vs `requests:read`).

**Signed Off By:** Member 1 (Platform, Authentication, RBAC & Multi-Tenant Infrastructure)  
**Date:** December 27, 2026
