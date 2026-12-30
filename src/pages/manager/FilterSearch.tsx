import { useEffect, useState } from 'react';

/** Search box that applies itself shortly after typing stops. */
export function FilterSearch({ value, placeholder, onChange }: { value: string; placeholder: string; onChange: (value: string) => void }) {
  const [draft, setDraft] = useState(value), [applied, setApplied] = useState(value);
  if (applied !== value) {
    setApplied(value);
    if (draft.trim() !== value) setDraft(value);
  }
  useEffect(() => {
    if (draft.trim() === value) return;
    const timer = setTimeout(() => onChange(draft.trim()), 300);
    return () => clearTimeout(timer);
  }, [draft, value, onChange]);
  return <input type="search" maxLength={200} placeholder={placeholder} value={draft} onChange={event => setDraft(event.target.value)} />;
}
