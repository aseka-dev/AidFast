import { API_BASE, authenticatedFetch } from "../../shared/api";

export interface BatchSummary {
  _id: string;
  batchNumber: string;
  currentQuantity: number;
  batchStatus: string;
  medicineId: string | { _id: string; medicineName?: string };
}

export interface StockAdjustmentRecord {
  _id: string;
  adjustmentNumber: string;
  adjustmentType: "STOCK_COUNT" | "DATA_CORRECTION";
  quantityDelta: number;
  reason: string;
  approvalStatus: "DRAFT" | "PENDING" | "APPROVED" | "REJECTED";
  batchId: string | BatchSummary | null;
  createdBy: string | { _id: string } | null;
  approvedBy?: string | { _id: string };
  rejectionReason?: string;
  reviewComment?: string;
  postedMovementId?: string;
  createdAt: string;
}

async function request<T>(
  pharmacyId: string,
  token: string,
  resource: "batches" | "stock-adjustments",
  path = "",
  init: RequestInit = {}
): Promise<T> {
  const response = await authenticatedFetch(
    `${API_BASE}/api/v1/pharmacies/${encodeURIComponent(pharmacyId)}/${resource}${path}`,
    {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...init.headers
      }
    },
    token
  );
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.message || "Inventory request failed");
  }
  return result.data as T;
}

export const getBatches = (pharmacyId: string, token: string) =>
  request<BatchSummary[]>(pharmacyId, token, "batches", "?limit=50");

export const getStockAdjustments = (pharmacyId: string, token: string) =>
  request<StockAdjustmentRecord[]>(pharmacyId, token, "stock-adjustments");

export const createStockAdjustment = (
  pharmacyId: string,
  token: string,
  data: {
    batchId: string;
    adjustmentType: StockAdjustmentRecord["adjustmentType"];
    quantityDelta: number;
    reason: string;
  }
) =>
  request<StockAdjustmentRecord>(
    pharmacyId,
    token,
    "stock-adjustments",
    "",
    { method: "POST", body: JSON.stringify(data) }
  );

export const reviewStockAdjustment = (
  pharmacyId: string,
  token: string,
  adjustmentId: string,
  decision: "submit" | "approve" | "reject" | "post",
  rejectionReason?: string
) =>
  request<StockAdjustmentRecord | { movementId: string; applied: boolean }>(
    pharmacyId,
    token,
    "stock-adjustments",
    `/${encodeURIComponent(adjustmentId)}/${decision}`,
    {
      method: "POST",
      ...(decision === "reject"
        ? { body: JSON.stringify({ comment: rejectionReason }) }
        : {})
    }
  );
