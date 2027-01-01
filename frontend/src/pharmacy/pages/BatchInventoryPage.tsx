import { useState } from 'react';
import { useAuth } from '../../shared/context/useAuth';
import { PRODUCT_CATEGORIES } from './medicines/catalogLogic';
import { type Filters } from './medicines/inventoryApi';
import { QueryBar, Filter } from './medicines/ScreenControls';
import { BatchRegister } from './medicines/BatchRegister';
import { BatchDetails } from './medicines/BatchDetails';

const selections = [
  ['category', 'Category', Object.fromEntries(PRODUCT_CATEGORIES.map(c => [c, c]))],
  ['stock', 'Stock status', { IN_STOCK: 'In stock', LOW_STOCK: 'Low stock', OUT_OF_STOCK: 'Out of stock' }],
  ['batchStatus', 'Batch status', { ACTIVE: 'Active', BLOCKED: 'Blocked', QUARANTINED: 'Quarantined',
    EXPIRED: 'Expired', DEPLETED: 'Depleted' }],
  ['safetyStatus', 'Safety status', { CLEAR: 'Clear', UNDER_REVIEW: 'Under review', MATCHED: 'Matched', RESOLVED: 'Resolved' }],
  ['expiry', 'Expiry window', { EXPIRED: 'Expired', CRITICAL: 'Within 6 months', WARNING: 'Over 6 to 9 months',
    ALERT: 'Over 9 to 12 months', LATER: 'Over 12 months' }]
] as const;

function Inventory() {
  const [filters, setFilters] = useState<Filters>({});
  const [page, setPage] = useState(1);
  const [batchId, setBatchId] = useState('');
  function update(next: Filters) { setFilters(next); setPage(1); }
  if (batchId) return <BatchDetails id={batchId} back={() => setBatchId('')} backLabel="Inventory" />;
  return <section className="afd4-page m2-live">
    <header className="afd4-heading"><div>
      <h1>Batch &amp; Inventory Management</h1>
      <p>Track available stock from confirmed goods receipts at this pharmacy.</p>
    </div></header>
    <QueryBar label="Search inventory" placeholder="Medicine, brand or batch number"
      filters={filters} update={update}>
      <Filter label="Distributor" value={filters.distributor} change={distributor => update({ ...filters, distributor })} />
      {selections.map(([field, label, options]) =>
        <Filter key={field} label={label} options={options} value={filters[field]}
          change={value => update({ ...filters, [field]: value })} />)}
    </QueryBar>
    <BatchRegister filters={filters} page={page} setPage={setPage} onView={setBatchId} />
  </section>;
}

export default function BatchInventoryPage() {
  const { currentPharmacy, token } = useAuth();
  if (!currentPharmacy || !token) return <p className="p-6">Select a pharmacy to view inventory.</p>;
  return <Inventory key={currentPharmacy.pharmacyId} />;
}
