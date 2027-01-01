import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../shared/context/useAuth';
import {
  adjustmentPath, historyPath, useAdjustmentActions, type Adjustment, type Decision, type Draft
} from '../services/stockAdjustmentsApi';
import { useLive, errorMessage, type Page } from './medicines/inventoryApi';
import { Pager, RequestState } from './medicines/ScreenControls';
import { quantity, unitName, words } from './medicines/stockFormat';
import { AdjustmentDraft } from './medicines/AdjustmentDraft';
import './medicines/Adjustments.css';

const statuses = {
  DRAFT: 'Draft', PENDING: 'Pending review', APPROVED: 'Ready to post', REJECTED: 'Rejected', POSTED: 'Posted'
};
const signed = (n: number) => (n > 0 ? '+' : '') + quantity(n);
const stamp = (date: string) => new Date(date).toLocaleString('en-GB', {
  timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short'
});

function AdjustmentDetails({ id }: { id: string }) {
  const { value, ...state } = useLive<{ data: Adjustment }>(adjustmentPath(id));
  const entry = value?.data;
  return <RequestState {...state}>
    {entry && <div className="m2-trace">
      <span>Created {stamp(entry.createdAt)}</span>
      {entry.submittedAt && <span>Submitted {stamp(entry.submittedAt)}</span>}
      {entry.approvedAt && <span>Approved {stamp(entry.approvedAt)}</span>}
      {entry.rejectedAt && <span>Rejected {stamp(entry.rejectedAt)}</span>}
      {entry.posting && <><span>Posted {stamp(entry.posting.occurredAt)}</span>
        <span>Movement ID <code>{entry.posting._id}</code></span></>}
      <span>All times in Sri Lanka</span>
    </div>}
  </RequestState>;
}

type RowProps = {
  entry: Adjustment; busy: boolean; canAdjust: boolean; isCreator: boolean;
  decide: (entry: Adjustment, decision: Decision, comment?: string) => Promise<void>;
};
function AdjustmentRow({ entry, busy, canAdjust, isCreator, decide }: RowProps) {
  const [show, setShow] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState('');
  const { batch, status, posting, quantityDelta } = entry;
  const after = batch ? batch.currentQuantity + quantityDelta : NaN;
  const invalid = !batch || !!batch.receiptReversedAt || !Number.isSafeInteger(after) || after < 0;
  const active = status !== 'POSTED' && status !== 'REJECTED';
  const unit = unitName(batch?.unitOfMeasure ?? 'unit', Math.abs(quantityDelta));
  const primary = 'afd4-button afd4-primary';
  return <article className="m2-entry" aria-label={entry.adjustmentNumber}>
    <div>
      <span className={'m2-stage ' + status}>{statuses[status]}</span>
      <h3>{batch?.medicineId?.medicineName ?? 'Medicine unavailable'}</h3>
      <p>{batch?.batchNumber ?? 'Batch unavailable'} · {words(entry.adjustmentType)}</p>
      <p>{entry.adjustmentNumber}</p>
      <button type="button" className="afd4-text-button" aria-expanded={show}
        onClick={() => setShow(!show)}>{show ? 'Hide details' : 'View details'}</button>
    </div>
    <div className="m2-change">
      <strong>{signed(quantityDelta)} {unit}</strong>
      {posting ? <p>Posted to stock ledger</p> : status === 'POSTED'
        ? <p role="alert">Unable to verify the ledger entry.</p>
        : active && invalid ? <p role="alert">Check the batch balance before proceeding.</p> : null}
      {posting && <p>Before {quantity(posting.quantityBefore)} · After {quantity(posting.quantityAfter)}</p>}
      {active && !invalid && batch &&
        <p>On hand {quantity(batch.currentQuantity)} · Projected {quantity(after)}</p>}
      {active && batch && <p>{words(batch.batchStatus)} · Safety {words(batch.safetyStatus).toLowerCase()}</p>}
    </div>
    <div className="m2-why">
      <strong>Reason</strong><p>{entry.reason}</p>
      {entry.rejectionReason && <p className="mt-1 text-red-800">Rejected — {entry.rejectionReason}</p>}
    </div>
    <div className="m2-decision">
      {status === 'POSTED' && <span>{entry.postedAt && stamp(entry.postedAt)}</span>}
      {status === 'REJECTED' && <span>Stock unchanged</span>}
      {active && !canAdjust && <span>View only</span>}
      {canAdjust && status === 'DRAFT' && (isCreator
        ? <button type="button" disabled={busy || invalid} className={primary}
            onClick={() => void decide(entry, 'submit')}>Submit for review</button>
        : <span>Awaiting submission</span>)}
      {canAdjust && status === 'PENDING' && (isCreator
        ? <span>Awaiting a different reviewer</span>
        : rejecting ? <form onSubmit={e => { e.preventDefault(); void decide(entry, 'reject', comment.trim()); }}>
            <label className="afd4-field">Rejection reason
              <input autoFocus required minLength={3} maxLength={500} disabled={busy}
                value={comment} onChange={e => setComment(e.target.value)} />
            </label>
            <button type="submit" className="afd4-button m2-reject" disabled={busy || comment.trim().length < 3}>Confirm rejection</button>
            <button type="button" disabled={busy} className="afd4-text-button"
              onClick={() => { setRejecting(false); setComment(''); }}>Cancel</button>
          </form>
        : <>
          <button type="button" disabled={busy || invalid} className={primary}
            onClick={() => void decide(entry, 'approve')}>Approve</button>
          <button type="button" disabled={busy} className="afd4-button m2-reject"
            onClick={() => setRejecting(true)}>Reject</button>
        </>)}
      {canAdjust && status === 'APPROVED' && <button type="button" disabled={busy || invalid} className={primary}
        onClick={() => void decide(entry, 'post')}>Post to stock</button>}
    </div>
    {show && <AdjustmentDetails id={entry._id} />}
  </article>;
}

export default function InventoryPage({ batchId = '' }: { batchId?: string }) {
  const { currentPharmacy, token, user } = useAuth();
  if (!currentPharmacy || !token || !user) return <p className="p-6">Sign in and select a pharmacy.</p>;
  return <Adjustments key={[currentPharmacy.pharmacyId, user.id, batchId].join('/')} batchId={batchId} />;
}

function Adjustments({ batchId }: { batchId: string }) {
  const { hasPermission, user } = useAuth();
  const canAdjust = hasPermission('inventory:adjust');
  const actions = useAdjustmentActions();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error?: boolean; text: string }>();
  const [revision, setRevision] = useState(0);
  const { value, ...history } = useLive<Page<Adjustment>>(historyPath(page, status, batchId), 0, revision);
  function refresh() { setRevision(n => n + 1); }
  function filter(next: string) { setStatus(next); setPage(1); }
  async function save(draft: Draft) {
    if (busy) return false;
    setBusy(true); setFeedback(undefined);
    try {
      const result = await actions.create(draft);
      setFeedback({ text: result.adjustmentNumber + ' saved. Submit the draft below for review.' });
      filter(''); refresh();
      return true;
    } catch (error) {
      setFeedback({ error: true, text: errorMessage(error) });
      refresh();
      return false;
    } finally { setBusy(false); }
  }

  async function decide(entry: Adjustment, action: Decision, comment?: string) {
    if (busy) return;
    const batch = entry.batch;
    setFeedback(undefined);
    setBusy(true);
    try {
      let message: string;
      if (action === 'post') {
        if (!batch) throw new Error('Refresh the batch before posting.');
        const before = batch.currentQuantity;
        if (!window.confirm(`Post ${signed(entry.quantityDelta)} units to ${batch.batchNumber}?\n` +
          `${entry.adjustmentNumber}\nOn hand ${quantity(before)} → ${quantity(before + entry.quantityDelta)}`)) return;
        const receipt = await actions.post(entry._id, before);
        message = (receipt.applied ? 'Posted' : 'Already posted') +
          ` · ${quantity(receipt.quantityBefore)} → ${quantity(receipt.quantityAfter)} units.`;
      } else {
        await actions.review(entry._id, action, comment);
        message = {
          submit: 'Submitted for independent review.',
          approve: 'Approved. Use Post to stock to change the balance.',
          reject: 'Rejected. Stock is unchanged.'
        }[action];
      }
      setFeedback({ text: entry.adjustmentNumber + ' · ' + message });
      if (status) filter({ submit: 'PENDING', approve: 'APPROVED', reject: 'REJECTED', post: 'POSTED' }[action]);
      refresh();
    } catch (error) {
      setFeedback({ error: true, text: errorMessage(error) });
      refresh();
    } finally { setBusy(false); }
  }

  return <section className="afd4-page m2-live m2-adjustments">
    <header className="afd4-heading"><div>
      <h1>Stock adjustments</h1>
      <p>{canAdjust ? 'Record a count difference and follow it through review and posting.'
        : 'You can view adjustments and ledger entries for this pharmacy.'}</p>
    </div>
      {batchId && <Link className="afd4-button afd4-outline" to="?view=adjustments">Show all batches</Link>}
    </header>
    {canAdjust && <AdjustmentDraft {...{ batchId, revision, busy, save }} />}
    {feedback && <p className={feedback.error ? 'm2-problem' : 'afd4-success'}
      role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    <section className="afd4-card afd4-list-card" aria-label="Adjustment history">
      <header className="afd4-list-header">
        <div><h2>History and review {value && <span className="m2-count">{value.pagination.total}</span>}</h2>
          <p>{batchId ? 'Selected batch' : 'All batches'} · Newest requests first</p>
        </div>
        <div className="m2-actions">
          <select aria-label="Filter by status" value={status} disabled={busy} onChange={e => filter(e.target.value)}>
            <option value="">All statuses</option>
            {Object.entries(statuses).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select>
          <button type="button" className="afd4-button afd4-outline" disabled={busy || history.loading}
            onClick={() => { setFeedback(undefined); refresh(); }}>Refresh adjustments</button>
        </div>
      </header>
      <RequestState {...history}>
        {value && <>
          {value.data.length === 0 && <p className="afd4-empty">No adjustments match this view.</p>}
          {value.data.map(entry => <AdjustmentRow key={entry._id} {...{ entry, busy, canAdjust, decide }}
            isCreator={user?.id === entry.createdBy} />)}
          {value.pagination && <Pager pagination={value.pagination} change={setPage} />}
        </>}
      </RequestState>
    </section>
  </section>;
}
