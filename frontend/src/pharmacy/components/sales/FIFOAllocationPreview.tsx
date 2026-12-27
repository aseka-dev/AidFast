
import { useEffect, useState } from "react";

interface Allocation {
  batchId: string;
  quantity: number;
  unitPrice: number;
}

interface Preview {
  allocations: Allocation[];
  requestedQuantity: number;
  previewOnly: boolean;
}

interface Props {
  pharmacyId: string;
  token: string;
  medicineId: string;
  quantity: number;
}

const API_BASE = (
  import.meta.env.VITE_API_URL || ""
).replace(/\/$/, "");

export default function FIFOAllocationPreview({
  pharmacyId,
  token,
  medicineId,
  quantity
}: Props) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (
      !pharmacyId ||
      !token ||
      !medicineId ||
      !Number.isSafeInteger(quantity) ||
      quantity <= 0
    ) return;

    const controller = new AbortController();

    const fetchPreview = async () => {
      try {
        const params = new URLSearchParams({
          medicineId,
          quantity: String(quantity)
        });

        const response = await fetch(
          `${API_BASE}/api/v1/pharmacies/${pharmacyId}/sales/preview?${params}`,
          {
            headers: {
              Authorization: `Bearer ${token}`
            },
            signal: controller.signal
          }
        );

        const result = await response.json();

        if (!response.ok) {
          throw new Error(result.message || "Preview failed");
        }

        if (!controller.signal.aborted) {
          setPreview(result.data);
          setError("");
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setPreview(null);
          setError(
            err instanceof Error ? err.message : "Preview failed"
          );
        }
      }
    };

    void fetchPreview();

    return () => controller.abort();
  }, [pharmacyId, token, medicineId, quantity]);

  // Do not display stale allocation data when inputs change.
  if (!medicineId || quantity <= 0 || !pharmacyId || !token) {
    return null;
  }

  return (
    <div className="mt-5 rounded-xl border bg-emerald-50 p-4">
      <h3 className="font-semibold text-emerald-900">
        FIFO Batch Allocation Preview
      </h3>

      <p className="mt-1 text-sm text-gray-600">
        Preview only — no stock deducted or reserved.
      </p>

      {error && (
        <p className="mt-3 text-sm text-red-600">{error}</p>
      )}

      {preview && !error && (
        <table className="mt-4 w-full text-left text-sm">
          <thead>
            <tr>
              <th className="p-2">Batch ID</th>
              <th className="p-2">Allocated Qty</th>
              <th className="p-2">Retail Price</th>
            </tr>
          </thead>
          <tbody>
            {preview.allocations.map(item => (
              <tr key={item.batchId} className="border-t">
                <td className="p-2">{item.batchId}</td>
                <td className="p-2">{item.quantity}</td>
                <td className="p-2">
                  LKR {item.unitPrice.toFixed(2)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
