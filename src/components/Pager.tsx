import { pageCount } from './paging';
import { Button } from './ui';
import s from './Pager.module.css';

/** Client-side paging bar for lists that are already loaded. */
export function Pager({ page, pageSize, total, label, onChange, showRange = true }: {
  page: number; pageSize: number; total: number; label: string; showRange?: boolean; onChange: (page: number) => void;
}) {
  if (total === 0) return null;
  const pages = pageCount(total, pageSize);
  return <nav className={s.pager} aria-label={`${label} pages`}>
    <span>Page {page} of {pages}</span>
    {showRange && <span>{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}</span>}
    <Button variant="secondary" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</Button>
    <Button variant="secondary" disabled={page >= pages} onClick={() => onChange(page + 1)}>Next</Button>
  </nav>;
}
