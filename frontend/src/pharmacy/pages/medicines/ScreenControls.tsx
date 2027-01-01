import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SearchIcon } from '../../../shared/components/Icons';
import { errorMessage, listPath, useInventoryApi, type Filters, type Page, type Pagination } from './inventoryApi';
import './MedicineCatalog.css';
import './LiveStock.css';

export function QueryBar({ label, placeholder, filters, update, children }: {
  label: string; placeholder: string; filters: Filters;
  update: (filters: Filters) => void; children: ReactNode;
}) {
  const count = Object.entries(filters).filter(([name, value]) => name !== 'q' && value.trim()).length;
  const [open, setOpen] = useState(count > 0);
  return <section className="afd4-card afd4-search-card">
    <div className="afd4-search-row">
      <label className="m2-search">
        <SearchIcon className="w-4 h-4" />
        <input type="search" aria-label={label} maxLength={120} placeholder={placeholder}
          value={filters.q ?? ''} onChange={e => update({ ...filters, q: e.target.value })} />
      </label>
      <button type="button" className="afd4-button afd4-outline" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M2 5h5m4 0h7M2 15h9m4 0h3"/><circle cx="9" cy="5" r="2"/><circle cx="13" cy="15" r="2"/>
        </svg>
        Filters{count ? ' (' + count + ')' : ''}
      </button>
      <button type="button" className="afd4-text-button" onClick={() => { update({}); setOpen(false); }}>Clear filters</button>
    </div>
    {open && <div className="afd4-filters">{children}</div>}
  </section>;
}

export function Filter({ label, value, options, change }: {
  label: string; value?: string; options?: Record<string, string>; change: (value: string) => void;
}) {
  return <label className="afd4-field"><span>{label}</span>
    {options ? <select value={value ?? ''} onChange={e => change(e.target.value)}>
      <option value="">All</option>
      {Object.entries(options).map(([key, text]) => <option value={key} key={key}>{text}</option>)}
    </select> : <input maxLength={120} value={value ?? ''} onChange={e => change(e.target.value)} />}
  </label>;
}

export function Pager({ pagination: { page, limit, total }, change }: {
  pagination: Pagination; change: (page: number) => void;
}) {
  const last = Math.max(1, Math.ceil(total / limit));
  const shown = (page - 1) * limit;
  return <footer className="afd4-list-footer">
    <span>{total && shown < total ? (shown + 1) + '–' + Math.min(total, page * limit) + ' of ' + total : 'No results on this page'}</span>
    <nav className="afd4-pages" aria-label="Results">
      <button type="button" disabled={page === 1} onClick={() => change(1)} aria-label="First page">«</button>
      <button type="button" disabled={page === 1} onClick={() => change(page - 1)} aria-label="Previous page">‹</button>
      <span>Page {page} of {last}</span>
      <button type="button" disabled={page >= last} onClick={() => change(page + 1)} aria-label="Next page">›</button>
    </nav>
  </footer>;
}

export function RequestState({ loading, error, refresh, children }: {
  loading?: boolean; error?: string; refresh?: () => void; children: ReactNode;
}) {
  if (loading) return <p className="afd4-empty" role="status">Loading records…</p>;
  if (error) return <div role="alert" className="m2-problem">{error}
    {refresh && <button type="button" className="afd4-text-button" onClick={refresh}>Retry</button>}</div>;
  return children;
}

function csvLine(values: string[]) {
  return values.map(value => {
    const text = /^\s*[=+@\-\t\r\n]/.test(value) ? "'" + value : value;
    return '"' + text.replaceAll('"', '""') + '"';
  }).join(',');
}

// Use the same filters as the table and stop if the view or pharmacy changes.
export function ExportList<T>({ resource, filters, header, row }: {
  resource: 'medicines' | 'batches'; filters: Filters; header: string[]; row: (item: T) => string[];
}) {
  const api = useInventoryApi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, [api]);
  async function download() {
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const lines = [csvLine(header)];
      for (let page = 1; ; page++) {
        const result = await api<Page<T>>(listPath(resource, filters, page, 50), { signal: controller.signal });
        for (const item of result.data) lines.push(csvLine(row(item)));
        if (!result.data.length || page * result.pagination.limit >= result.pagination.total) break;
      }
      if (controller.signal.aborted) return;
      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'aidfast-' + resource + '.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      if (!controller.signal.aborted) setError(errorMessage(err));
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }
  return <div><button type="button" className="afd4-text-button" onClick={download} disabled={busy}>
    {busy ? 'Exporting…' : 'Export list'}
  </button>{error && <p role="alert" className="afd4-error">{error}</p>}</div>;
}
