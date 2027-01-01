import { useCallback, useEffect, useState } from "react";
import useAuth from "../../shared/context/useAuth";
import {
  createStockAdjustment,
  getBatches,
  getStockAdjustments,
  reviewStockAdjustment,
  type BatchSummary,
  type StockAdjustmentRecord
} from "../services/stockAdjustmentsApi";

const medicineName = (batch: BatchSummary) =>
  typeof batch.medicineId === "string"
    ? "Medicine"
    : batch.medicineId.medicineName ?? "Medicine";

const batchRecord = (
  value: string | BatchSummary | null
): BatchSummary | undefined =>
  typeof value === "string" ? undefined : value ?? undefined;

const userId = (value: StockAdjustmentRecord["createdBy"]) =>
  typeof value === "string" ? value : value?._id;

export default function InventoryPage() {
  const { currentPharmacy, token } = useAuth();
  if (!currentPharmacy || !token) return <p className="p-6">Select a pharmacy to view inventory.</p>;
  return <Adjustments key={currentPharmacy.pharmacyId} />;
}

function Adjustments() {
  const auth = useAuth();
  const pharmacyId = auth.currentPharmacy?.pharmacyId;
  const [batches, setBatches] = useState<BatchSummary[]>([]);
  const [adjustments, setAdjustments] = useState<StockAdjustmentRecord[]>([]);
  const [batchId, setBatchId] = useState("");
  const [adjustmentType, setAdjustmentType] =
    useState<StockAdjustmentRecord["adjustmentType"]>("STOCK_COUNT");
  const [quantityDelta, setQuantityDelta] = useState("");
  const [reason, setReason] = useState("");
  const [rejectionReason, setRejectionReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reviewingId, setReviewingId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const fetchData = useCallback(async () => {
    if (!pharmacyId || !auth.token) {
      throw new Error("Please sign in and select a pharmacy");
    }
    const [batchRecords, adjustmentRecords] = await Promise.all([
      getBatches(pharmacyId, auth.token),
      getStockAdjustments(pharmacyId, auth.token)
    ]);
    return { batchRecords, adjustmentRecords };
  }, [auth.token, pharmacyId]);

  const reloadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await fetchData();
      setBatches(data.batchRecords);
      setAdjustments(data.adjustmentRecords);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load inventory");
    } finally {
      setLoading(false);
    }
  }, [fetchData]);

  useEffect(() => {
    let active = true;
    void fetchData()
      .then((data) => {
        if (!active) return;
        setBatches(data.batchRecords);
        setAdjustments(data.adjustmentRecords);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Unable to load inventory");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchData]);

  const canAdjust = auth.hasPermission("inventory:adjust");
  const selectedBatch = batches.find((batch) => batch._id === batchId);

  const saveDraft = async () => {
    if (!pharmacyId || !auth.token) {
      setError("Please sign in and select a pharmacy");
      return;
    }
    const delta = Number(quantityDelta);
    if (!batchId || !Number.isSafeInteger(delta) || delta === 0) {
      setError("Select a batch and enter a non-zero whole-number adjustment");
      return;
    }
    if (reason.trim().length < 3 || reason.trim().length > 500) {
      setError("Enter a reason between 3 and 500 characters");
      return;
    }
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const adjustment = await createStockAdjustment(pharmacyId, auth.token, {
        batchId,
        adjustmentType,
        quantityDelta: delta,
        reason: reason.trim()
      });
      setMessage(`${adjustment.adjustmentNumber} saved as a draft. Submit it in the review table below.`);
      setBatchId("");
      setQuantityDelta("");
      setReason("");
      await reloadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save adjustment");
    } finally {
      setSaving(false);
    }
  };

  const review = async (
    record: StockAdjustmentRecord,
    decision: "submit" | "approve" | "reject" | "post"
  ) => {
    if (!pharmacyId || !auth.token) return;
    if (
      decision === "reject" &&
      (rejectionReason.trim().length < 3 || rejectionReason.trim().length > 500)
    ) {
      setError("Enter a rejection reason between 3 and 500 characters");
      return;
    }
    const batch = batchRecord(record.batchId);
    const resultingQuantity = batch
      ? batch.currentQuantity + record.quantityDelta
      : undefined;
    if (
      (decision === "approve" || decision === "post") &&
      resultingQuantity !== undefined &&
      resultingQuantity < 0
    ) {
      setError("This adjustment would make the batch quantity negative");
      return;
    }
    if (
      decision === "post" &&
      !window.confirm(
        `Post ${record.quantityDelta > 0 ? "+" : ""}${record.quantityDelta} units for ${record.adjustmentNumber} to the stock ledger?`
      )
    ) {
      return;
    }
    setReviewingId(record._id);
    setError("");
    setMessage("");
    try {
      await reviewStockAdjustment(
        pharmacyId,
        auth.token,
        record._id,
        decision,
        rejectionReason.trim()
      );
      const messages = {
        submit: "submitted for independent review.",
        approve: "approved. Use Post to stock to change the batch balance.",
        reject: "rejected. Stock is unchanged.",
        post: "posted to the stock ledger."
      };
      setMessage(`${record.adjustmentNumber} ${messages[decision]}`);
      setRejectionReason("");
      await reloadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to review adjustment");
    } finally {
      setReviewingId("");
    }
  };

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-bold text-emerald-900">Stock Adjustments</h1>
        <p className="mt-1 text-sm text-gray-500">
          Request a batch quantity correction and have a different authorized
          user review it. Stock changes only after an approved adjustment is posted.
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

      <section className="space-y-5 rounded-xl border bg-white p-6">
        <h2 className="text-lg font-semibold">Request Adjustment</h2>
        {!canAdjust && (
          <p className="text-sm text-gray-600">
            You can view stock adjustments but do not have permission to request
            or review them.
          </p>
        )}
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-sm">
            Batch
            <select
              value={batchId}
              onChange={(event) => setBatchId(event.target.value)}
              disabled={!canAdjust}
              className="mt-2 w-full rounded-lg border p-3"
            >
              <option value="">Select batch</option>
              {batches.map((batch) => (
                <option key={batch._id} value={batch._id}>
                  {medicineName(batch)} · {batch.batchNumber} · on hand {batch.currentQuantity}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            Adjustment type
            <select
              value={adjustmentType}
              onChange={(event) =>
                setAdjustmentType(
                  event.target.value as StockAdjustmentRecord["adjustmentType"]
                )
              }
              disabled={!canAdjust}
              className="mt-2 w-full rounded-lg border p-3"
            >
              <option value="STOCK_COUNT">Physical stock count</option>
              <option value="DATA_CORRECTION">Data correction</option>
            </select>
          </label>
          <label className="block text-sm">
            Quantity change
            <input
              type="number"
              step="1"
              value={quantityDelta}
              onChange={(event) => setQuantityDelta(event.target.value)}
              placeholder="Use a negative number to remove stock"
              disabled={!canAdjust}
              className="mt-2 w-full rounded-lg border p-3"
            />
          </label>
          <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
            Current stock: {selectedBatch?.currentQuantity ?? "—"}
            {selectedBatch && quantityDelta &&
              Number.isSafeInteger(Number(quantityDelta)) &&
              Number(quantityDelta) !== 0 && (
                <span>
                  {" · "}After posting:{" "}
                  {selectedBatch.currentQuantity + Number(quantityDelta)}
                </span>
              )}
          </div>
          <label className="block text-sm md:col-span-2">
            Reason
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={500}
              disabled={!canAdjust}
              rows={3}
              className="mt-2 w-full rounded-lg border p-3"
            />
          </label>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => void saveDraft()}
            disabled={!canAdjust || saving}
            className="rounded-lg bg-emerald-700 px-6 py-3 text-white disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save draft"}
          </button>
        </div>
      </section>

      <section className="rounded-xl border bg-white p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Adjustment History & Review</h2>
          <button type="button" onClick={() => void reloadData()} disabled={loading || Boolean(reviewingId)}
            className="rounded border px-3 py-2 text-sm text-emerald-800">Refresh adjustments</button>
          {canAdjust && (
            <input
              value={rejectionReason}
              onChange={(event) => setRejectionReason(event.target.value)}
              maxLength={500}
              placeholder="Reason required to reject"
              aria-label="Rejection reason"
              className="rounded-lg border p-2 text-sm"
            />
          )}
        </div>
        {loading ? (
          <p className="text-sm text-gray-500">Loading adjustments...</p>
        ) : adjustments.length === 0 ? (
          <p className="py-6 text-center text-gray-500">No stock adjustments found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-emerald-50 text-emerald-900">
                <tr>
                  <th className="p-3">Adjustment</th>
                  <th className="p-3">Batch</th>
                  <th className="p-3">Change</th>
                  <th className="p-3">Reason</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Review</th>
                </tr>
              </thead>
              <tbody>
                {adjustments.map((record) => {
                  const batch = batchRecord(record.batchId);
                  const isCreator =
                    auth.user?.id === userId(record.createdBy);
                  return (
                    <tr key={record._id} className="border-b align-top">
                      <td className="p-3">{record.adjustmentNumber}</td>
                      <td className="p-3">
                        {batch
                          ? `${medicineName(batch)} · ${batch.batchNumber}`
                          : "Batch"}
                      </td>
                      <td className="p-3">
                        {record.quantityDelta > 0 ? "+" : ""}
                        {record.quantityDelta}
                      </td>
                      <td className="p-3">{record.reason}</td>
                      <td className="p-3">{record.approvalStatus}</td>
                      <td className="space-y-2 p-3">
                        {record.approvalStatus === "DRAFT" && isCreator && canAdjust ? (
                          <button type="button" disabled={Boolean(reviewingId)}
                            className="rounded bg-emerald-700 px-3 py-2 text-white disabled:opacity-50"
                            onClick={() => void review(record, "submit")}>Submit for review</button>
                        ) : record.approvalStatus === "PENDING" && canAdjust ? (
                          isCreator ? (
                            <span className="text-gray-500">
                              Awaiting a different reviewer
                            </span>
                          ) : (
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => void review(record, "approve")}
                                disabled={Boolean(reviewingId)}
                                className="rounded bg-emerald-700 px-3 py-2 text-white disabled:opacity-50"
                              >
                                {reviewingId === record._id ? "Saving..." : "Approve"}
                              </button>
                              <button
                                type="button"
                                onClick={() => void review(record, "reject")}
                                disabled={
                                  Boolean(reviewingId) ||
                                  rejectionReason.trim().length < 3
                                }
                                className="rounded bg-red-600 px-3 py-2 text-white disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </div>
                          )
                        ) : record.approvalStatus === "REJECTED" ? (
                          <span className="text-red-700">{record.reviewComment ?? record.rejectionReason}</span>
                        ) : record.postedMovementId ? (
                          "Posted to stock ledger"
                        ) : record.approvalStatus === "APPROVED" && canAdjust ? (
                          <button type="button" disabled={Boolean(reviewingId)}
                            className="rounded bg-emerald-700 px-3 py-2 text-white disabled:opacity-50"
                            onClick={() => void review(record, "post")}>Post to stock</button>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
