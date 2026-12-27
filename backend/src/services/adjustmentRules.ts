export type AdjustmentStatus = 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED';

export class InventoryWorkflowError extends Error {
  constructor(message: string, public readonly httpStatus: number = 400) {
    super(message);
    this.name = 'InventoryWorkflowError';
  }
}

export function validateAdjustmentQuantity(delta: number): void {
  if (!Number.isSafeInteger(delta) || delta === 0) {
    throw new InventoryWorkflowError('Adjustment quantity must be a non-zero whole number');
  }
}

export function checkAdjustmentTransition(
  current: AdjustmentStatus,
  next: AdjustmentStatus,
  creatorId: string,
  actorId: string
): void {
  if (!creatorId || !actorId) throw new InventoryWorkflowError('User identity required', 403);
  if (current === 'DRAFT' && next === 'PENDING') {
    if (creatorId !== actorId) throw new InventoryWorkflowError('Only the creator can submit a draft', 403);
    return;
  }
  if (current === 'PENDING' && (next === 'APPROVED' || next === 'REJECTED')) {
    if (creatorId === actorId) throw new InventoryWorkflowError('A different authorized user must review the adjustment', 403);
    return;
  }
  throw new InventoryWorkflowError(`Invalid adjustment transition ${current} to ${next}`, 409);
}

export function assertManualBatchTransition(
  previous: string,
  next: 'ACTIVE' | 'BLOCKED' | 'QUARANTINED',
  safetyStatus: string,
  quantity: number,
  expiryDate: Date,
  todayInColombo: string
): void {
  if (!['ACTIVE', 'BLOCKED', 'QUARANTINED'].includes(previous)) {
    throw new InventoryWorkflowError('Expired and depleted batches cannot be manually reactivated', 409);
  }
  if (next === 'ACTIVE') {
    if (!['CLEAR', 'RESOLVED'].includes(safetyStatus)) {
      throw new InventoryWorkflowError('Safety restrictions must be resolved before release', 409);
    }
    if (quantity === 0 || expiryDate.toISOString().slice(0, 10) < todayInColombo) {
      throw new InventoryWorkflowError('Cannot activate a depleted or expired batch', 409);
    }
  }
}
