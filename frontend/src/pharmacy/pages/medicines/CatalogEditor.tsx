import { useState, type FormEvent } from 'react';
import {
  EMPTY_CATALOG_FORM, PRODUCT_CATEGORIES, isMedicine, validateCatalogForm,
  type CatalogForm, type CatalogErrors, type ProductCategory
} from './catalogLogic';
import { ApiError, errorMessage, useInventoryApi, type Medicine } from './inventoryApi';
import { packUnits, wholeUnits } from './stockUnits';

const forms = ['Tablet', 'Capsule', 'Inhaler', 'Syrup', 'Suspension', 'Injection', 'Cream',
  'Ointment', 'Drops', 'Powder', 'Solution', 'Spray', 'Other'];

function fields(item?: Medicine): CatalogForm {
  if (!item) return { ...EMPTY_CATALOG_FORM };
  return {
    genericName: item.genericName ?? '', productName: isMedicine(item.category) ? '' : item.medicineName,
    brandTradeName: item.brandTradeName ?? '', dosageForm: item.dosageForm ?? '',
    strength: item.strength ?? '', packSize: item.packSize, manufacturer: item.manufacturer, category: item.category
  };
}

function clean(input: CatalogForm): CatalogForm {
  const medicine = isMedicine(input.category);
  return {
    genericName: medicine ? input.genericName.trim() : '', productName: medicine ? '' : input.productName.trim(),
    brandTradeName: input.brandTradeName.trim(), dosageForm: medicine ? input.dosageForm.trim() : '',
    strength: medicine ? input.strength.trim() : '', packSize: input.packSize.trim(),
    manufacturer: input.manufacturer.trim(), category: input.category
  };
}

export function CatalogEditor({ item, cancel, saved }: {
  item?: Medicine; cancel: () => void; saved: (message: string) => void;
}) {
  const api = useInventoryApi();
  const [form, setForm] = useState(() => fields(item));
  const [errors, setErrors] = useState<CatalogErrors>({});
  const [problem, setProblem] = useState('');
  const [existingId, setExistingId] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState('units');
  const [level, setLevel] = useState(String(item?.pharmacySettings.minimumStockLevel ?? 0));
  const [packs, setPacks] = useState('');
  const [factor, setFactor] = useState('');
  const [loose, setLoose] = useState('0');
  const minimumStockLevel = mode === 'units' ? wholeUnits(level) : packUnits(packs, factor, loose);

  function change(key: keyof CatalogForm, value: string) {
    setForm(previous => ({ ...previous, [key]: value }));
    setErrors(previous => ({ ...previous, [key]: undefined }));
    setExistingId('');
    setProblem('');
  }

  async function save(optIn: boolean) {
    if (busy) return;
    const found = validateCatalogForm(form, []);
    setErrors(found);
    if (Object.keys(found).length || minimumStockLevel === null) return;
    const current = clean(form);
    const before = clean(fields(item));
    const payload: Record<string, string | number> = {};
    // Avoid sending unchanged master fields when updating a shared medicine's local threshold.
    for (const key of Object.keys(current) as (keyof CatalogForm)[]) {
      if (!item || current[key] !== before[key]) payload[key] = current[key];
    }
    if (!item || minimumStockLevel !== item.pharmacySettings.minimumStockLevel) payload.minimumStockLevel = minimumStockLevel;
    if (item && !Object.keys(payload).length) { cancel(); return; }
    setProblem('');
    setBusy(true);
    try {
      const path = optIn ? 'medicines/opt-in' : item ? 'medicines/' + item._id : 'medicines';
      await api(path, { method: item ? 'PATCH' : 'POST',
        body: JSON.stringify(optIn ? { medicineId: existingId, minimumStockLevel } : payload) });
      saved(item ? 'Product updated.' : 'Product added to this pharmacy.');
    } catch (err) {
      const duplicate = !item && err instanceof ApiError && err.medicineId;
      setExistingId(duplicate || '');
      setProblem(duplicate ? 'A matching product already exists in the shared catalog.' : errorMessage(err));
    } finally { setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void save(false); }
  function field(title: string, key: keyof CatalogForm, required = true) {
    return <label className="afd4-field"><span>{title}{required ? ' *' : ''}</span>
      <input value={form[key]} onChange={e => change(key, e.target.value)} maxLength={key === 'packSize' ? 120 : 180}
        aria-invalid={!!errors[key]} required={required} />
      {errors[key] && <small role="alert" className="afd4-error">{errors[key]}</small>}
    </label>;
  }
  return <section className="afd4-page m2-live">
    <button className="afd4-back" type="button" onClick={cancel} disabled={busy}>← Catalog</button>
    <header className="afd4-heading"><div><h1>{item ? 'Edit' : 'Add'} Medicine / Product</h1>
      <p>Stock quantities and prices come from confirmed receipts. Fields marked * are required.</p></div></header>
    <form onSubmit={submit} noValidate>
      <fieldset disabled={busy} className="afd4-card afd4-form-card">
        <div className="afd4-form-grid">
          {isMedicine(form.category) ? field('Generic name', 'genericName') : field('Product name', 'productName')}
          {field('Brand / Trade name', 'brandTradeName', false)}
          <label className="afd4-field"><span>Product category *</span>
            <select value={form.category} onChange={e => {
              change('category', e.target.value as ProductCategory); setErrors({});
            }}>
              {PRODUCT_CATEGORIES.map(name => <option key={name}>{name}</option>)}
            </select>
            {errors.category && <small className="afd4-error">{errors.category}</small>}
          </label>
          {field('Manufacturer', 'manufacturer')}
          {isMedicine(form.category) && <>
            <label className="afd4-field"><span>Dosage form *</span>
              <select value={form.dosageForm} onChange={e => change('dosageForm', e.target.value)}>
                <option value="">Select dosage form</option>
                {form.dosageForm && !forms.includes(form.dosageForm) && <option>{form.dosageForm}</option>}
                {forms.map(name => <option key={name}>{name}</option>)}
              </select>{errors.dosageForm && <small role="alert" className="afd4-error">{errors.dosageForm}</small>}
            </label>
            {field('Strength', 'strength')}
          </>}
          {field('Pack size', 'packSize')}
        </div>
        <div className="m2-threshold">
          <h2>Pharmacy reorder level</h2>
          <p>Use whole dispensing units. For packs, enter the confirmed count for this product.</p>
          <div className="afd4-form-grid">
            <label className="afd4-field"><span>Enter as</span>
              <select value={mode} onChange={e => setMode(e.target.value)}>
                <option value="units">Dispensing units</option><option value="packs">Packs and loose units</option>
              </select></label>
            {mode === 'units' ? <label className="afd4-field"><span>Minimum stock level *</span>
              <input inputMode="numeric" maxLength={16} value={level} onChange={e => setLevel(e.target.value)} />
            </label> : <>
              <label className="afd4-field"><span>Full packs *</span>
                <input inputMode="numeric" maxLength={16} value={packs} onChange={e => setPacks(e.target.value)} /></label>
              <label className="afd4-field"><span>Units per pack *</span>
                <input inputMode="numeric" maxLength={16} value={factor} onChange={e => setFactor(e.target.value)} /></label>
              <label className="afd4-field"><span>Loose units *</span>
                <input inputMode="numeric" maxLength={16} value={loose} onChange={e => setLoose(e.target.value)} /></label>
            </>}
          </div>
          {minimumStockLevel === null ? <p role="alert" className="afd4-error">{mode === 'units'
            ? 'Use zero or a positive whole number within the safe integer range.'
            : 'Enter whole numbers. Pack size must be positive and loose units must be less than one pack. Check the total.'}</p>
            : <output>Reorder level · {minimumStockLevel.toLocaleString('en-GB')} dispensing units</output>}
        </div>
        {problem && <div role="alert" className="m2-problem">{problem}
          {existingId && <button type="button" className="afd4-text-button" onClick={() => save(true)}>
            Add existing product to this pharmacy</button>}</div>}
      </fieldset>
      <div className="afd4-form-footer">
        <button className="afd4-button afd4-outline" type="button" onClick={cancel} disabled={busy}>Cancel</button>
        <button className="afd4-button afd4-primary" type="submit" disabled={busy || minimumStockLevel === null}>
          {busy ? 'Saving…' : item ? 'Save changes' : 'Save product'}</button>
      </div>
    </form>
  </section>;
}
