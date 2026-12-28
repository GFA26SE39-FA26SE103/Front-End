import { useEffect, useState, type ReactNode } from 'react';
import { listObstructionObjects, saveObstructionObject, type ObstructionObject, type ObstructionObjectWrite } from '../../api/obstructionObjects';
import { Dialog } from '../../components/Dialog';
import { Pager } from '../../components/Pager';
import { Badge, Button, Card, SearchBox } from '../../components/ui';
import { useTablePage } from '../../components/useTablePage';
import { ConfigFreshnessNotice } from '../../realtime/ConfigFreshnessNotice';
import s from '../IncidentTypes.module.css';

type Editor = { id?: string; draft: ObstructionObjectWrite; toggle?: boolean };
const problem = (error: unknown) => error instanceof Error ? error.message : 'Could not update the obstruction objects.';

export function ObstructionObjectList({ tabs }: { tabs: ReactNode }) {
  const [rows, setRows] = useState<ObstructionObject[]>();
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [editor, setEditor] = useState<Editor>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void listObstructionObjects(signal).then(data => { if (!signal.aborted) setRows(data); })
      .catch(reason => { if (!signal.aborted) setError(problem(reason)); });
    return () => controller.abort();
  }, [attempt]);

  const visible = rows?.filter(row => `${row.name} ${row.prompt}`.toLowerCase().includes(query.trim().toLowerCase()));
  const { items, pager } = useTablePage(visible ?? []);
  const draft = editor?.draft;
  const action = draft?.status === 'ACTIVE' ? 'Activate' : 'Deactivate';
  const incomplete = !draft?.name.trim() || !draft.prompt.trim();
  function open(row?: ObstructionObject, toggle = false) {
    setError('');
    const status = row?.status ?? 'ACTIVE';
    setEditor({ id: row?.obstructionObjectId, toggle, draft: {
      name: row?.name ?? '', prompt: row?.prompt ?? '',
      status: toggle ? status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' : status,
    } });
  }
  function change(values: Partial<ObstructionObjectWrite>) {
    if (editor) setEditor({ ...editor, draft: { ...editor.draft, ...values } });
  }
  function close() { setEditor(undefined); setError(''); }
  async function save() {
    if (!editor || !draft || incomplete || busy) return;
    setBusy(true); setError('');
    try {
      const saved = await saveObstructionObject(editor.id, { ...draft, name: draft.name.trim(), prompt: draft.prompt.trim() });
      setRows(current => current?.filter(row => row.obstructionObjectId !== saved.obstructionObjectId).concat(saved)
        .sort((a, b) => a.name.localeCompare(b.name)));
      if (!editor.id) { setQuery(''); pager.onChange(1); }
      close();
    } catch (cause) { setError(problem(cause)); }
    finally { setBusy(false); }
  }

  return <Card className={s.list}>
    <ConfigFreshnessNotice scope="obstruction-objects" baseline={rows} busy={busy} read={listObstructionObjects} />
    <div className={s.toolbar}>
      {tabs}
      <div className={s.actions}>
        <SearchBox value={query} onChange={value => { setQuery(value); pager.onChange(1); }} placeholder="Search name or prompt" width={190} />
        <Button disabled={!rows || busy} onClick={() => open()}>Add object</Button>
      </div>
    </div>
    {!rows && (error ? <div role="alert" className={s.error}>{error} <Button variant="secondary" onClick={() => {
      setError(''); setAttempt(n => n + 1);
    }}>Retry</Button></div> : <p role="status">Loading obstruction objects…</p>)}
    {rows && <div className={s.tableWrap}>
      <table className={s.table} aria-label="Obstruction objects">
        <thead><tr><th>Object</th><th>Detection prompt</th><th className={s.status}>Status</th><th>Action</th></tr></thead>
        <tbody>{items.map(row => {
          const active = row.status === 'ACTIVE';
          const label = active ? 'Deactivate' : 'Activate';
          return <tr key={row.obstructionObjectId}>
            <td><button className={s.name} type="button" onClick={() => open(row)}>{row.name}</button></td>
            <td>{row.prompt}</td>
            <td className={s.status}><Badge tone={active ? 'success' : 'neutral'}>{active ? 'Active' : 'Inactive'}</Badge></td>
            <td className={s.action}><div className={s.rowActions}>
              <Button variant="secondary" aria-label={`Edit ${row.name}`} onClick={() => open(row)}>Edit</Button>
              <Button variant={active ? 'dangerGhost' : 'secondary'} aria-label={`${label} ${row.name}`} onClick={() => open(row, true)}>{label}</Button>
            </div></td>
          </tr>;
        })}</tbody>
      </table>
      {!visible?.length && <p className={s.muted}>No obstruction objects found.</p>}
    </div>}
    <Pager label="Obstruction object" {...pager} />
    {editor && draft && <Dialog busy={busy} onClose={close} title={editor.toggle ? `${action} obstruction object` : editor.id ? 'Edit obstruction object' : 'Add obstruction object'}>
      <form className={s.form} onSubmit={event => { event.preventDefault(); void save(); }}>
        {editor.toggle ? <p>{action} <strong>{draft.name}</strong>?</p> : <>
          <label>Name<input required maxLength={100} disabled={busy} value={draft.name} onChange={e => change({ name: e.target.value })} /></label>
          <label>Detection prompt (English)<input required maxLength={40} disabled={busy} value={draft.prompt} onChange={e => change({ prompt: e.target.value })} /></label>
        </>}
        {error && <p role="alert" className={s.error}>{error}</p>}
        <div className={s.actions}>
          <Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button>
          <Button type="submit" disabled={busy || incomplete}>{busy ? 'Saving…' : editor.toggle ? action : editor.id ? 'Save changes' : 'Create'}</Button>
        </div>
      </form>
    </Dialog>}
  </Card>;
}
