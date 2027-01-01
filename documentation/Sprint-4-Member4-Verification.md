# Sprint 4 Member 4 Verification and Handover

**Scope:** FIFO sales, returns, damaged-item disposal and stock-adjustment
integration.  
**Branch:** `member4-sprint4`  
**Status:** Local implementation in progress; stakeholder UAT and deployed
smoke validation require a configured test deployment and participants.

## Sprint 4 deliverables

| Plan day | Member 4 task | Evidence / status |
|---|---|---|
| 16 | Test FIFO, split allocations, returns, disposal and concurrent sales | FIFO tie-break/safety-boundary tests and a replica-set integration test for concurrent disposal were added. Existing transaction tests cover split allocations and concurrent checkout. Run `npm --prefix backend run test:day11` before sign-off. |
| 17 | Fix transaction defects and document FIFO/stock rules | Damaged customer-return records now have an authorized, audited, single-use disposal action. See [M4-Sales-Returns-Operations.md](./M4-Sales-Returns-Operations.md). |
| 18 | Demonstrate sales, returns, disposal and adjustments; record stakeholder changes | **Pending stakeholder session.** Use the UAT checklist below; record attendee, date, result and follow-up issue before marking complete. |
| 19 | Smoke test sale/return/adjustment stock effects on deployment | **Pending deployment credentials and target URL.** Do not use production pharmacy data for test transactions. |
| 20 | Finalize FIFO, sale, return, damage and adjustment documentation/demo | Operations guide is prepared; final demo and UAT evidence remain pending. |

## Automated coverage

The transaction suite uses a disposable, local MongoDB replica set. It covers:

- FIFO ordering, split allocation and rejection of expired/blocked lots.
- Concurrent completion for multiple draft sales competing for the last unit.
- Transaction rollback, retry and idempotent replay.
- Customer and distributor return source validation, quantity reservations,
  review decisions and signed stock-ledger reconciliation.
- Damaged return disposal authorization, reason validation, one-time status
  transition, audit record and unchanged source-batch balance.

Required checks:

```powershell
npm --prefix backend test
npm --prefix backend run test:day11
npm --prefix frontend run lint
npm --prefix frontend run build
```

The full backend suite passed before the Sprint 4 edits (239 passed, 0 failed,
5 skipped). Frontend lint passed after the disposal UI edit. The latest backend
build and integration suite, and the frontend production build, still need to
be run against this branch before sign-off.

## Stakeholder UAT checklist

- [ ] Complete a sale that draws from two FIFO lots; confirm the oldest eligible
  lot is consumed first and the allocation history is visible.
- [ ] Attempt a sale from expired, blocked and quarantined inventory; confirm
  completion is rejected without partial stock changes.
- [ ] Create a customer return from a completed sale, review it as quarantine,
  and confirm it is not returned to saleable stock.
- [ ] Approve a damaged customer return, record its physical disposal with a
  reason, and confirm the source batch balance does not change during disposal.
- [ ] Create and approve a distributor return from a confirmed GRN; confirm the
  GRN item quantity and batch ledger reconcile.
- [ ] Submit and separately approve a stock adjustment; verify the requester's
  own approval is denied and the ledger changes only after approval.
- [ ] Record stakeholder, date, environment, expected/actual result and any
  follow-up issue for each check.

## Deployed smoke checklist

- [ ] Confirm the target API health endpoint and selected pharmacy before testing.
- [ ] Verify a sale's stock-out and allocation history in the deployed
  pharmacy's ledger.
- [ ] Verify customer return quarantine/damage and disposal do not add stock;
  verify approved restock posts only to a quarantined source batch.
- [ ] Verify an approved distributor return posts stock-out once.
- [ ] Verify stock adjustment approval and ledger effects, including audit
  entries.
- [ ] Confirm rejected/failed requests leave balances and allocations unchanged.
- [ ] Attach sanitized response/ledger evidence; do not capture credentials or
  patient/customer personal information.

No deployed smoke-test or stakeholder sign-off is claimed by this document.
