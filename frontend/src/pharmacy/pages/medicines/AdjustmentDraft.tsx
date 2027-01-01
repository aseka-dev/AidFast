import { useState, type FormEvent } from 'react';
import type { Draft } from '../../services/stockAdjustmentsApi';
import { listPath, useLive, type Page, type Batch } from './inventoryApi';
import { Pager, RequestState } from './ScreenControls';
import { calendarDate, quantity, unitName, words } from './stockFormat';

type Props = {
  batchId: string;
  busy: boolean;
  revision: number;
  save: (draft: Draft) => Promise<boolean>;
};

export function AdjustmentDraft({ batchId, busy, revision, save }: Props) {
  const [q, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [chosen, setChosen] = useState('');
  const [type, setType] = useState<Draft['adjustmentType']>('STOCK_COUNT');
  const [change, setChange] = useState('');
  const [reason, setReason] = useState('');
  const path = batchId ? 'batches/' + encodeURIComponent(batchId) : listPath('batches', { q }, page, 20);
  const { value, ...state } = useLive<Page<Batch> | { data: Batch }>(path, q ? 220 : 0, revision);
  const choices = value && 'pagination' in value ? value : undefined;
  const batch = value && !('pagination' in value) ? value.data : choices?.data.find(b => b._id === chosen);
  const delta = /^[+-]?\d+$/.test(change.trim()) ? Number(change) : NaN;
  const valid = Number.isSafeInteger(delta) && delta !== 0;
  const after = batch && valid ? batch.currentQuantity + delta : undefined;
  const invalidBalance = after !== undefined && (!Number.isSafeInteger(after) || after < 0);
  const ready = !!batch && valid && !invalidBalance && reason.trim().length >= 3 && !busy;
  const move = (next: number) => { setPage(next); setChosen(''); };
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || !batch) return;
    const saved = await save({ batchId: batch._id, adjustmentType: type, quantityDelta: delta, reason: reason.trim() });
    if (saved) {
      setChange(''); setReason(''); setType('STOCK_COUNT'); setChosen('');
    }
  }

  return <form onSubmit={submit} className="afd4-card afd4-detail-card m2-draft">
    <h2>New adjustment</h2>
    <fieldset disabled={busy} className="m2-draft-fields">
      {!batchId && <label className="afd4-field">Find a batch
        <input value={q} maxLength={120} placeholder="Medicine, brand or batch number"
          onChange={e => { setQuery(e.target.value); move(1); }} />
      </label>}
      <div className={batchId ? 'm2-wide' : 'min-w-0'}>
        <RequestState {...state}>
          {choices && <>
            <label className="afd4-field">Batch
              <select value={batch?._id ?? ''} onChange={e => setChosen(e.target.value)}>
                <option value="">{choices.data.length ? 'Select a batch' : 'No matching batches'}</option>
                {choices.data.map(b => <option key={b._id} value={b._id}>
                  {b.medicineId?.medicineName} · {b.batchNumber} · {b.sourceGrnNumber} · {quantity(b.currentQuantity)} on hand
                </option>)}
              </select>
            </label>
            {choices.pagination.total > choices.pagination.limit &&
              <Pager pagination={choices.pagination} change={move} />}
          </>}
          {batchId && batch && <p className="text-sm font-semibold">
            {batch.medicineId?.medicineName} · {batch.batchNumber} · {batch.sourceGrnNumber}
          </p>}
        </RequestState>
      </div>
      <label className="afd4-field">Adjustment type
        <select value={type} onChange={e => setType(e.target.value as Draft['adjustmentType'])}>
          <option value="STOCK_COUNT">Stock count</option>
          <option value="DATA_CORRECTION">Data correction</option>
          <option value="OTHER">Other</option>
        </select>
      </label>
      <label className="afd4-field">Quantity change
        <input value={change} onChange={e => setChange(e.target.value)} placeholder="e.g. -3 or +5"
          required maxLength={17} aria-describedby="quantity-help" aria-invalid={!!change && (!valid || invalidBalance)} />
      </label>
      <div id="quantity-help" className="m2-wide m2-preview">
        {batch ? <>
          <span>On hand <strong>{quantity(batch.currentQuantity)} {unitName(batch.unitOfMeasure, batch.currentQuantity)}</strong></span>
          {after !== undefined && !invalidBalance &&
            <span>After posting <strong>{quantity(after)} {unitName(batch.unitOfMeasure, after)}</strong></span>}
          <span>{words(batch.batchStatus)} · Expires {calendarDate(batch.expiryDate)}</span>
        </> : 'Enter a signed change in dispensing units. Use a minus sign to subtract stock.'}
        {change && !valid && <strong role="alert">Use a non-zero whole number.</strong>}
        {invalidBalance && <strong role="alert">This change is outside the allowed stock range.</strong>}
      </div>
      <label className="afd4-field m2-wide">Reason
        <input required minLength={3} maxLength={500} placeholder="What did you find during the count?"
          value={reason} onChange={e => setReason(e.target.value)} />
      </label>
    </fieldset>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <p className="text-xs text-slate-600">A second user must review your request. Stock changes only after posting.</p>
      <button type="submit" className="afd4-button afd4-primary" disabled={!ready}>Save draft</button>
    </div>
  </form>;
}
