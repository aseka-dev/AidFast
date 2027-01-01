import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../shared/context/useAuth';
import BatchInventoryPage from './BatchInventoryPage';
import InventoryPage from './InventoryPage';

export default function InventoryWorkspace() {
  const [params, setParams] = useSearchParams();
  const { currentPharmacy } = useAuth();
  const view = params.get('view') === 'adjustments' ? 'adjustments' : 'batches';
  const batchId = params.get('batchId') ?? '';
  const scoped = currentPharmacy?.pharmacyId === params.get('pharmacyId') && /^[a-f\d]{24}$/i.test(batchId);
  return <>
    <div role="group" aria-label="Inventory view" className="mx-6 mt-5 flex flex-wrap gap-2">
      {(['batches', 'adjustments'] as const).map(key => (
        <button type="button" key={key} aria-pressed={view === key}
          onClick={() => setParams(key === 'batches' ? {} : { view: key })}
          className={`rounded-lg border px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-emerald-800 ${
            view === key ? 'border-emerald-800 bg-emerald-800 text-white' : 'border-emerald-200 bg-white text-emerald-900'
          }`}>
          {key === 'batches' ? 'Batch inventory' : 'Stock adjustments'}
        </button>
      ))}
    </div>
    {view === 'batches' ? <BatchInventoryPage /> : <InventoryPage batchId={scoped ? batchId : ''} />}
  </>;
}
