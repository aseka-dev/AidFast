import { useInventoryApi, type Batch } from '../pages/medicines/inventoryApi';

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

export function useAdjustmentActions() {
  const api = useInventoryApi();
  const send = async <T>(path: string, payload: object) =>
    (await api<{ data: T }>(path, { method: 'POST', body: JSON.stringify(payload) })).data;

  return {
    create: (draft: Draft) => send<{ adjustmentNumber: string }>(root, draft),
    review: (id: string, action: Exclude<Decision, 'post'>, comment?: string) =>
      send(adjustmentPath(id) + '/' + action, action === 'reject' ? { comment } : {}),
    post: (id: string, expectedQuantity: number) =>
      send<Receipt>(adjustmentPath(id) + '/post', { expectedQuantity })
  };
}
