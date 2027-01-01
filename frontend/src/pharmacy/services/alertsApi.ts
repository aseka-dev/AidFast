import { apiUrl, authenticatedFetch } from '../../shared/api';

export interface AlertRecord {
  _id: string;
  medicineId: string;
  batchId?: string;
  alertType: 'LOW_STOCK' | 'OUT_OF_STOCK' | 'EXPIRY' | 'RECALL_MATCH';
  alertLevel: 'INFO' | 'ALERT' | 'WARNING' | 'CRITICAL';
  expiryCategory?: 'ALERT' | 'WARNING' | 'CRITICAL' | 'EXPIRED';
  message: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  createdAt: string;
}

export interface AlertSummary {
  total: number;
  open: number;
  acknowledged: number;
  resolved: number;
  byType: Record<string, number>;
  byLevel: Record<string, number>;
}

async function alertRequest<T>(
  pharmacyId: string,
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const response = await authenticatedFetch(
    apiUrl(`/api/v1/pharmacies/${encodeURIComponent(pharmacyId)}${path}`),
    {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...options.headers
      }
    }
  );

  const result = await response.json();

  if (!response.ok) {
    throw new Error(result.message || 'Alert request failed');
  }

  return result.data as T;
}

export const getAlerts = (pharmacyId: string) =>
  alertRequest<AlertRecord[]>(pharmacyId, '/alerts?limit=100');

export const getAlertSummary = (pharmacyId: string) =>
  alertRequest<AlertSummary>(pharmacyId, '/alerts/summary');

export const recomputeAlerts = (pharmacyId: string) =>
  alertRequest<unknown>(pharmacyId, '/alerts/recompute', {
    method: 'POST'
  });

export const acknowledgeAlert = (pharmacyId: string, alertId: string) =>
  alertRequest<unknown>(
    pharmacyId,
    `/alerts/${encodeURIComponent(alertId)}/acknowledge`,
    { method: 'PATCH' }
  );

export const resolveAlert = (pharmacyId: string, alertId: string) =>
  alertRequest<unknown>(
    pharmacyId,
    `/alerts/${encodeURIComponent(alertId)}/resolve`,
    { method: 'PATCH' }
  );
