import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createFloor, deleteFloor, updateFloorDetails, type FloorRecord } from '../api/floors';
import { ApiError } from '../api/client';
import { Dialog } from './Dialog';
import { Button } from './ui';
import s from './FloorEditor.module.css';

export function FloorEditor({ storeId, floor, suggestedNumber, onClose, onSaved, onDeleted }: {
  storeId: string; floor?: FloorRecord; suggestedNumber: number; onClose: () => void;
  onSaved: (saved: FloorRecord) => void; onDeleted: (deleted: FloorRecord) => void;
}) {
  const [name, setName] = useState(floor?.name ?? '');
  const [number, setNumber] = useState(String(floor?.floorNumber ?? suggestedNumber));
  const [pending, setPending] = useState<'save' | 'delete' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const busy = pending !== null;
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const floorNumber = Number(number.trim());
    if (!/^-?\d+$/.test(number.trim()) || !Number.isSafeInteger(floorNumber) || floorNumber < -2147483648 || floorNumber > 2147483647) {
      setError('Enter a whole floor number.'); return;
    }
    if (!name.trim()) { setError('Floor name is required.'); return; }
    if (name.trim().length > 100) { setError('Floor name must be at most 100 characters.'); return; }
    setPending('save'); setError('');
    const request = { floorNumber, name: name.trim() };
    const abort = new AbortController(); controller.current = abort;
    try {
      const saved = floor ? await updateFloorDetails(floor.floorId, request, abort.signal) : await createFloor(storeId, request, abort.signal);
      if (!abort.signal.aborted) onSaved(saved);
    } catch (e) {
      if (!abort.signal.aborted) setError(e instanceof ApiError && e.code === 'DUPLICATE' ? 'This floor number already exists. Choose a different number.' : e instanceof Error ? e.message : 'Could not save the floor.');
    } finally { if (!abort.signal.aborted) setPending(null); }
  }
  async function remove() {
    if (!floor || busy) return;
    setPending('delete');
    setError('');
    const abort = new AbortController();
    controller.current = abort;
    try {
      await deleteFloor(floor.floorId, abort.signal);
      if (!abort.signal.aborted) onDeleted(floor);
    } catch (e) {
      if (!abort.signal.aborted) setError(e instanceof Error ? e.message : 'Could not delete the floor.');
    } finally { if (!abort.signal.aborted) setPending(null); }
  }
  if (floor && confirmDelete) return <Dialog title="Delete floor?" busy={busy} onClose={() => setConfirmDelete(false)}>
    <p>Delete <strong>{floor.name}</strong>? This cannot be undone.</p>
    {error && <p role="alert" className={s.error}>{error}</p>}
    <div className={s.actions}>
      <Button variant="secondary" data-autofocus disabled={busy} onClick={() => setConfirmDelete(false)}>Cancel</Button>
      <Button variant="dangerGhost" disabled={busy} onClick={() => void remove()}>{busy ? 'Deleting…' : 'Delete floor'}</Button>
    </div>
  </Dialog>;
  return <Dialog title={floor ? 'Edit floor' : 'Create floor'} busy={busy} onClose={onClose}>
    <form className={s.form} noValidate onSubmit={event => void save(event)}>
      <fieldset disabled={busy}>
        <label>Floor name<input aria-label="Floor name" maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label>
        <label>Floor number<input aria-label="Floor number" type="number" step="1" value={number} onChange={e => setNumber(e.target.value)} /></label>
      </fieldset>
      {error && <p className={s.error} role="alert">{error}</p>}
      <div className={s.actions}>
        {floor && <Button className={s.delete} variant="dangerGhost" disabled={busy} onClick={() => { setError(''); setConfirmDelete(true); }}>
          {pending === 'delete' ? 'Deleting…' : 'Delete floor'}
        </Button>}
        <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={busy}>{pending === 'save' ? 'Saving…' : floor ? 'Save floor' : 'Create floor'}</Button>
      </div>
    </form>
  </Dialog>;
}
