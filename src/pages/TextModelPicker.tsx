import { useId, useState } from 'react';
import s from './NotificationCenter.module.css';

type Props = { models: string[]; value: string; disabled: boolean; onChange: (model: string) => void };

export function TextModelPicker({ models, value, disabled, onChange }: Props) {
  const list = useId();
  const [query, setQuery] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const open = query !== null && !disabled;
  const matches = models.filter(m => m.toLowerCase().includes(query?.trim().toLowerCase() ?? ''));
  const active = Math.min(index, matches.length - 1);
  function choose(id: string) {
    onChange(id);
    setQuery(null);
  }
  return <div className={s.modelPicker}>
    <label htmlFor={list + '-input'}>Model</label>
    <input id={list + '-input'} role="combobox" autoComplete="off" aria-autocomplete="list" aria-expanded={open}
      aria-controls={open ? list : undefined} disabled={disabled}
      aria-activedescendant={open && active >= 0 ? list + '-' + active : undefined}
      placeholder={open ? 'Search text models' : 'Choose model'} value={query ?? value}
      onClick={() => { if (!open) { setQuery(''); setIndex(0); } }}
      onBlur={() => setQuery(null)}
      onChange={e => { setQuery(e.target.value); setIndex(0); }}
      onKeyDown={e => {
        if (e.key === 'Escape') { setQuery(null); return; }
        if (e.key === 'Enter' && open && matches[active]) { e.preventDefault(); choose(matches[active]); return; }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        if (!open) { setQuery(''); setIndex(0); return; }
        const next = Math.max(0, Math.min(matches.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
        setIndex(next);
        document.getElementById(list + '-' + next)?.scrollIntoView?.({ block: 'nearest' });
      }} />
    {open && <div className={s.modelList} id={list} role="listbox" aria-label="Text models">
      {matches.map((m, i) => <div role="option" key={m} id={list + '-' + i} aria-selected={i === active}
        onMouseDown={e => e.preventDefault()} onClick={() => choose(m)}>{m}</div>)}
      {!matches.length && <div>No matching models</div>}
    </div>}
  </div>;
}
