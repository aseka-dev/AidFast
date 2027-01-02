import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../shared/context/useAuth';
import {
  getAlerts,
  getAlertSummary,
  recomputeAlerts,
  acknowledgeAlert,
  resolveAlert
} from '../services/alertsApi';
import type { AlertRecord, AlertSummary } from '../services/alertsApi';
import {
  errorMessage,
  listPath,
  useInventoryApi,
  type Batch,
  type Filters,
  type Page
} from './medicines/inventoryApi';
import { calendarDate, quantity, unitName, words } from './medicines/stockFormat';

type Tab = 'expiry' | 'low' | 'out';
type ExpiryFilter = '' | 'EXPIRED' | 'CRITICAL' | 'WARNING' | 'ALERT' | 'LATER';

const emptySummary: AlertSummary = {
  total: 0,
  open: 0,
  acknowledged: 0,
  resolved: 0,
  byType: {},
  byLevel: {}
};

const PAGE_SIZE = 50;

function alertForBatch(alerts: AlertRecord[], batchId: string) {
  return alerts.find((alert) => alert.batchId === batchId && alert.status !== 'RESOLVED');
}

function badgeStyle(value: string) {
  switch (value) {
    case 'CRITICAL':
    case 'EXPIRED':
    case 'OUT_OF_STOCK':
      return 'bg-red-100 text-red-700';
    case 'WARNING':
    case 'LOW_STOCK':
      return 'bg-amber-100 text-amber-800';
    case 'ALERT':
      return 'bg-orange-100 text-orange-800';
    default:
      return 'bg-emerald-50 text-emerald-800';
  }
}

export default function ExpiryStockAlerts() {
  const { currentPharmacy, token, hasPermission } = useAuth();
  const api = useInventoryApi();
  const canUpdateAlerts = hasPermission('alerts:update');
  const hasPharmacy = Boolean(currentPharmacy?.pharmacyId && token);
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [summary, setSummary] = useState<AlertSummary>(emptySummary);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [urgentBatches, setUrgentBatches] = useState<Batch[]>([]);
  const [totals, setTotals] = useState({
    expired: 0,
    critical: 0,
    warning: 0,
    alert: 0,
    lowStock: 0,
    outOfStock: 0
  });
  const [tab, setTab] = useState<Tab>('expiry');
  const [expiryFilter, setExpiryFilter] = useState<ExpiryFilter>('');
  const [medicineSearch, setMedicineSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<Page<Batch>['pagination'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');

  const loadData = useCallback(async (targetPage = 1) => {
    if (!currentPharmacy?.pharmacyId || !token) {
      setBatches([]);
      setUrgentBatches([]);
      setAlerts([]);
      setPagination(null);
      setLoading(false);
      setError('Sign in and select a pharmacy to view inventory alerts.');
      return;
    }

    setLoading(true);
    setError('');
    const inventoryQuery: Filters = { limit: String(PAGE_SIZE) };
    if (tab === 'low') inventoryQuery.stock = 'LOW_STOCK';
    if (tab === 'out') inventoryQuery.stock = 'OUT_OF_STOCK';
    if (tab === 'expiry' && expiryFilter) inventoryQuery.expiry = expiryFilter;
    if (medicineSearch.trim()) inventoryQuery.q = medicineSearch.trim();

    const countQuery = async (filters: Filters) => {
      const result = await api<Page<Batch>>(
        listPath('batches', { ...filters, limit: '1' }, 1, 1),
        { cache: 'no-store' }
      );
      return result.pagination.total;
    };

    try {
      const [inventory, criticalInventory, expiredInventory, alertData, alertSummary, expired, critical, warning, alertExpiry, lowStock, outOfStock] =
        await Promise.all([
          api<Page<Batch>>(
            listPath('batches', inventoryQuery, targetPage, PAGE_SIZE),
            { cache: 'no-store' }
          ),
          api<Page<Batch>>(
            listPath('batches', { expiry: 'CRITICAL', limit: '4' }, 1, 4),
            { cache: 'no-store' }
          ),
          api<Page<Batch>>(
            listPath('batches', { expiry: 'EXPIRED', limit: '4' }, 1, 4),
            { cache: 'no-store' }
          ),
          getAlerts(currentPharmacy.pharmacyId),
          getAlertSummary(currentPharmacy.pharmacyId),
          countQuery({ expiry: 'EXPIRED' }),
          countQuery({ expiry: 'CRITICAL' }),
          countQuery({ expiry: 'WARNING' }),
          countQuery({ expiry: 'ALERT' }),
          countQuery({ stock: 'LOW_STOCK' }),
          countQuery({ stock: 'OUT_OF_STOCK' })
        ]);
      setBatches(inventory.data);
      setUrgentBatches([...expiredInventory.data, ...criticalInventory.data].slice(0, 4));
      setPagination(inventory.pagination);
      setPage(targetPage);
      setAlerts(alertData);
      setSummary(alertSummary);
      setTotals({ expired, critical, warning, alert: alertExpiry, lowStock, outOfStock });
    } catch (loadError) {
      setError(errorMessage(loadError));
      setBatches([]);
      setUrgentBatches([]);
      setPagination(null);
    } finally {
      setLoading(false);
    }
  }, [api, currentPharmacy?.pharmacyId, expiryFilter, medicineSearch, tab, token]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData(1);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const handleRecompute = async () => {
    if (!currentPharmacy?.pharmacyId) return;
    try {
      setWorking(true);
      setError('');
      await recomputeAlerts(currentPharmacy.pharmacyId);
      await loadData(page);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setWorking(false);
    }
  };

  const updateAlert = async (alertId: string, action: 'acknowledge' | 'resolve') => {
    if (!currentPharmacy?.pharmacyId || working) return;
    try {
      setWorking(true);
      setError('');
      if (action === 'acknowledge') {
        await acknowledgeAlert(currentPharmacy.pharmacyId, alertId);
      } else {
        await resolveAlert(currentPharmacy.pharmacyId, alertId);
      }
      await loadData(page);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setWorking(false);
    }
  };

  const exportRows = async () => {
    if (!currentPharmacy?.pharmacyId || !token) return;
    try {
      setWorking(true);
      setError('');
      const query: Filters = { limit: '50' };
      if (tab === 'low') query.stock = 'LOW_STOCK';
      if (tab === 'out') query.stock = 'OUT_OF_STOCK';
      if (tab === 'expiry' && expiryFilter) query.expiry = expiryFilter;
      if (medicineSearch.trim()) query.q = medicineSearch.trim();
      const lines = [[
        'Medicine', 'Brand', 'Batch', 'Expiry date', 'Expiry window',
        'Quantity', 'Available quantity', 'Distributor', 'Batch status', 'Stock status'
      ].join(',')];

      for (let exportPage = 1; ; exportPage += 1) {
        const result = await api<Page<Batch>>(
          listPath('batches', query, exportPage, 50),
          { cache: 'no-store' }
        );
        for (const batch of result.data) {
          const fields = [
            batch.medicineId?.medicineName || '',
            batch.medicineId?.brandTradeName || '',
            batch.batchNumber,
            batch.expiryDate ? calendarDate(batch.expiryDate) : '',
            batch.expiryStatus,
            `${batch.currentQuantity} ${unitName(batch.unitOfMeasure, batch.currentQuantity)}`,
            `${batch.availableQuantity} ${unitName(batch.unitOfMeasure, batch.availableQuantity)}`,
            batch.supplierId?.supplierName || '',
            batch.batchStatus,
            batch.stockStatus
          ];
          lines.push(fields.map((value) =>
            `"${String(value).replace(/^[\s]*[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`
          ).join(','));
        }
        if (!result.data.length || exportPage * result.pagination.limit >= result.pagination.total) break;
      }

      const url = URL.createObjectURL(new Blob(['\uFEFF' + lines.join('\r\n')], {
        type: 'text/csv;charset=utf-8'
      }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `aidfast-${tab}-inventory-alerts.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setWorking(false);
    }
  };

  const stats = [
    { label: 'Expiry alerts', value: totals.alert },
    { label: 'Expiry warnings', value: totals.warning },
    { label: 'Critical expiry', value: totals.critical },
    { label: 'Expired batches', value: totals.expired },
    { label: 'Low stock', value: totals.lowStock },
    { label: 'Out of stock', value: totals.outOfStock }
  ];

  const tabOptions: [Tab, string][] = [
    ['expiry', 'Expiry Alerts'],
    ['low', 'Low Stock'],
    ['out', 'Out of Stock']
  ];

  return (
    <div className="space-y-4 p-5 text-slate-800 lg:p-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-emerald-950">Expiry &amp; Stock Alerts</h1>
          <p className="mt-1 text-sm text-slate-500">
            Live batch expiry and stock levels for {currentPharmacy?.pharmacyName || 'your pharmacy'}.
            {!loading && ` ${summary.open} open alerts.`}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void exportRows()}
            disabled={working || !pagination?.total}
            className="rounded-lg border border-emerald-700 px-4 py-2 text-sm font-semibold text-emerald-800 disabled:opacity-50"
          >
            {working ? 'Working…' : 'Export CSV'}
          </button>
          {canUpdateAlerts && (
            <button
              type="button"
              onClick={() => void handleRecompute()}
              disabled={working}
              className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              Recompute Alerts
            </button>
          )}
        </div>
      </header>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <section className="overflow-hidden rounded-xl border border-rose-200 bg-white">
        <header className="flex items-center justify-between border-b border-rose-100 bg-rose-50/50 px-4 py-3">
          <div>
            <h2 className="text-sm font-bold text-rose-800">Immediate Critical Expiry Notifications</h2>
            <p className="mt-1 text-xs text-slate-500">Critical or expired batches from live inventory</p>
          </div>
          <span className="rounded-full bg-rose-100 px-2.5 py-1 text-xs font-semibold text-rose-700">
            {loading ? '…' : !hasPharmacy ? '—' : totals.critical + totals.expired} batches
          </span>
        </header>
        {loading ? (
          <p className="p-5 text-center text-sm text-slate-500">Loading inventory…</p>
        ) : urgentBatches.length ? (
          <div className="grid grid-cols-1 divide-y divide-rose-100 md:grid-cols-2 md:divide-x md:divide-y-0">
            {urgentBatches.map((batch) => {
              const linkedAlert = alertForBatch(alerts, batch._id);
              return (
                <article key={batch._id} className="min-w-0 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold text-slate-800">
                        {batch.medicineId?.medicineName || 'Medicine unavailable'}
                      </h3>
                      <p className="mt-1 text-xs text-slate-500">Batch {batch.batchNumber}</p>
                    </div>
                    <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-semibold ${badgeStyle(batch.expiryStatus)}`}>
                      {words(batch.expiryStatus)}
                    </span>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                    <div><dt className="text-slate-500">Expiry date</dt><dd className="mt-0.5 font-medium">{calendarDate(batch.expiryDate)}</dd></div>
                    <div><dt className="text-slate-500">Quantity</dt><dd className="mt-0.5 font-medium">{quantity(batch.currentQuantity)} {unitName(batch.unitOfMeasure, batch.currentQuantity)}</dd></div>
                    <div><dt className="text-slate-500">Distributor</dt><dd className="mt-0.5 truncate font-medium">{batch.supplierId?.supplierName || '—'}</dd></div>
                    <div><dt className="text-slate-500">Batch ID</dt><dd className="mt-0.5 truncate font-medium">{batch._id}</dd></div>
                  </dl>
                  {linkedAlert && canUpdateAlerts && (
                    <div className="mt-3 flex justify-end gap-2">
                      {linkedAlert.status === 'OPEN' && (
                        <button
                          type="button"
                          disabled={working}
                          onClick={() => void updateAlert(linkedAlert._id, 'acknowledge')}
                          className="rounded-md border border-emerald-700 px-3 py-1.5 text-xs font-semibold text-emerald-800 disabled:opacity-50"
                        >
                          Mark as reviewed
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={working}
                        onClick={() => void updateAlert(linkedAlert._id, 'resolve')}
                        className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        Resolve alert
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <p className="p-5 text-center text-sm text-slate-500">
            No critical or expired batches found in the loaded inventory records.
          </p>
        )}
      </section>

      <section className="grid grid-cols-2 gap-2 md:grid-cols-3">
        {stats.map((item) => (
          <article key={item.label} className="flex items-center justify-between rounded-lg border border-slate-200 border-l-4 border-l-emerald-600 bg-white px-4 py-3">
            <span className="text-xs text-slate-600">{item.label}</span>
            <strong className="text-lg font-bold text-emerald-800">
              {loading ? '…' : hasPharmacy ? item.value : '—'}
            </strong>
          </article>
        ))}
      </section>

      <nav className="flex gap-5 border-b border-slate-200" aria-label="Inventory alert type">
        {tabOptions.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={tab === value}
            onClick={() => {
              setTab(value);
              setPage(1);
            }}
            className={`border-b-2 px-1 py-2.5 text-sm font-semibold ${
              tab === value ? 'border-emerald-700 text-emerald-800' : 'border-transparent text-slate-500'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <header className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <div>
            <h2 className="text-sm font-bold">Filter records</h2>
            <p className="mt-1 text-xs text-slate-500">Filters are applied to live inventory</p>
          </div>
          <button
            type="button"
            className="text-xs font-semibold text-emerald-800"
            onClick={() => {
              setExpiryFilter('');
              setMedicineSearch('');
              setPage(1);
            }}
          >
            Clear filters
          </button>
        </header>
        <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-xs font-medium text-slate-600">
            Expiry period
            <select
              className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm disabled:bg-slate-50"
              value={expiryFilter}
              disabled={tab !== 'expiry'}
              onChange={(event) => {
                setExpiryFilter(event.target.value as ExpiryFilter);
                setPage(1);
              }}
            >
              <option value="">All expiry periods</option>
              <option value="EXPIRED">Expired</option>
              <option value="CRITICAL">Within 6 months</option>
              <option value="WARNING">6–9 months</option>
              <option value="ALERT">9–12 months</option>
              <option value="LATER">Over 12 months</option>
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-xs font-medium text-slate-600">
            Search medicine or batch
            <input
              type="search"
              className="h-9 rounded-lg border border-slate-300 px-3 text-sm"
              value={medicineSearch}
              onChange={(event) => {
                setMedicineSearch(event.target.value);
                setPage(1);
              }}
              placeholder="Enter medicine name or batch number"
            />
          </label>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <header className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <div>
            <h2 className="text-sm font-bold">
              {tab === 'expiry' ? 'Expiry batch records' : tab === 'low' ? 'Low-stock batch records' : 'Out-of-stock batch records'}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              {pagination ? `${pagination.total} matching batches` : 'Live pharmacy inventory'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void exportRows()}
            disabled={working || !pagination?.total}
            className="text-xs font-semibold text-emerald-800 disabled:opacity-50"
          >
            Export list
          </button>
        </header>
        {loading ? (
          <p className="p-8 text-center text-sm text-slate-500">Loading inventory records…</p>
        ) : batches.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">No inventory records match these filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1050px] text-left text-xs">
              <thead className="bg-slate-50 text-[9px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-3">Medicine</th>
                  <th className="px-3 py-3">Brand / trade name</th>
                  <th className="px-3 py-3">Batch number</th>
                  <th className="px-3 py-3">Expiry date</th>
                  <th className="px-3 py-3">Expiry window</th>
                  <th className="px-3 py-3">Quantity</th>
                  <th className="px-3 py-3">Distributor</th>
                  <th className="px-3 py-3">Batch status</th>
                  <th className="px-3 py-3">Stock status</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((batch) => (
                  <tr key={batch._id} className="border-t border-slate-100">
                    <td className="px-3 py-3 font-semibold text-emerald-800">{batch.medicineId?.medicineName || 'Medicine unavailable'}</td>
                    <td className="px-3 py-3 text-slate-600">{batch.medicineId?.brandTradeName || '—'}</td>
                    <td className="px-3 py-3 text-slate-600">{batch.batchNumber}</td>
                    <td className="px-3 py-3 text-slate-600">{calendarDate(batch.expiryDate)}</td>
                    <td className="px-3 py-3">
                      <span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${badgeStyle(batch.expiryStatus)}`}>
                        {words(batch.expiryStatus)}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-slate-600">
                      {quantity(batch.currentQuantity)} {unitName(batch.unitOfMeasure, batch.currentQuantity)}
                    </td>
                    <td className="px-3 py-3 text-slate-600">{batch.supplierId?.supplierName || '—'}</td>
                    <td className="px-3 py-3 text-slate-600">{words(batch.batchStatus)}</td>
                    <td className="px-3 py-3">
                      <span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${badgeStyle(batch.stockStatus)}`}>
                        {words(batch.stockStatus)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
          <span>
            {pagination
              ? `Showing ${pagination.total ? (page - 1) * pagination.limit + 1 : 0}–${Math.min(page * pagination.limit, pagination.total)} of ${pagination.total} batches`
              : 'No results'}
          </span>
          {pagination && pagination.total > pagination.limit && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => void loadData(page - 1)}
                className="rounded border border-slate-200 px-2 py-1 disabled:opacity-40"
              >
                Previous
              </button>
              <span>Page {page} of {Math.ceil(pagination.total / pagination.limit)}</span>
              <button
                type="button"
                disabled={page >= Math.ceil(pagination.total / pagination.limit) || loading}
                onClick={() => void loadData(page + 1)}
                className="rounded border border-slate-200 px-2 py-1 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          )}
        </footer>
      </section>
    </div>
  );
}
