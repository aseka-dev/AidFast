import { useState } from 'react';
import { listPath, useLive, type Batch, type Page } from './medicines/inventoryApi';
import { Pager, RequestState } from './medicines/ScreenControls';
import { quantity, stockLabel, unitName, words } from './medicines/stockFormat';
import { BatchDetails } from './medicines/BatchDetails';

export default function BatchInventoryPage() {
  const [page, setPage] = useState(1);
  const [q, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const { value, ...state } = useLive<Page<Batch>>(listPath('batches', { q }, page, 20), q ? 220 : 0);

  if (selected) return <BatchDetails id={selected} back={() => setSelected('')} backLabel="Back to batch inventory" />;
  return <section className="afd4-page m2-live">
    <header className="afd4-heading"><div><h1>Batch inventory</h1><p>Current physical stock and batch status.</p></div></header>
    <section className="afd4-card afd4-list-card">
      <header className="afd4-list-header">
        <div><h2>Available batches</h2></div>
        <label className="afd4-field">Search
          <input value={q} maxLength={120} onChange={event => { setQuery(event.target.value); setPage(1); }} />
        </label>
      </header>
      <RequestState {...state}>
        {value && <>
          {value.data.length === 0 && <p className="afd4-empty">No batches match this view.</p>}
          {value.data.map(batch => <article className="m2-entry" key={batch._id}>
            <div><h3>{batch.medicineId?.medicineName ?? 'Unknown medicine'}</h3>
              <p>{batch.batchNumber} · {words(batch.batchStatus)} · {words(batch.safetyStatus)}</p></div>
            <strong>{quantity(batch.availableQuantity)} {unitName(batch.unitOfMeasure, batch.availableQuantity)}</strong>
            <span className={'m2-tag ' + batch.stockStatus}>{stockLabel[batch.stockStatus]}</span>
            <button type="button" className="afd4-button afd4-outline" onClick={() => setSelected(batch._id)}>View batch</button>
          </article>)}
          {value.pagination.total > value.pagination.limit && <Pager pagination={value.pagination} change={setPage} />}
        </>}
      </RequestState>
    </section>
  </section>;
}
