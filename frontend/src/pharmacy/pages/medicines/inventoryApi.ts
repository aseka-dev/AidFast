import { useEffect, useMemo, useState } from 'react';
import { authenticatedFetch, apiUrl } from '../../../shared/api';
import { useAuth } from '../../../shared/context/useAuth';
import type { ProductCategory } from './catalogLogic';

export interface Medicine {
  _id: string;
  medicineName: string;
  medicineCode: string;
  genericName?: string;
  brandTradeName?: string;
  strength?: string;
  dosageForm?: string;
  manufacturer: string;
  packSize: string;
  category: ProductCategory;
  pharmacySettings: { minimumStockLevel: number; isPubliclyVisible: boolean };
}
type Money = { $numberDecimal: string } | string | number | null;
export interface Batch {
  _id: string;
  pharmacyId: string;
  batchNumber: string;
  medicineId: Omit<Medicine, 'pharmacySettings'> | null;
  supplierId: { supplierName: string } | null;
  grnItemId: { acceptedQuantity: number; grnId: string };
  sourceGrnNumber: string;
  batchStatus: string;
  safetyStatus: string;
  initialQuantity: number;
  currentQuantity: number;
  availableQuantity: number;
  minimumStockLevel: number;
  stockStatus: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';
  expiryStatus: 'EXPIRED' | 'CRITICAL' | 'WARNING' | 'ALERT' | 'LATER';
  expiryDate: string;
  receivedDate: string;
  purchaseDate?: string;
  unitOfMeasure: string;
  wholesalePrice?: Money;
  retailPrice?: Money;
}
export interface BatchDetail extends Batch {
  movements: Array<{ _id: string; movementType: string; occurredAt: string;
    quantityBefore: number; quantityDelta: number; quantityAfter: number }>;
}
export interface Pagination { page: number; limit: number; total: number }
export interface Page<T> { data: T[]; pagination: Pagination }
export type Filters = Record<string, string>;
export function listPath(resource: 'medicines' | 'batches', filters: Filters, page: number, limit = 9) {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  for (const [key, value] of Object.entries(filters)) {
    if (value.trim()) params.set(key, value.trim());
  }
  return resource + '?' + params.toString();
}

export class ApiError extends Error {
  medicineId?: string;
}

export function errorMessage(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError)
    ? error.message : 'Unable to reach AidFast. Check the backend connection and try again.';
}

function client(pharmacyId: string | undefined, token: string | null) {
  return async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
    if (!pharmacyId || !token) throw new Error('Sign in and select a pharmacy first.');
    const url = apiUrl('/api/v1/pharmacies/' + encodeURIComponent(pharmacyId) + '/' + path);
    const response = await authenticatedFetch(url, {
      ...options, cache: 'no-store',
      headers: options.body ? { 'Content-Type': 'application/json' } : {}
    }, token);
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.success !== true) {
      const message = result?.message || (result?.errors && 'Check the product fields and try again.') ||
        'Unexpected API response. Check VITE_API_URL and the backend routes.';
      const error = new ApiError(response.status === 401 ? 'Your session has expired. Sign in again.' : message);
      if (response.status === 409 && typeof result?.medicineId === 'string') error.medicineId = result.medicineId;
      throw error;
    }
    if (path.startsWith('batches') && !options.method) {
      const rows: Batch[] = Array.isArray(result.data) ? result.data : [result.data];
      if (rows.some(row => !row || row.pharmacyId !== pharmacyId ||
        !Number.isSafeInteger(row.availableQuantity) || !row.grnItemId || !row.stockStatus)) {
        throw new Error('Unexpected inventory data. Check the selected pharmacy and restart the Day 9 backend.');
      }
    }
    return result as T;
  };
}

export function useInventoryApi() {
  const { currentPharmacy, token } = useAuth();
  const id = currentPharmacy?.pharmacyId;
  return useMemo(() => client(id, token), [id, token]);
}

// Bind the displayed result to the exact query, session and refresh request.
// A slow response from a previous page or pharmacy cannot replace a newer one.
export function useLive<T>(path: string, delay = 0, refreshVersion = 0) {
  const api = useInventoryApi();
  const [revision, setRevision] = useState(0);
  const query = useMemo(() => ({ api, path, revision, refreshVersion }), [api, path, revision, refreshVersion]);
  const [result, setResult] = useState<{ query: typeof query; value?: T; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const value = await query.api<T>(query.path, { signal: controller.signal });
        if (!controller.signal.aborted) setResult({ query, value });
      } catch (err) {
        if (!controller.signal.aborted) setResult({ query, error: errorMessage(err) });
      }
    }, delay);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, delay]);
  const current = result?.query === query ? result : undefined;
  return { ...current, loading: !current, refresh: () => setRevision(n => n + 1) };
}
