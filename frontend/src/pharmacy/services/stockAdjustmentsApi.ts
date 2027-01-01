import { useInventoryApi, type Batch } from '../pages/medicines/inventoryApi';
import { API_BASE, authenticatedFetch } from '../../shared/api';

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
  adjustmentType: 'STOCK_COUNT' | 'DATA_CORRECTION';
  quantityDelta: number;
  reason: string;
  approvalStatus: 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED';
  batchId: string | BatchSummary | null;
  createdBy: string | { _id: string } | null;
  approvedBy?: string | { _id: string } | null;
  rejectionReason?: string;
  reviewComment?: string;
  postedMovementId?: string;
  createdAt: string;
}

async function legacyRequest<T>(
  pharmacyId: string, token: string, resource: 'batches' | 'stock-adjustments',
  path = '', init: RequestInit = {}
): Promise<T> {
  const response = await authenticatedFetch(
    `${API_BASE}/api/v1/pharmacies/${encodeURIComponent(pharmacyId)}/${resource}${path}`,
    { ...init, headers: { 'Content-Type': 'application/json', ...init.headers } },
    token
  );
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || 'Inventory request failed');
  return result.data as T;
}

export const getBatches = (pharmacyId: string, token: string) =>
  legacyRequest<BatchSummary[]>(pharmacyId, token, 'batches', '?limit=50');
export const getStockAdjustments = (pharmacyId: string, token: string) =>
  legacyRequest<StockAdjustmentRecord[]>(pharmacyId, token, 'stock-adjustments');
export const createStockAdjustment = (
  pharmacyId: string, token: string,
  data: { batchId: string; adjustmentType: StockAdjustmentRecord['adjustmentType']; quantityDelta: number; reason: string }
) => legacyRequest<StockAdjustmentRecord>(pharmacyId, token, 'stock-adjustments', '', {
  method: 'POST', body: JSON.stringify(data)
});
export const reviewStockAdjustment = (
  pharmacyId: string, token: string, adjustmentId: string,
  decision: 'approve' | 'reject', rejectionReason?: string
) => legacyRequest<StockAdjustmentRecord>(
  pharmacyId, token, 'stock-adjustments',
  `/${encodeURIComponent(adjustmentId)}/${decision}`,
  { method: 'POST', ...(decision === 'reject' ? { body: JSON.stringify({ rejectionReason }) } : {}) }
);

export type Decision = 'submit' | 'approve' | 'reject' | 'post';
export type Draft = {
  batchId: string;
  adjustmentType: 'STOCK_COUNT' | 'DATA_CORRECTION' | 'OTHER';
  quantityDelta: number;
  reason: string;
};
export type Adjustment = Draft & {
  _id: string;
  adjustmentNumber: string;
  status: 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'POSTED';
  createdBy: string;
  createdAt: string;
  submittedAt?: string;
  approvedAt?: string;
  rejectedAt?: string;
  rejectionReason?: string;
  postedAt?: string;
  batch: (Pick<Batch, 'batchNumber' | 'currentQuantity' | 'unitOfMeasure' | 'batchStatus' | 'safetyStatus'> & {
    medicineId: { medicineName: string } | null; receiptReversedAt?: string;
  }) | null;
  posting: { _id: string; quantityBefore: number; quantityAfter: number; occurredAt: string } | null;
};
export type Receipt = { movementId: string; applied: boolean; quantityBefore: number; quantityAfter: number };
const root = 'stock-adjustments';
export const adjustmentPath = (id: string) => root + '/' + encodeURIComponent(id);
export function historyPath(page: number, status: string, batchId: string) {
  const query = new URLSearchParams({ page: String(page), limit: '10' });
  if (status) query.set('status', status);
  if (batchId) query.set('batchId', batchId);
  return root + '?' + query;
}

// The inventory client supplies the active pharmacy, authorization header and API base.
export function useAdjustmentActions() {
  const api = useInventoryApi();
  const send = async <T>(path: string, payload: object) =>
    (await api<{ data: T }>(path, { method: 'POST', body: JSON.stringify(payload) })).data;

  return {
    create: (draft: Draft) => send<{ adjustmentNumber: string }>(root, draft),
    review: (id: string, action: Exclude<Decision, 'post'>, comment?: string) =>
      send(transitionPath(id, action), action === 'reject' ? { comment } : {}),
    post: (id: string, expectedQuantity: number) => send<Receipt>(transitionPath(id, 'post'), { expectedQuantity })
  };
}

function transitionPath(id: string, action: Decision) {
  return adjustmentPath(id) + '/' + action;
}
