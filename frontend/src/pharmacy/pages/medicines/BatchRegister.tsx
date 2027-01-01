import { type Batch, type Filters, type Page, listPath, useLive } from './inventoryApi';
import { ExportList, Pager, RequestState } from './ScreenControls';
import { calendarDate, quantity, unitName, words, stockLabel } from './stockFormat';

export function BatchRegister({ filters, page, setPage, onView }: {
  filters: Filters; page: number; setPage: (value: number) => void; onView: (id: string) => void;
}) {
  const path = listPath('batches', filters, page);
  const { value, ...state } = useLive<Page<Batch>>(path, 200);
  return <section className="afd4-card afd4-list-card">
    <header className="afd4-list-header">
      <div><h2>{filters.medicineId ? 'Linked batches' : 'Batch inventory records'}
        {value && <span className="m2-count">{value.pagination.total}</span>}</h2>
        <p>Available quantity excludes expired, blocked, quarantined and unsafe stock.</p></div>
      <div className="m2-actions">
        <button className="afd4-text-button" type="button" onClick={state.refresh} disabled={state.loading}>Refresh</button>
        {!!value?.data.length && <ExportList<Batch> key={path} resource="batches" filters={filters}
          header={['Batch','Medicine','Brand','Pack size','Available','Unit','Expiry','Distributor','Stock','Batch status','Safety']}
          row={b => [b.batchNumber, b.medicineId?.medicineName ?? '', b.medicineId?.brandTradeName ?? '',
            b.medicineId?.packSize ?? '', String(b.availableQuantity), b.unitOfMeasure, b.expiryDate.slice(0,10),
            b.supplierId?.supplierName ?? '', stockLabel[b.stockStatus], words(b.batchStatus), words(b.safetyStatus)]} />}
      </div>
    </header>
    <RequestState {...state}>
      {value && <>
        {value.data.length ? <div className="afd4-scroll-table"><table className="afd4-table m2-batches">
          <thead><tr><th>Batch number</th><th>Medicine / Brand</th><th>Pack size</th><th>Available</th>
            <th>Expiry date</th><th>Distributor</th><th>Stock status</th><th>Safety / hold</th><th>Action</th></tr></thead>
          <tbody>{value.data.map(b => <tr key={b._id}>
            <td><button type="button" className="afd4-link" onClick={() => onView(b._id)}>{b.batchNumber}</button>
              {['EXPIRED', 'DEPLETED'].includes(b.batchStatus) && <small>{words(b.batchStatus)}</small>}</td>
            <td><strong>{b.medicineId?.medicineName ?? 'Unknown product'}</strong>
              {b.medicineId?.brandTradeName && <small>{b.medicineId.brandTradeName}</small>}</td>
            <td data-label="Pack size">{b.medicineId?.packSize ?? '—'}</td>
            <td data-label="Available"><strong>{quantity(b.availableQuantity)}</strong> <span>{unitName(b.unitOfMeasure, b.availableQuantity)}</span></td>
            <td data-label="Expiry date" className="m2-date">{calendarDate(b.expiryDate)}
              {b.expiryStatus === 'EXPIRED' && <small className="m2-red">Expired</small>}</td>
            <td data-label="Distributor">{b.supplierId?.supplierName ?? '—'}</td>
            <td><span className={'m2-tag ' + b.stockStatus}>{stockLabel[b.stockStatus]}</span></td>
            <td data-label="Safety / hold">
              {['BLOCKED', 'QUARANTINED'].includes(b.batchStatus)
                ? <span className="m2-safety">{words(b.batchStatus)}</span>
                : <span className={'m2-safety ' + b.safetyStatus}>{words(b.safetyStatus)}</span>}
            </td>
            <td><button type="button" className="afd4-link" aria-label={'View batch ' + b.batchNumber}
              onClick={() => onView(b._id)}>View</button></td>
          </tr>)}</tbody>
        </table></div> : <p role="status" className="afd4-empty">No confirmed batches match this selection.</p>}
        {(value.pagination.total > 0 || page > 1) && <Pager pagination={value.pagination} change={setPage} />}
      </>}
    </RequestState>
  </section>;
}
