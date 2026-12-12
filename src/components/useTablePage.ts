import { useState } from 'react';
import { pageCount } from './paging';

export function useTablePage<T>(rows: T[], pageSize = 10) {
  const [selected, onChange] = useState(1);
  const page = Math.min(selected, pageCount(rows.length, pageSize));
  return {
    items: rows.slice((page - 1) * pageSize, page * pageSize),
    pager: { page, pageSize, total: rows.length, onChange, showRange: false },
  };
}
