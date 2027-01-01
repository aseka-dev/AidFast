import { API_BASE, authenticatedFetch } from "../../shared/api";

export type ReturnType = "CUSTOMER_RETURN" | "DISTRIBUTOR_RETURN";
export type ReturnDisposition =
  | "QUARANTINE"
  | "DAMAGED"
  | "RETURN_TO_SUPPLIER"
  | "RESTOCK_APPROVED";
export type ReturnStatus =
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "COMPLETED";

export interface ReturnItemRecord {
  _id: string;
  medicineId: string | { _id: string; medicineName?: string };
  batchId: string;
  saleItemAllocationId?: string;
  grnItemId?: string;
  quantity: number;
  disposition: ReturnDisposition;
  reason?: string;
}

export interface ReturnRecord {
  _id: string;
  returnNumber: string;
  returnType: ReturnType;
  saleId?: string;
  reason: string;
  status: ReturnStatus;
  rejectionReason?: string;
  createdAt: string;
  items: ReturnItemRecord[];
}

export interface DamagedReturnRecord {
  _id: string;
  medicineId: string | { _id: string; medicineName?: string };
  batchId: string | { _id: string; batchNumber?: string };
  quantity: number;
  reason: string;
  description?: string;
  status: "recorded" | "disposed";
  recordedDate: string;
  disposalDate?: string;
  disposalReason?: string;
}

export interface ConfirmedGrn {
  _id: string;
  grnNumber: string;
  supplier?: { supplierName: string };
  items: {
    _id: string;
    batchId?: string;
    medicineId: string | { _id: string; medicineName?: string };
    acceptedQuantity: number;
    pendingSupplierReturnQuantity: number;
    returnedSupplierQuantity: number;
  }[];
}

async function request<T>(
  pharmacyId: string,
  token: string,
  resource: "returns" | "returns/damaged-stock" | "grns/confirmed",
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const response = await authenticatedFetch(
    `${API_BASE}/api/v1/pharmacies/${encodeURIComponent(pharmacyId)}/${resource}${path}`,
    {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...options.headers
      }
    },
    token
  );
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.message || "Returns request failed");
  }
  return result.data as T;
}

export const getReturns = (pharmacyId: string, token: string) =>
  request<ReturnRecord[]>(pharmacyId, token, "returns", "");

export const getDamagedReturns = (pharmacyId: string, token: string) =>
  request<DamagedReturnRecord[]>(
    pharmacyId,
    token,
    "returns/damaged-stock",
    ""
  );

export const disposeDamagedReturn = (
  pharmacyId: string,
  token: string,
  damagedStockId: string,
  reason: string
) =>
  request<DamagedReturnRecord>(
    pharmacyId,
    token,
    "returns",
    `/damaged-stock/${encodeURIComponent(damagedStockId)}/dispose`,
    {
      method: "POST",
      body: JSON.stringify({ reason })
    }
  );

export const createReturn = (
  pharmacyId: string,
  token: string,
  data: {
    returnType: ReturnType;
    saleId?: string;
    reason: string;
    items: {
      saleItemAllocationId?: string;
      grnItemId?: string;
      quantity: number;
      disposition?: ReturnDisposition;
    }[];
  }
) =>
  request<ReturnRecord>(pharmacyId, token, "returns", "", {
    method: "POST",
    body: JSON.stringify(data)
  });

export const reviewReturn = (
  pharmacyId: string,
  token: string,
  returnId: string,
  data: {
    decision: "APPROVE" | "REJECT";
    dispositions?: Record<string, ReturnDisposition>;
    rejectionReason?: string;
  }
) =>
  request<ReturnRecord>(
    pharmacyId,
    token,
    "returns",
    `/${encodeURIComponent(returnId)}/confirm`,
    {
      method: "POST",
      body: JSON.stringify(data)
    }
  );

export const getConfirmedGrns = (pharmacyId: string, token: string) =>
  request<ConfirmedGrn[]>(pharmacyId, token, "grns/confirmed", "");

