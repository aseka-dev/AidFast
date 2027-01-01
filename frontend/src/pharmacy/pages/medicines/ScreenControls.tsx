import type { ReactNode } from 'react';

export function Pager({ pagination, change }: {
  pagination: { page: number; limit: number; total: number };
  change: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(pagination.total / pagination.limit));
  return <nav className="m2-pager" aria-label="Pagination">
    <button type="button" className="afd4-button afd4-outline"
      disabled={pagination.page <= 1} onClick={() => change(pagination.page - 1)}>Previous</button>
    <span>Page {pagination.page} of {pages}</span>
    <button type="button" className="afd4-button afd4-outline"
      disabled={pagination.page >= pages} onClick={() => change(pagination.page + 1)}>Next</button>
  </nav>;
}

export function RequestState({ loading, error, children }: {
  loading?: boolean; error?: string; children: ReactNode;
}) {
  if (loading) return <p role="status" className="afd4-empty">Loading...</p>;
  if (error) return <p role="alert" className="m2-problem">{error}</p>;
  return <>{children}</>;
}
