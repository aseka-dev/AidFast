import { useCallback, useEffect, useState } from "react";
import useAuth from "../../shared/context/useAuth";
import {
  createReturn,
  disposeDamagedReturn,
  getDamagedReturns,
  getConfirmedGrns,
  getReturns,
  type DamagedReturnRecord,
  reviewReturn,
  type ConfirmedGrn,
  type ReturnDisposition,
  type ReturnRecord,
  type ReturnType
} from "../services/returnsApi";
import { getSaleHistory, type SaleRecord } from "../services/salesApi";

const medicineName = (
  value: string | { _id: string; medicineName?: string }
) => typeof value === "string" ? "Medicine" : value.medicineName ?? "Medicine";

const allocationRemaining = (allocation: {
  quantity: number;
  returnedQuantity?: number;
  pendingReturnQuantity?: number;
}) =>
  allocation.quantity -
  (allocation.returnedQuantity ?? 0) -
  (allocation.pendingReturnQuantity ?? 0);

export default function ReturnsPage() {
  const auth = useAuth();
  const pharmacyId = auth.currentPharmacy?.pharmacyId;
  const [returnType, setReturnType] = useState<ReturnType>("CUSTOMER_RETURN");
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [grns, setGrns] = useState<ConfirmedGrn[]>([]);
  const [returns, setReturns] = useState<ReturnRecord[]>([]);
  const [damagedReturns, setDamagedReturns] = useState<DamagedReturnRecord[]>([]);
  const [saleId, setSaleId] = useState("");
  const [allocationId, setAllocationId] = useState("");
  const [grnId, setGrnId] = useState("");
  const [grnItemId, setGrnItemId] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [reason, setReason] = useState("");
  const [customerDisposition, setCustomerDisposition] =
    useState<ReturnDisposition>("QUARANTINE");
  const [reviewDispositions, setReviewDispositions] =
    useState<Record<string, ReturnDisposition>>({});
  const [rejectionReason, setRejectionReason] = useState("");
  const [disposalReason, setDisposalReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reviewingId, setReviewingId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const fetchData = useCallback(async () => {
    if (!pharmacyId || !auth.token) {
      throw new Error("Please sign in and select a pharmacy");
    }
    const [saleRecords, returnRecords, confirmedGrns, damagedReturnRecords] =
      await Promise.all([
        getSaleHistory(pharmacyId, auth.token),
        getReturns(pharmacyId, auth.token),
        getConfirmedGrns(pharmacyId, auth.token),
        getDamagedReturns(pharmacyId, auth.token)
      ]);
    return { saleRecords, returnRecords, confirmedGrns, damagedReturnRecords };
  }, [auth.token, pharmacyId]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await fetchData();
      setSales(data.saleRecords);
      setReturns(data.returnRecords);
      setGrns(data.confirmedGrns);
      setDamagedReturns(data.damagedReturnRecords);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load returns data");
    } finally {
      setLoading(false);
    }
  }, [fetchData]);

  useEffect(() => {
    let active = true;
    void fetchData()
      .then((data) => {
        if (!active) return;
        setSales(data.saleRecords);
        setReturns(data.returnRecords);
        setGrns(data.confirmedGrns);
        setDamagedReturns(data.damagedReturnRecords);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Unable to load returns data");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchData]);

  const completedSales = sales.filter((sale) => sale.status === "COMPLETED");
  const selectedSale = completedSales.find((sale) => sale._id === saleId);
  const saleAllocations = (selectedSale?.items ?? []).flatMap((item) =>
      (item.allocations ?? [])
        .filter((allocation) => allocationRemaining(allocation) > 0)
        .map((allocation) => ({
          ...allocation,
          medicineName: medicineName(item.medicineId),
          remaining: allocationRemaining(allocation)
        }))
  );
  const selectedGrn = grns.find((grn) => grn._id === grnId);
  const eligibleGrnItems = (selectedGrn?.items ?? []).filter((item) =>
    item.batchId &&
    item.acceptedQuantity -
      (item.pendingSupplierReturnQuantity ?? 0) -
      (item.returnedSupplierQuantity ?? 0) > 0
  );

  const submitReturn = async () => {
    if (!pharmacyId || !auth.token) {
      setError("Please sign in and select a pharmacy");
      return;
    }
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      setError("Return quantity must be a positive whole number");
      return;
    }
    if (reason.trim().length < 3 || reason.trim().length > 500) {
      setError("Enter a reason between 3 and 500 characters");
      return;
    }

    const items = returnType === "CUSTOMER_RETURN"
      ? [{ saleItemAllocationId: allocationId, quantity, disposition: customerDisposition }]
      : [{ grnItemId, quantity, disposition: "RETURN_TO_SUPPLIER" as const }];
    if (
      (returnType === "CUSTOMER_RETURN" && (!saleId || !allocationId)) ||
      (returnType === "DISTRIBUTOR_RETURN" && (!grnId || !grnItemId))
    ) {
      setError("Select the original sale allocation or confirmed GRN item");
      return;
    }
    const selectedGrnItem = eligibleGrnItems.find(
      (item) => item._id === grnItemId
    );
    const available = returnType === "CUSTOMER_RETURN"
      ? saleAllocations.find((allocation) => allocation._id === allocationId)?.remaining
      : selectedGrnItem
        ? selectedGrnItem.acceptedQuantity -
          (selectedGrnItem.pendingSupplierReturnQuantity ?? 0) -
          (selectedGrnItem.returnedSupplierQuantity ?? 0)
        : undefined;
    if (available !== undefined && quantity > available) {
      setError("Return quantity exceeds the available unreturned quantity");
      return;
    }

    setSaving(true);
    setError("");
    setMessage("");
    try {
      const record = await createReturn(
        pharmacyId,
        auth.token,
        {
          returnType,
          ...(returnType === "CUSTOMER_RETURN" ? { saleId } : {}),
          reason: reason.trim(),
          items
        }
      );
      setMessage(`${record.returnNumber} submitted for review`);
      setSaleId("");
      setAllocationId("");
      setGrnId("");
      setGrnItemId("");
      setQuantity(1);
      setReason("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create return");
    } finally {
      setSaving(false);
    }
  };

  const handleReview = async (
    record: ReturnRecord,
    decision: "APPROVE" | "REJECT"
  ) => {
    if (!pharmacyId || !auth.token) return;
    if (
      decision === "REJECT" &&
      (rejectionReason.trim().length < 3 || rejectionReason.trim().length > 500)
    ) {
      setError("Enter a rejection reason between 3 and 500 characters");
      return;
    }

    setReviewingId(record._id);
    setError("");
    setMessage("");
    try {
      const dispositions = Object.fromEntries(
        record.items.map((item) => [
          item._id,
          record.returnType === "DISTRIBUTOR_RETURN"
            ? "RETURN_TO_SUPPLIER"
            : reviewDispositions[record._id] ?? "QUARANTINE"
        ])
      );
      await reviewReturn(pharmacyId, auth.token, record._id, {
        decision,
        ...(decision === "APPROVE" ? { dispositions } : {}),
        ...(decision === "REJECT"
          ? { rejectionReason: rejectionReason.trim() }
          : {})
      });
      setMessage(
        decision === "APPROVE"
          ? `${record.returnNumber} approved`
          : `${record.returnNumber} rejected`
      );
      setRejectionReason("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to review return");
    } finally {
      setReviewingId("");
    }
  };

  const handleDispose = async (record: DamagedReturnRecord) => {
    if (!pharmacyId || !auth.token) return;
    if (disposalReason.trim().length < 3 || disposalReason.trim().length > 500) {
      setError("Enter a disposal reason between 3 and 500 characters");
      return;
    }

    setReviewingId(record._id);
    setError("");
    setMessage("");
    try {
      await disposeDamagedReturn(
        pharmacyId,
        auth.token,
        record._id,
        disposalReason.trim()
      );
      setMessage("Damaged returned item marked as disposed");
      setDisposalReason("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to dispose damaged return");
    } finally {
      setReviewingId("");
    }
  };

  const canCreate = auth.hasPermission("returns:create");
  const canReview = auth.hasPermission("returns:approve");

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-bold text-emerald-900">
          Returns & Disposal
        </h1>
        <p className="mt-1 text-sm text-gray-500">
          Record customer returns or returns linked to confirmed distributor GRNs.
          Customer stock remains quarantined until it is reviewed.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-lg bg-red-50 p-4 text-red-700">
          {error}
        </div>
      )}
      {message && (
        <div role="status" className="rounded-lg bg-green-50 p-4 text-green-700">
          {message}
        </div>
      )}

      <section className="space-y-5 rounded-xl border border-gray-200 bg-white p-6">
        <h2 className="text-lg font-semibold">Create a Return</h2>
        {!canCreate && (
          <p className="text-sm text-gray-600">
            You do not have permission to create returns.
          </p>
        )}
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-sm">
            Return source
            <select
              value={returnType}
              onChange={(event) => {
                setReturnType(event.target.value as ReturnType);
                setSaleId("");
                setAllocationId("");
                setGrnId("");
                setGrnItemId("");
              }}
              disabled={!canCreate}
              className="mt-2 w-full rounded-lg border border-gray-300 p-3 focus:outline-hidden focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
            >
              <option value="CUSTOMER_RETURN">Customer return from a sale</option>
              <option value="DISTRIBUTOR_RETURN">Return to distributor from a GRN</option>
            </select>
          </label>

          {returnType === "CUSTOMER_RETURN" ? (
            <>
              <label className="block text-sm">
                Completed sale
                <select
                  value={saleId}
                  onChange={(event) => {
                    setSaleId(event.target.value);
                    setAllocationId("");
                  }}
                  disabled={!canCreate}
                  className="mt-2 w-full rounded-lg border border-gray-300 p-3 focus:outline-hidden focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                >
                  <option value="">Select sale</option>
                  {completedSales.map((sale) => (
                    <option key={sale._id} value={sale._id}>
                      {sale.saleNumber}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                Sale item / batch
                <select
                  value={allocationId}
                  onChange={(event) => setAllocationId(event.target.value)}
                  disabled={!canCreate || !saleId}
                  className="mt-2 w-full rounded-lg border border-gray-300 p-3 focus:outline-hidden focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                >
                  <option value="">Select allocated item</option>
                  {saleAllocations.map((allocation) => (
                    <option key={allocation._id} value={allocation._id}>
                      {allocation.medicineName} · batch {allocation.batchId.slice(-6)}
                      · {allocation.remaining} available
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                Initial disposition
                <select
                  value={customerDisposition}
                  onChange={(event) =>
                    setCustomerDisposition(event.target.value as ReturnDisposition)
                  }
                  disabled={!canCreate}
                  className="mt-2 w-full rounded-lg border border-gray-300 p-3 focus:outline-hidden focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                >
                  <option value="QUARANTINE">Quarantine for inspection</option>
                  <option value="DAMAGED">Record as damaged</option>
                </select>
              </label>
            </>
          ) : (
            <>
              <label className="block text-sm">
                Confirmed GRN
                <select
                  value={grnId}
                  onChange={(event) => {
                    setGrnId(event.target.value);
                    setGrnItemId("");
                  }}
                  disabled={!canCreate}
                  className="mt-2 w-full rounded-lg border border-gray-300 p-3 focus:outline-hidden focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                >
                  <option value="">Select confirmed GRN</option>
                  {grns.map((grn) => (
                    <option key={grn._id} value={grn._id}>
                      {grn.grnNumber}
                      {grn.supplier?.supplierName ? ` · ${grn.supplier.supplierName}` : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                GRN item / batch
                <select
                  value={grnItemId}
                  onChange={(event) => setGrnItemId(event.target.value)}
                  disabled={!canCreate || !grnId}
                  className="mt-2 w-full rounded-lg border border-gray-300 p-3 focus:outline-hidden focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                >
                  <option value="">Select accepted item</option>
                  {eligibleGrnItems.map((item) => (
                    <option key={item._id} value={item._id}>
                      {medicineName(item.medicineId)} · batch {item.batchId?.slice(-6)}
                      · {item.acceptedQuantity -
                        (item.pendingSupplierReturnQuantity ?? 0) -
                        (item.returnedSupplierQuantity ?? 0)} available
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}

          <label className="block text-sm">
            Quantity
            <input
              type="number"
              min="1"
              step="1"
              value={quantity}
              onChange={(event) => setQuantity(Number(event.target.value))}
              disabled={!canCreate}
              className="mt-2 w-full rounded-lg border border-gray-300 p-3 focus:outline-hidden focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
            />
          </label>
          <label className="block text-sm md:col-span-2">
            Return reason
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={500}
              disabled={!canCreate}
              className="mt-2 w-full rounded-lg border border-gray-300 p-3 focus:outline-hidden focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
              rows={3}
            />
          </label>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => void submitReturn()}
            disabled={!canCreate || saving}
            className="rounded-lg bg-emerald-700 px-6 py-3 text-white disabled:opacity-50"
          >
            {saving ? "Submitting..." : "Submit return"}
          </button>
        </div>
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Return Records</h2>
          {canReview && (
            <input
              value={rejectionReason}
              onChange={(event) => setRejectionReason(event.target.value)}
              maxLength={500}
              placeholder="Reason required to reject"
              className="rounded-lg border border-gray-300 p-2 text-sm focus:outline-hidden focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
              aria-label="Rejection reason"
            />
          )}
        </div>
        {loading ? (
          <p className="text-sm text-gray-500">Loading returns...</p>
        ) : returns.length === 0 ? (
          <p className="py-6 text-center text-gray-500">No returns recorded.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-emerald-50 text-emerald-900">
                <tr>
                  <th className="p-3">Return</th>
                  <th className="p-3">Source</th>
                  <th className="p-3">Items</th>
                  <th className="p-3">Reason</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Disposition / Review</th>
                </tr>
              </thead>
              <tbody>
                {returns.map((record) => (
                  <tr key={record._id} className="border-b border-gray-200 align-top">
                    <td className="p-3">{record.returnNumber}</td>
                    <td className="p-3">
                      {record.returnType === "CUSTOMER_RETURN"
                        ? `Sale ${record.saleId?.slice(-6) ?? ""}`
                        : "Distributor"}
                    </td>
                    <td className="p-3">
                      {record.items.map((item) => (
                        <div key={item._id}>
                          {medicineName(item.medicineId)} × {item.quantity}
                        </div>
                      ))}
                    </td>
                    <td className="p-3">{record.reason}</td>
                    <td className="p-3">{record.status}</td>
                    <td className="space-y-2 p-3">
                      {record.status === "PENDING" && canReview ? (
                        <>
                          {record.returnType === "CUSTOMER_RETURN" && (
                            <select
                              value={reviewDispositions[record._id] ?? "QUARANTINE"}
                              onChange={(event) =>
                                setReviewDispositions((previous) => ({
                                  ...previous,
                                  [record._id]: event.target.value as ReturnDisposition
                                }))
                              }
                              className="w-full rounded border border-gray-300 p-2 focus:outline-hidden focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                              aria-label={`Disposition for ${record.returnNumber}`}
                            >
                              <option value="QUARANTINE">Quarantine</option>
                              <option value="DAMAGED">Record as damaged</option>
                              <option value="RESTOCK_APPROVED">
                                Restock (source batch must be quarantined)
                              </option>
                            </select>
                          )}
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => void handleReview(record, "APPROVE")}
                              disabled={Boolean(reviewingId)}
                              className="rounded bg-emerald-700 px-3 py-2 text-white disabled:opacity-50"
                            >
                              {reviewingId === record._id ? "Saving..." : "Approve"}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleReview(record, "REJECT")}
                              disabled={
                                Boolean(reviewingId) ||
                                rejectionReason.trim().length < 3
                              }
                              className="rounded bg-red-600 px-3 py-2 text-white disabled:opacity-50"
                            >
                              Reject
                            </button>
                          </div>
                        </>
                      ) : (
                        record.items.map((item) => (
                          <div key={item._id}>{item.disposition}</div>
                        ))
                      )}
                      {record.rejectionReason && (
                        <p className="text-xs text-red-700">
                          {record.rejectionReason}
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-6">
        <div>
          <h2 className="text-lg font-semibold">Damaged Returns for Disposal</h2>
          <p className="mt-1 text-sm text-gray-600">
            Disposing a customer return records its physical disposal only; it
            does not change the source batch balance because the returned item
            was never restocked.
          </p>
        </div>
        {canReview && (
          <label className="block text-sm">
            Disposal reason
            <input
              value={disposalReason}
              onChange={(event) => setDisposalReason(event.target.value)}
              maxLength={500}
              minLength={3}
              className="mt-2 w-full rounded-lg border border-gray-300 p-3 focus:outline-hidden focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
            />
          </label>
        )}
        {damagedReturns.length === 0 ? (
          <p className="py-4 text-center text-sm text-gray-500">
            No damaged customer returns recorded.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-emerald-50 text-emerald-900">
                <tr>
                  <th className="p-3">Medicine</th>
                  <th className="p-3">Batch</th>
                  <th className="p-3">Quantity</th>
                  <th className="p-3">Recorded</th>
                  <th className="p-3">Disposal status</th>
                  <th className="p-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {damagedReturns.map((record) => (
                  <tr key={record._id} className="border-b border-gray-200">
                    <td className="p-3">{medicineName(record.medicineId)}</td>
                    <td className="p-3">
                      {typeof record.batchId === "string"
                        ? record.batchId.slice(-6)
                        : record.batchId.batchNumber ?? record.batchId._id.slice(-6)}
                    </td>
                    <td className="p-3">{record.quantity}</td>
                    <td className="p-3">
                      {new Date(record.recordedDate).toLocaleDateString()}
                    </td>
                    <td className="p-3">
                      {record.status}
                      {record.disposalDate &&
                        ` · ${new Date(record.disposalDate).toLocaleDateString()}`}
                    </td>
                    <td className="p-3">
                      {record.status === "recorded" && canReview ? (
                        <button
                          type="button"
                          onClick={() => void handleDispose(record)}
                          disabled={
                            Boolean(reviewingId) ||
                            disposalReason.trim().length < 3
                          }
                          className="rounded bg-emerald-700 px-3 py-2 text-white disabled:opacity-50"
                        >
                          {reviewingId === record._id ? "Saving..." : "Mark disposed"}
                        </button>
                      ) : record.disposalReason ? (
                        <span>{record.disposalReason}</span>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
