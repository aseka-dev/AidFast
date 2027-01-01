# Member 4: Sales, Returns, Damage and Adjustments

## Ownership

Member 4 owns pharmacy sales, FIFO allocation, customer and distributor return
workflows, and the returns/disposal experience. Stock balances are changed only
through Member 2's central stock-posting service. The stock-adjustment API and
ledger rules remain Member 2-owned; Member 4 integrates the review screen with
those endpoints.

## Sales and FIFO

- Creating a sale stores a tenant-scoped `DRAFT`; it does not change stock.
- Completion validates that the medicine and pharmacy listing are active, then
  selects eligible lots by `receivedDate` ascending and batch ID ascending.
- A lot is saleable only while active, not expired in the pharmacy business
  date, and not blocked, quarantined, under review, or matched to a safety
  notice.
- A sale can split an item across several lots. Each allocation and stock-out
  movement is written in the same transaction as the sale completion.
- Insufficient stock, a posting error, or a concurrent change aborts the whole
  completion. Balances cannot be negative, and retrying an already completed
  sale does not post stock again.

## Returns and damaged-item disposal

- A customer return must reference a completed sale and one of its recorded
  sale-item allocations. Pending return quantities are reserved so concurrent
  requests cannot return more than was sold.
- Customer returns default to quarantine. A reviewer may retain the quarantine,
  record the item as damaged, or approve restocking. Restocking credits the
  original batch only when that batch is quarantined, using the central posting
  service.
- A distributor return must reference an accepted item from a confirmed GRN.
  Approval posts a stock-out movement and records the returned quantity against
  that GRN item.
- An approved customer return marked `DAMAGED` creates a damaged-stock record.
  Its item was not added back to the batch balance. Marking it disposed records
  the disposal date, reviewer and reason; it does not post another batch
  movement.
- Only users with `returns:approve` can dispose damaged customer returns. The
  endpoint is `POST /api/v1/pharmacies/:pharmacyId/returns/damaged-stock/:id/dispose`
  with `{ "reason": "..." }`. A reason of 3–500 characters is required. The
  action is audited as `DAMAGED_STOCK_DISPOSED` and can succeed only once.
- `GET /api/v1/pharmacies/:pharmacyId/returns/damaged-stock` lists these
  pharmacy-scoped records for review and disposal.

## Stock adjustments

The Member 4 inventory screen submits adjustment requests through the
Member 2-owned API. A different authorized reviewer must approve a request
before the central stock-posting service records it. The screen does not edit
batch quantities directly.

## Verification commands

From the repository root:

```powershell
npm --prefix backend test
npm --prefix backend run test:day11
npm --prefix frontend run lint
npm --prefix frontend run build
```

The transaction integration command starts an isolated local MongoDB replica
set; it does not use the application's configured database.
