import { useState } from 'react';
import { PlusIcon } from '../../shared/components/Icons';
import { useAuth } from '../../shared/context/useAuth';
import { PRODUCT_CATEGORIES } from './medicines/catalogLogic';
import { errorMessage, listPath, useInventoryApi, useLive, type Filters, type Medicine, type Page } from './medicines/inventoryApi';
import { ExportList, Filter, Pager, QueryBar, RequestState } from './medicines/ScreenControls';
import { unitName } from './medicines/stockFormat';
import { CatalogEditor } from './medicines/CatalogEditor';
import { BatchRegister } from './medicines/BatchRegister';
import { BatchDetails } from './medicines/BatchDetails';

const categoryOptions = Object.fromEntries(PRODUCT_CATEGORIES.map(c => [c, c]));
type View = { kind: 'list' } | { kind: 'details'; id: string } | { kind: 'editor'; product?: Medicine };

function ProductDetails({ id, back, edit, archived }: {
  id: string; back: () => void; edit: (item: Medicine) => void; archived: () => void;
}) {
  const api = useInventoryApi();
  const { hasPermission } = useAuth();
  const canEdit = hasPermission('catalog:update');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [page, setPage] = useState(1);
  const [batchId, setBatchId] = useState('');
  const { value, ...state } = useLive<{ data: Medicine }>('medicines/' + encodeURIComponent(id));
  const item = value?.data;
  async function archive() {
    if (!canEdit || busy) return;
    setBusy(true);
    try {
      await api('medicines/' + encodeURIComponent(id), { method: 'DELETE' });
      archived();
    } catch (err) {
      setProblem(errorMessage(err)); setBusy(false);
    }
  }
  if (batchId) return <BatchDetails id={batchId} back={() => setBatchId('')} backLabel="Product details" />;
  return <section className="afd4-page m2-live">
    <button type="button" onClick={back} className="afd4-back" disabled={busy}>← Catalog</button>
    <RequestState {...state}>
      {item && <>
        <header className="afd4-heading"><div><h1>{item.medicineName}</h1><p>{item.medicineCode}</p></div>
          {canEdit && <div className="m2-actions">
            <button className="afd4-text-button m2-red" type="button" disabled={busy}
              onClick={() => setConfirm(true)}>Archive</button>
            <button type="button" className="afd4-button afd4-outline" disabled={busy}
              onClick={() => edit(item)}>Edit product</button>
          </div>}
        </header>
        {confirm && <section className="m2-problem" aria-label="Confirm archive">
          <strong>Archive {item.medicineName}?</strong>
          <p>This removes the product from this pharmacy’s active catalog and public listing. Stock and receipt history stay intact.</p>
          <div className="m2-actions">
            <button type="button" className="afd4-button afd4-outline" disabled={busy}
              onClick={() => { setConfirm(false); setProblem(''); }}>Cancel</button>
            <button type="button" className="afd4-button m2-archive" disabled={busy} onClick={archive}>
              {busy ? 'Archiving…' : 'Confirm archive'}</button>
          </div>
          {problem && <p role="alert">{problem}</p>}
        </section>}
        <section className="afd4-card afd4-detail-card">
          <h2>Product details</h2>
          <div className="afd4-detail-grid">
            <div><small>Brand / Trade name</small><strong>{item.brandTradeName || '—'}</strong></div>
            <div><small>Pack size</small><strong>{item.packSize}</strong></div>
            <div><small>Manufacturer</small><strong>{item.manufacturer}</strong></div>
            <div><small>Category</small><strong>{item.category}</strong></div>
            <div><small>Reorder level</small><strong>{item.pharmacySettings.minimumStockLevel} dispensing {unitName('unit', item.pharmacySettings.minimumStockLevel)}</strong></div>
            <div><small>Public listing preference</small><strong>{item.pharmacySettings.isPubliclyVisible ? 'Enabled' : 'Off'}</strong></div>
          </div>
        </section>
        {hasPermission('inventory:read') && <BatchRegister filters={{ medicineId: id }}
          page={page} setPage={setPage} onView={setBatchId} />}
      </>}
    </RequestState>
  </section>;
}

function CatalogList({ open, filters, update, page, setPage }: {
  open: (view: View) => void; filters: Filters; update: (filters: Filters) => void;
  page: number; setPage: (page: number) => void;
}) {
  const path = listPath('medicines', filters, page);
  const { value, ...state } = useLive<Page<Medicine>>(path, 200);
  const { hasPermission } = useAuth();
  return <>
    <QueryBar label="Search catalog" placeholder="Search by medicine, product or brand" filters={filters} update={update}>
      <Filter label="Category" value={filters.category} options={categoryOptions}
        change={category => update({ ...filters, category })} />
      <Filter label="Manufacturer" value={filters.manufacturer}
        change={manufacturer => update({ ...filters, manufacturer })} />
    </QueryBar>
    <section className="afd4-card afd4-list-card">
      <header className="afd4-list-header">
        <div><h2>Pharmacy catalog{value && <span className="m2-count">{value.pagination.total}</span>}</h2>
          <p>Active medicines and products at this pharmacy</p></div>
        <div className="m2-actions">
          <button className="afd4-text-button" type="button" disabled={state.loading} onClick={state.refresh}>Refresh</button>
          {!!value?.data.length && <ExportList<Medicine> key={path} resource="medicines" filters={filters}
            header={['Medicine name', 'Brand / Trade name', 'Pack size', 'Manufacturer', 'Category']}
            row={m => [m.medicineName, m.brandTradeName ?? '', m.packSize, m.manufacturer, m.category]} />}
        </div>
      </header>
      <RequestState {...state}>
        {value && <>
          {value.data.length ? <div className="afd4-scroll-table"><table className="afd4-table m2-catalog">
            <thead><tr><th>Medicine / Product</th><th>Brand / Trade name</th><th>Pack size</th>
              <th>Manufacturer</th><th>Actions</th></tr></thead>
            <tbody>{value.data.map(m => <tr key={m._id}>
              <td><button type="button" className="afd4-link" onClick={() => open({ kind: 'details', id: m._id })}>
                {m.medicineName}</button><small>{m.medicineCode}</small></td>
              <td data-label="Brand">{m.brandTradeName || '—'}</td>
              <td data-label="Pack size">{m.packSize}</td><td data-label="Manufacturer">{m.manufacturer}</td>
              <td><div className="m2-actions">
                <button className="afd4-link" type="button" onClick={() => open({ kind: 'details', id: m._id })}>View</button>
                {hasPermission('catalog:update') && <button type="button" className="afd4-link"
                  onClick={() => open({ kind: 'editor', product: m })}>Edit</button>}
              </div></td>
            </tr>)}</tbody>
          </table></div> : <p role="status" className="afd4-empty">{Object.values(filters).some(v => v.trim())
            ? 'No matches. Clear the filters or change the search.' : 'No active products at this pharmacy yet.'}</p>}
          {(value.pagination.total > 0 || page > 1) && <Pager pagination={value.pagination} change={setPage} />}
        </>}
      </RequestState>
    </section>
  </>;
}

function Catalog() {
  const { hasPermission } = useAuth();
  const [view, setView] = useState<View>({ kind: 'list' });
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<Filters>({});
  const [message, setMessage] = useState('');
  function back() { setView({ kind: 'list' }); }
  function open(next: View) { setMessage(''); setView(next); }
  function update(next: Filters) { setMessage(''); setFilters(next); setPage(1); }
  function saved(text: string) { update({}); setMessage(text); back(); }
  if (view.kind === 'editor') return <CatalogEditor item={view.product} cancel={back} saved={saved} />;
  if (view.kind === 'details') return <ProductDetails id={view.id} back={back}
    edit={product => open({ kind: 'editor', product })} archived={() => saved('Product archived for this pharmacy.')} />;
  return <section className="afd4-page m2-live">
    <header className="afd4-heading"><div><h1>Medicine &amp; Product Catalog</h1>
      <p>Find a product, check its details or view linked batches.</p></div>
      {hasPermission('catalog:create') && <button type="button" className="afd4-button afd4-primary"
        onClick={() => open({ kind: 'editor' })}><PlusIcon className="h-4 w-4" />Add Medicine / Product</button>}
    </header>
    {message && <p className="afd4-success" role="status">{message}</p>}
    <CatalogList open={open} filters={filters} update={update} page={page} setPage={setPage} />
  </section>;
}

export default function MedicinesPage() {
  const { currentPharmacy, token } = useAuth();
  if (!currentPharmacy || !token) return <p className="p-6">Select a pharmacy to view the catalog.</p>;
  return <Catalog key={currentPharmacy.pharmacyId} />;
}
