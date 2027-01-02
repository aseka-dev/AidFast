import React, { useCallback, useEffect, useState } from "react";
import { API_BASE, authenticatedFetch } from "../../shared/api";

import useAuth from "../../shared/context/useAuth";

import {
  completeSale,
  createDraftSale,
  getSaleHistory
} from "../services/salesApi";

import FIFOAllocationPreview from "../components/sales/FIFOAllocationPreview";

import type { DraftSaleItem, SaleRecord } from "../services/salesApi";

type FormItem = DraftSaleItem & {
  id: string;
  medicineName: string;
};

interface MedicineRecord {
  _id: string;
  medicineName: string;
  brandTradeName?: string;
}

const SalesPage: React.FC = () => {
  const { token, currentPharmacy } = useAuth();

  const pharmacyId = currentPharmacy?.pharmacyId;

  const [medicines, setMedicines] = useState<MedicineRecord[]>([]);
  const [medicineId, setMedicineId] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [unitPrice, setUnitPrice] = useState(0);
  const [items, setItems] = useState<FormItem[]>([]);
  const [history, setHistory] = useState<SaleRecord[]>([]);
  const [saving, setSaving] = useState(false);
  const [completingId, setCompletingId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loadingMedicines, setLoadingMedicines] = useState(true);

  const selectedMedicine = medicines.find(
    (medicine) => medicine._id === medicineId,
  );

  const loadHistory = useCallback(async () => {
    if (!pharmacyId || !token) return;

    try {
      const sales = await getSaleHistory(pharmacyId, token);
      setHistory(sales);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load sale history",
      );
    }
  }, [pharmacyId, token]);

  useEffect(() => {
    if (!pharmacyId || !token) return;

    let cancelled = false;
    const controller = new AbortController();

    const fetchMedicines = async () => {
      setLoadingMedicines(true);
      try {
        const root = `${API_BASE}/api/v1/pharmacies/${encodeURIComponent(pharmacyId)}`;
        const response = await authenticatedFetch(
          `${root}/medicines?limit=50`,
          { signal: controller.signal },
          token
        );
        const result = await response.json();
        if (!response.ok) {
          throw new Error(result.message || "Unable to load pharmacy medicines");
        }
        if (!Array.isArray(result.data)) {
          throw new Error("Medicine API returned an unexpected format");
        }

        if (!cancelled) {
          setMedicines(result.data);
        }
      } catch (err) {
        if (!cancelled && !controller.signal.aborted) {
          setError(
            err instanceof Error ? err.message : "Unable to load pharmacy medicines",
          );
        }
      } finally {
        if (!cancelled) setLoadingMedicines(false);
      }
    };

    void fetchMedicines();
    getSaleHistory(pharmacyId, token)
      .then((sales) => {
        if (!cancelled) setHistory(sales);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Unable to load sale history",
          );
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [pharmacyId, token]);

  const addItem = () => {
    setError("");

    if (!selectedMedicine) {
      setError("Please select a medicine");
      return;
    }

    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      setError("Quantity must be a positive whole number");
      return;
    }

    if (
      !Number.isFinite(unitPrice) ||
      unitPrice <= 0 ||
      Math.round(unitPrice * 100) / 100 !== unitPrice
    ) {
      setError("Enter a valid unit price with no more than two decimal places");
      return;
    }

    setItems((previous) => [
      ...previous,
      {
        id: crypto.randomUUID(),
        medicineId: selectedMedicine._id,
        medicineName: selectedMedicine.medicineName,
        quantity,
        unitPrice,
      },
    ]);

    setMedicineId("");
    setQuantity(1);
    setUnitPrice(0);
  };

  const removeItem = (id: string) => {
    setItems((previous) => previous.filter((item) => item.id !== id));
  };

  const total = items.reduce(
    (sum, item) => sum + item.quantity * item.unitPrice,
    0,
  );

  const saveDraft = async () => {
    if (!pharmacyId || !token) {
      setError("Please sign in and select a pharmacy");
      return;
    }

    if (items.length === 0) {
      setError("Add at least one medicine");
      return;
    }

    setSaving(true);
    setError("");
    setMessage("");

    try {
      const sale = await createDraftSale(
        pharmacyId,
        token,
        items.map(({ medicineId, quantity, unitPrice }) => ({
          medicineId,
          quantity,
          unitPrice,
        })),
      );

      setMessage(`Draft ${sale.saleNumber} saved successfully`);
      setItems([]);
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save draft");
    } finally {
      setSaving(false);
    }
  };

  const finishSale = async (saleId: string) => {
    if (!pharmacyId || !token) {
      setError("Please sign in and select a pharmacy");
      return;
    }
    if (!window.confirm("Complete this sale and deduct stock using FIFO?")) {
      return;
    }

    setCompletingId(saleId);
    setError("");
    setMessage("");
    try {
      const sale = await completeSale(pharmacyId, token, saleId);
      setMessage(`Sale ${sale.saleNumber} completed and stock was posted`);
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to complete sale");
    } finally {
      setCompletingId("");
    }
  };

  const amount = (value: SaleRecord["totalAmount"]): string => {
    const number =
      typeof value === "string" ? Number(value) : Number(value.$numberDecimal);

    return number.toFixed(2);
  };

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-emerald-900">
          Sales / Stock Issues
        </h1>
        <p className="text-gray-500">
          Create draft sales and view transaction history
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-lg bg-red-50 p-4 text-red-700">
          {error}
        </div>
      )}

      {message && (
        <div
          role="status"
          className="rounded-lg bg-green-50 p-4 text-green-700"
        >
          {message}
        </div>
      )}

      <div className="rounded-xl border border-gray-200 bg-white p-6 space-y-5">
        <h2 className="text-lg font-semibold">New Sale Draft</h2>

        <div className="grid gap-4 md:grid-cols-3">
          <div>
            <label className="block mb-2 text-sm">Medicine</label>
            <select
              value={medicineId}
              onChange={(e) => setMedicineId(e.target.value)}
              className="w-full rounded-lg border border-gray-300 p-3 focus:outline-hidden focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
            >
              <option value="">Select medicine</option>
              {medicines.map((medicine) => (
                <option key={medicine._id} value={medicine._id}>
                  {medicine.medicineName}
                  {medicine.brandTradeName ? ` - ${medicine.brandTradeName}` : ""}
                </option>
              ))}
            </select>
            {loadingMedicines && (
              <p className="mt-1 text-xs text-gray-500">Loading medicines...</p>
            )}
          </div>

          <div>
            <label className="block mb-2 text-sm">Quantity</label>
            <input
              type="number"
              min="1"
              step="1"
              value={quantity}
              onChange={(e) => setQuantity(Number(e.target.value))}
              className="w-full rounded-lg border border-gray-300 p-3 focus:outline-hidden focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
            />
          </div>

          <div>
            <label className="block mb-2 text-sm">Unit Price (LKR)</label>
            <input
              type="number"
              min="0.01"
              step="0.01"
              value={unitPrice || ""}
              onChange={(e) => setUnitPrice(Number(e.target.value))}
              className="w-full rounded-lg border border-gray-300 p-3 focus:outline-hidden focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
            />
          </div>
        </div>

        {selectedMedicine && quantity > 0 && pharmacyId && token && (
          <FIFOAllocationPreview
            pharmacyId={pharmacyId}
            token={token}
            medicineId={selectedMedicine._id}
            quantity={quantity}
          />
        )}

        <button
          type="button"
          onClick={addItem}
          className="rounded-lg bg-emerald-700 px-5 py-3 text-white"
        >
          + Add Item
        </button>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-6">
        <h2 className="text-lg font-semibold mb-4">Sale Items</h2>

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-green-50 text-emerald-900">
              <tr>
                <th className="p-3">Medicine</th>
                <th className="p-3">Quantity</th>
                <th className="p-3">Unit Price</th>
                <th className="p-3">Subtotal</th>
                <th className="p-3">Action</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-b border-gray-200">
                  <td className="p-3">{item.medicineName}</td>
                  <td className="p-3">{item.quantity}</td>
                  <td className="p-3">{item.unitPrice.toFixed(2)}</td>
                  <td className="p-3">
                    {(item.quantity * item.unitPrice).toFixed(2)}
                  </td>
                  <td className="p-3">
                    <button
                      onClick={() => removeItem(item.id)}
                      className="text-red-600"
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}

              {items.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-gray-400">
                    No items added
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-6 text-right">
          <p className="text-gray-500">Total Amount</p>
          <h2 className="text-2xl font-bold text-emerald-800">
            LKR {total.toFixed(2)}
          </h2>

          <button
            onClick={saveDraft}
            disabled={saving || items.length === 0}
            className="mt-4 rounded-lg bg-emerald-700 px-6 py-3 text-white disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save as Draft"}
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-6">
        <h2 className="text-lg font-semibold mb-4">Sale History</h2>

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-green-50 text-emerald-900">
              <tr>
                <th className="p-3">Sale Number</th>
                <th className="p-3">Date</th>
                <th className="p-3">Total (LKR)</th>
                <th className="p-3">Status</th>
                <th className="p-3">Items / Action</th>
              </tr>
            </thead>
            <tbody>
              {history.map((sale) => (
                <tr key={sale._id} className="border-b border-gray-200">
                  <td className="p-3">{sale.saleNumber}</td>
                  <td className="p-3">{new Date(sale.saleDate || sale.createdAt).toLocaleDateString()}</td>
                  <td className="p-3">{amount(sale.totalAmount)}</td>
                  <td className="p-3">{sale.status}</td>
                  <td className="p-3">
                    {sale.items?.map((item) => {
                      const medicine = typeof item.medicineId === "string"
                        ? medicines.find((record) => record._id === item.medicineId)
                        : item.medicineId;
                      return (
                        <div key={item._id} className="mb-1">
                          {medicine?.medicineName ?? "Medicine"} × {item.quantity}
                          {item.allocations?.map((allocation) => (
                            <span key={allocation._id} className="ml-2 text-xs text-gray-500">
                              Batch {allocation.batchId.slice(-6)}: {allocation.quantity}
                            </span>
                          ))}
                        </div>
                      );
                    })}
                    {sale.status === "DRAFT" && (
                      <button
                        type="button"
                        onClick={() => void finishSale(sale._id)}
                        disabled={Boolean(completingId)}
                        className="mt-2 rounded bg-emerald-700 px-3 py-2 text-white disabled:opacity-50"
                      >
                        {completingId === sale._id ? "Completing..." : "Complete sale"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}

              {history.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-gray-400">
                    No saved sales found
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default SalesPage;
