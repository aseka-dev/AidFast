import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../../shared/context/useAuth';
import { useLive, type BatchDetail } from './inventoryApi';
import { RequestState } from './ScreenControls';
import { calendarDate, price, quantity, stockLabel, unitName, words } from './stockFormat';
import { splitUnits } from './stockUnits';

const expiryLabels = {
  EXPIRED: 'Expired', CRITICAL: 'Within 6 months', WARNING: 'Over 6 to 9 months',
  ALERT: 'Over 9 to 12 months', LATER: 'Over 12 months'
};

function PackBreakdown({ batch }: { batch: BatchDetail }) {
  const [factor, setFactor] = useState('');
  const parts = splitUnits(batch.availableQuantity, factor);
  return <section className="afd4-card afd4-detail-card m2-pack">
    <div><h2>Pack breakdown</h2>
      <p>Use the confirmed number of dispensing units in one pack. This calculation leaves stock unchanged.</p></div>
    <label className="afd4-field"><span>Units per pack</span>
      <input inputMode="numeric" maxLength={16} value={factor} placeholder="e.g. 20"
        onChange={e => setFactor(e.target.value)} aria-invalid={!!factor && !parts} />
    </label>
    <output>{parts ? quantity(parts.packs) + ' full packs + ' + quantity(parts.loose) + ' loose units'
      : factor ? 'Enter a positive whole number.' : '—'}</output>
  </section>;
}

type PharmacyBalances = {
  pharmacyId: string; medicineId: string; onHandQuantity: number; saleableQuantity: number;
  excludedQuantity: number; asOf: string; lastUpdatedAt: string | null;
  snapshotState: 'MISSING' | 'STALE' | 'CURRENT';
};

function localTime(value: string) {
  return new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' });
}

function MedicineBalances({ medicineId, pharmacyId }: { medicineId: string; pharmacyId: string }) {
  const { value, ...state } = useLive<{ data: PharmacyBalances }>('inventory/balances/' + encodeURIComponent(medicineId));
  const balance = value?.data;
  const invalid = value && (!balance || balance.pharmacyId !== pharmacyId || balance.medicineId !== medicineId ||
    ![balance.onHandQuantity, balance.saleableQuantity, balance.excludedQuantity].every(n => Number.isSafeInteger(n) && n >= 0) ||
    balance.saleableQuantity + balance.excludedQuantity !== balance.onHandQuantity);
  return <section className="afd4-card afd4-detail-card m2-totals" aria-label="Medicine stock across all batches">
    <h2>All batches of this medicine</h2>
    <RequestState {...state} error={invalid ? 'Unable to verify the totals for this pharmacy.' : state.error}>
      {balance && !invalid && <>
        <div className="afd4-detail-grid">
          <div><small>On hand</small><strong>{quantity(balance.onHandQuantity)}</strong></div>
          <div><small>Saleable</small><strong>{quantity(balance.saleableQuantity)}</strong></div>
          <div><small>Excluded from sale</small><strong>{quantity(balance.excludedQuantity)}</strong></div>
        </div>
        <p>Dispensing units at this pharmacy · Checked {localTime(balance.asOf)} Sri Lanka time</p>
        {balance.snapshotState === 'CURRENT' && balance.lastUpdatedAt
          ? <p>Availability updated {localTime(balance.lastUpdatedAt)}.</p>
          : <p role="status" className="m2-stale">{balance.snapshotState === 'MISSING'
            ? 'No availability update has been saved yet.'
            : 'The saved availability may be out of date.'} These totals use live stock.</p>}
      </>}
    </RequestState>
  </section>;
}

export function BatchDetails({ id, back, backLabel }: { id: string; back: () => void; backLabel: string }) {
  const { value, ...state } = useLive<{ data: BatchDetail }>('batches/' + encodeURIComponent(id));
  const { hasPermission } = useAuth();
  const b = value?.data;
  const unit = b?.unitOfMeasure;
  const info = b ? [
    ['Brand / Trade name', b.medicineId?.brandTradeName], ['Pack size', b.medicineId?.packSize],
    ['Manufacturer', b.medicineId?.manufacturer], ['Distributor', b.supplierId?.supplierName],
    ['Source GRN', b.sourceGrnNumber], ['Received', calendarDate(b.receivedDate)],
    ['Expiry date', calendarDate(b.expiryDate)], ['Expiry window', expiryLabels[b.expiryStatus]],
    ['Safety review', words(b.safetyStatus)], ['Batch status', words(b.batchStatus)],
    ['Purchase cost per ' + unit, price(b.wholesalePrice)], ['Retail price per ' + unit, price(b.retailPrice)]
  ] : [];
  return <section className="afd4-page m2-live">
    <button type="button" className="afd4-back" onClick={back}>← {backLabel}</button>
    <RequestState {...state}>
      {b && <>
        <header className="afd4-heading"><div><h1>Batch {b.batchNumber}</h1>
          <p>{b.medicineId?.medicineName ?? 'Unknown product'} · {b.medicineId?.medicineCode}</p></div>
          <div className="m2-actions">
            <button type="button" className="afd4-button afd4-outline" onClick={state.refresh}>Refresh</button>
            <Link className="afd4-button afd4-primary"
              to={'/dashboard/inventory?' + new URLSearchParams({ view: 'adjustments', pharmacyId: b.pharmacyId, batchId: b._id })}>
              {hasPermission('inventory:adjust') ? 'Adjust stock' : 'Adjustment history'}
            </Link>
          </div>
        </header>
        <div className="afd4-card m2-summary">
          <div><small>Available</small><strong>{quantity(b.availableQuantity)} <span>{unitName(b.unitOfMeasure, b.availableQuantity)}</span></strong>
            <span className={'m2-tag ' + b.stockStatus}>{stockLabel[b.stockStatus]}</span></div>
          <div><small>Physical stock</small><strong>{quantity(b.currentQuantity)} <span>{unitName(b.unitOfMeasure, b.currentQuantity)}</span></strong></div>
          <div><small>Received</small><strong>{quantity(b.initialQuantity)} <span>{unitName(b.unitOfMeasure, b.initialQuantity)}</span></strong></div>
          <div><small>Reorder level</small><strong>{quantity(b.minimumStockLevel)} <span>{unitName(b.unitOfMeasure, b.minimumStockLevel)}</span></strong></div>
        </div>
        <section className="afd4-card afd4-detail-card"><h2>Batch details</h2>
          <div className="afd4-detail-grid">{info.map(([name, value]) =>
            <div key={name}><small>{name}</small><strong>{value || '—'}</strong></div>)}</div>
        </section>
        {b.medicineId && <MedicineBalances medicineId={b.medicineId._id} pharmacyId={b.pharmacyId} />}
        <PackBreakdown batch={b} />
        <section className="afd4-card afd4-list-card">
          <header className="afd4-list-header"><div><h2>Stock movements</h2>
            <p>Latest 20 entries · {unitName(b.unitOfMeasure, 20)} · Sri Lanka time</p></div></header>
          {b.movements.length ? <div className="afd4-scroll-table"><table className="afd4-table m2-ledger">
            <thead><tr><th>Date and time</th><th>Movement</th><th>Before</th><th>Change</th><th>After</th></tr></thead>
            <tbody>{b.movements.map(m => <tr key={m._id}>
              <td>{new Date(m.occurredAt).toLocaleString('en-GB', { timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short' })}</td>
              <td>{m.movementType === 'GRN_RECEIPT' ? 'GRN receipt' : words(m.movementType)}</td>
              <td>{quantity(m.quantityBefore)}</td><td>{m.quantityDelta > 0 ? '+' : ''}{quantity(m.quantityDelta)}</td>
              <td>{quantity(m.quantityAfter)}</td>
            </tr>)}</tbody>
          </table></div> : <p className="afd4-empty">No movements recorded.</p>}
        </section>
      </>}
    </RequestState>
  </section>;
}
