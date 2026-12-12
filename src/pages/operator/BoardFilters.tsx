import type { ReactNode } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { Button, Card } from '../../components/ui';
import s from './OperationalEvents.module.css';

type Row = { title: string; zoneId: string; zoneName: string; createdAt: string };
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' });
const size = 20;
export const MAX_TO_DATE = '2030-12-31';

export function useBoard<T extends Row>(rows: T[] | undefined, title: string, dates = false) {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const zone = params.get('zone') || '';
  const search = params.get('search') || '';
  const from = dates ? params.get('from') || '' : '';
  const to = dates ? params.get('to') || '' : '';
  const zones = new Map((rows ?? []).map(row => [row.zoneId, row.zoneName]));
  const matches = (rows ?? []).filter(row => {
    const date = from || to ? day.format(new Date(row.createdAt)) : '';
    return (!zone || row.zoneId === zone) && (!from || date >= from) && (!to || date <= to)
      && [row.title, row.zoneName].some(value => value.toLowerCase().includes(search.toLowerCase()));
  });
  const pages = Math.max(1, Math.ceil(matches.length / size));
  const page = Math.min(pages, Math.max(1, parseInt(params.get('page') || '', 10) || 1));
  function change(values: Record<string, string>) {
    const next = new URLSearchParams(params);
    next.delete('page');
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value); else next.delete(key);
    }
    setParams(next);
  }
  function filters(fields: ReactNode) {
    return <Card><form key={location.key} className={s.filters} aria-label={title + ' filters'} onSubmit={event => {
      event.preventDefault();
      const filters: Record<string, string> = {};
      new FormData(event.currentTarget).forEach((value, key) => { filters[key] = String(value).trim(); });
      change(filters);
    }}>
      {fields}
      <label className={s.zoneFilter}>Zone<select key={String(zones.has(zone))} name="zone" defaultValue={zone}>
        <option value="">All zones</option>
        {zone && !zones.has(zone) && <option value={zone}>Selected zone</option>}
        {[...zones].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <label>Search<input type="search" name="search" defaultValue={search} maxLength={200} placeholder="Title or zone" /></label>
      {dates && <><label>From<input type="date" name="from" defaultValue={from} onChange={event => {
        const end = event.currentTarget.form?.elements.namedItem('to') as HTMLInputElement;
        end.min = event.currentTarget.value;
      }} /></label><label>To<input type="date" name="to" defaultValue={to} min={from} max={MAX_TO_DATE} /></label></>}
      <Button type="submit">Apply filters</Button>
      <Button variant="secondary" onClick={event => { event.currentTarget.form?.reset(); setParams({}); }}>Clear filters</Button>
    </form></Card>;
  }
  const pager = <div className={s.pagination}><span className={s.note}>Page {page} of {pages}</span><div>
    <Button variant="secondary" disabled={page <= 1} onClick={() => change({ page: String(page - 1) })}>Previous</Button>
    <Button variant="secondary" disabled={page >= pages} onClick={() => change({ page: String(page + 1) })}>Next</Button>
  </div></div>;
  return { filters, pager, count: matches.length, items: matches.slice((page - 1) * size, page * size) };
}
