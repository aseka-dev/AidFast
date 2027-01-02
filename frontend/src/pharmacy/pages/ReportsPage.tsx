import { useState } from 'react';
import { useAuth } from '../../shared/context/useAuth';
import {
  errorMessage,
  listPath,
  useInventoryApi,
  type Batch,
  type Filters,
  type Page
} from './medicines/inventoryApi';
import { unitName, words } from './medicines/stockFormat';
import './ReportsPage.css';

const reportTypes = [
  'Stock Report',
  'Expiry Report',
  'Low Stock Report',
  'Out-of-Stock Report',
  'Quarantined Stock Report'
] as const;

type ReportType = typeof reportTypes[number];

const PAGE_SIZE = 50;

function medicineName(batch: Batch): string {
  return batch.medicineId?.medicineName || 'Medicine unavailable';
}

function supplierName(batch: Batch): string {
  return batch.supplierId?.supplierName || 'Distributor unavailable';
}

function statusLabel(batch: Batch): string {
  if (batch.batchStatus === 'QUARANTINED' || batch.batchStatus === 'BLOCKED') {
    return words(batch.batchStatus);
  }
  if (batch.expiryStatus === 'EXPIRED') return 'Expired';
  return words(batch.stockStatus);
}

function csvCell(value: string | number): string {
  const text = String(value);
  const safeText = /^[\s]*[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safeText.replaceAll('"', '""')}"`;
}

export default function ReportsPage() {
  const { currentPharmacy, token } = useAuth();
  const api = useInventoryApi();
  const [selectedReport, setSelectedReport] = useState<ReportType>('Stock Report');
  const [filters, setFilters] = useState({
    medicine: '',
    batch: '',
    distributor: '',
    expiry: ''
  });
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Page<Batch> | null>(null);
  const [appliedReport, setAppliedReport] = useState<ReportType>('Stock Report');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [generatedAt, setGeneratedAt] = useState<string | null>(null);

  const updateFilter = (key: keyof typeof filters, value: string) => {
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const generateReport = async (targetPage = 1) => {
    if (!currentPharmacy?.pharmacyId || !token) {
      setError('Sign in and select a pharmacy to generate a report.');
      return;
    }

    const query: Filters = { limit: String(PAGE_SIZE) };
    if (filters.medicine.trim()) query.q = filters.medicine.trim();
    if (filters.batch.trim()) query.batchNumber = filters.batch.trim();
    if (filters.distributor.trim()) query.distributor = filters.distributor.trim();
    if (selectedReport === 'Expiry Report' && filters.expiry) {
      query.expiry = filters.expiry;
    }
    if (selectedReport === 'Low Stock Report') query.stock = 'LOW_STOCK';
    if (selectedReport === 'Out-of-Stock Report') query.stock = 'OUT_OF_STOCK';
    if (selectedReport === 'Quarantined Stock Report') query.batchStatus = 'QUARANTINED';

    try {
      setLoading(true);
      setError('');
      const response = await api<Page<Batch>>(
        listPath('batches', query, targetPage, PAGE_SIZE),
        { cache: 'no-store' }
      );
      setResult(response);
      setPage(targetPage);
      setAppliedReport(selectedReport);
      setGeneratedAt(new Date().toLocaleString());
    } catch (requestError) {
      setResult(null);
      setError(errorMessage(requestError));
    } finally {
      setLoading(false);
    }
  };

  const rows = result?.data ?? [];
  const pagination = result?.pagination;
  const lowStockCount = rows.filter((batch) => batch.stockStatus === 'LOW_STOCK').length;
  const outOfStockCount = rows.filter((batch) => batch.stockStatus === 'OUT_OF_STOCK').length;
  const restrictedCount = rows.filter((batch) =>
    ['BLOCKED', 'QUARANTINED'].includes(batch.batchStatus)
  ).length;

  const exportReport = () => {
    const columns = [
      'Medicine',
      'Brand / Trade name',
      'Batch',
      'Current stock',
      'Available stock',
      'Distributor',
      'Expiry date',
      'Batch status',
      'Stock status',
      'Safety status'
    ];
    const data = rows.map((batch) => [
      medicineName(batch),
      batch.medicineId?.brandTradeName || '',
      batch.batchNumber,
      `${batch.currentQuantity} ${unitName(batch.unitOfMeasure, batch.currentQuantity)}`,
      `${batch.availableQuantity} ${unitName(batch.unitOfMeasure, batch.availableQuantity)}`,
      supplierName(batch),
      batch.expiryDate ? new Date(batch.expiryDate).toLocaleDateString() : '',
      batch.batchStatus,
      batch.stockStatus,
      batch.safetyStatus
    ]);
    const csv = [columns, ...data]
      .map((row) => row.map(csvCell).join(','))
      .join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${appliedReport.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section className="reports-content">
      <h1>Reports</h1>
      <p className="reports-subtitle">
        Generate reports from current inventory records for this pharmacy.
      </p>

      <div className="report-options">
        {reportTypes.map((report) => (
          <button
            key={report}
            type="button"
            className={selectedReport === report ? 'selected' : ''}
            aria-pressed={selectedReport === report}
            onClick={() => setSelectedReport(report)}
          >
            {report}
          </button>
        ))}
      </div>

      <section className="filter-panel">
        <div className="filter-title">
          <strong>{selectedReport} filters</strong>
          <small>{currentPharmacy?.pharmacyName || 'Selected pharmacy inventory'}</small>
        </div>

        <div className="filter-fields">
          <label>
            Medicine
            <input
              value={filters.medicine}
              onChange={(event) => updateFilter('medicine', event.target.value)}
              placeholder="Search medicine"
            />
          </label>
          <label>
            Batch
            <input
              value={filters.batch}
              onChange={(event) => updateFilter('batch', event.target.value)}
              placeholder="Search batch number"
            />
          </label>
          <label>
            Distributor
            <input
              value={filters.distributor}
              onChange={(event) => updateFilter('distributor', event.target.value)}
              placeholder="Search distributor"
            />
          </label>
          <label>
            Expiry window
            <select
              value={filters.expiry}
              onChange={(event) => updateFilter('expiry', event.target.value)}
              disabled={selectedReport !== 'Expiry Report'}
            >
              <option value="">All expiry dates</option>
              <option value="EXPIRED">Expired</option>
              <option value="CRITICAL">Within 6 months</option>
              <option value="WARNING">6–9 months</option>
              <option value="ALERT">9–12 months</option>
              <option value="LATER">Over 12 months</option>
            </select>
          </label>
          <button
            className="generate-button"
            type="button"
            onClick={() => void generateReport()}
            disabled={loading}
          >
            {loading ? 'Generating…' : 'Generate Report'}
          </button>
        </div>
        {error && <p className="report-error" role="alert">{error}</p>}
      </section>

      <div className="report-summary">
        <div><strong>{pagination?.total ?? '—'}</strong><small>Matching batches</small></div>
        <div><strong>{rows.length}</strong><small>On this page</small></div>
        <div><strong>{lowStockCount}</strong><small>Low stock on page</small></div>
        <div><strong>{outOfStockCount}</strong><small>Out of stock on page</small></div>
        <div><strong>{restrictedCount}</strong><small>Restricted on page</small></div>
      </div>

      <section className="report-table-panel">
        <div className="table-heading">
          <div>
            <strong>{appliedReport}</strong>
            <p>
              {generatedAt
                ? `Generated ${generatedAt} · ${currentPharmacy?.pharmacyName || 'Selected pharmacy'}`
                : 'Generate a report to load current pharmacy inventory'}
            </p>
          </div>
          <button
            className="export-button"
            type="button"
            onClick={exportReport}
            disabled={!rows.length}
          >
            Export CSV ↓
          </button>
        </div>

        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>MEDICINE</th>
                <th>BRAND / TRADE NAME</th>
                <th>BATCH</th>
                <th>CURRENT STOCK</th>
                <th>AVAILABLE STOCK</th>
                <th>EXPIRY DATE</th>
                <th>DISTRIBUTOR</th>
                <th>STATUS</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((batch) => (
                <tr key={batch._id}>
                  <td>{medicineName(batch)}</td>
                  <td>{batch.medicineId?.brandTradeName || '—'}</td>
                  <td>{batch.batchNumber}</td>
                  <td>{batch.currentQuantity} {unitName(batch.unitOfMeasure, batch.currentQuantity)}</td>
                  <td>{batch.availableQuantity} {unitName(batch.unitOfMeasure, batch.availableQuantity)}</td>
                  <td>{batch.expiryDate ? new Date(batch.expiryDate).toLocaleDateString() : '—'}</td>
                  <td>{supplierName(batch)}</td>
                  <td>
                    <span className={`status ${statusLabel(batch).toLowerCase().replaceAll(' ', '-')}`}>
                      {statusLabel(batch)}
                    </span>
                  </td>
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr>
                  <td className="report-empty" colSpan={8}>
                    {result
                      ? 'No inventory records match these filters.'
                      : 'No report generated yet. Select filters and generate a report.'}
                  </td>
                </tr>
              )}
              {loading && (
                <tr>
                  <td className="report-empty" colSpan={8}>Loading current inventory…</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="table-footer">
          <span>
            {pagination
              ? `Showing ${pagination.total ? (page - 1) * PAGE_SIZE + 1 : 0}–${Math.min(page * PAGE_SIZE, pagination.total)} of ${pagination.total} batches`
              : 'No results loaded'}
          </span>
          <div className="report-pagination">
            <button type="button" disabled={!pagination || page <= 1 || loading} onClick={() => void generateReport(page - 1)}>
              Previous
            </button>
            <span>{pagination ? `Page ${page} of ${Math.max(1, Math.ceil(pagination.total / PAGE_SIZE))}` : '—'}</span>
            <button type="button" disabled={!pagination || page * PAGE_SIZE >= pagination.total || loading} onClick={() => void generateReport(page + 1)}>
              Next
            </button>
          </div>
        </div>
      </section>
    </section>
  );
}
