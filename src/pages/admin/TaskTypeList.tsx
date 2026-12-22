import { Pager } from '../../components/Pager';
import { useTablePage } from '../../components/useTablePage';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { listStaffSpecialties, type StaffSpecialtyRecord } from '../../api/accounts';
import { listTaskTypes, saveTaskType, type TaskType, type TaskTypeWrite } from '../../api/taskTypes';
import { Dialog } from '../../components/Dialog';
import { Badge, Button, Card, SearchBox } from '../../components/ui';
import s from '../IncidentTypes.module.css';
import { ConfigFreshnessNotice } from '../../realtime/ConfigFreshnessNotice';

type Editor = { id?: string; draft: TaskTypeWrite; toggle?: boolean };
const problem = (error: unknown) => error instanceof Error ? error.message : 'Could not update the task catalogue.';

export function TaskTypeList({ tabs }: { tabs: ReactNode }) {
  const [rows, setRows] = useState<TaskType[]>();
  const [specialties, setSpecialties] = useState<StaffSpecialtyRecord[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [editor, setEditor] = useState<Editor>();
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void Promise.all([listTaskTypes(signal), listStaffSpecialties(signal)]).then(([types, staff]) => {
      if (!signal.aborted) { setRows(types); setSpecialties(staff); }
    }).catch(reason => { if (!signal.aborted) setError(problem(reason)); });
    return () => controller.abort();
  }, [attempt]);

  const visible = rows?.filter(row => `${row.code} ${row.name}`.toLowerCase().includes(query.trim().toLowerCase()));
  const { items, pager } = useTablePage(visible ?? []);
  const names = new Map(specialties.map(item => [item.specialtyId, item.name]));
  const draft = editor?.draft;
  const action = draft?.status === 'ACTIVE' ? 'Activate' : 'Deactivate';
  function open(row?: TaskType, toggle = false) {
    setError('');
    const status = row?.status ?? 'ACTIVE';
    setEditor({ id: row?.taskTypeId, toggle, draft: {
      name: row?.name ?? '', description: row?.description ?? null, requiredSpecialtyId: row?.requiredSpecialtyId ?? null,
      status: toggle ? status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' : status,
    } });
  }
  function change(values: Partial<TaskTypeWrite>) {
    if (editor) setEditor({ ...editor, draft: { ...editor.draft, ...values } });
  }
  function close() { setEditor(undefined); setError(''); }
  async function save() {
    if (!editor || !draft?.name.trim() || busy) return;
    setBusy(true); setError('');
    try {
      const saved = await saveTaskType(editor.id, { ...draft, name: draft.name.trim(), description: draft.description?.trim() || null });
      setRows(current => current?.filter(row => row.taskTypeId !== saved.taskTypeId).concat(saved).sort((a, b) => a.name.localeCompare(b.name)));
      if (!editor.id) { setQuery(''); pager.onChange(1); }
      close();
    } catch (cause) { setError(problem(cause)); }
    finally { setBusy(false); }
  }

  return <Card className={s.list}>
    <ConfigFreshnessNotice scope="task-types" baseline={rows ? { rows, specialties } : undefined} busy={busy}
      read={async signal => { const [rows, specialties] = await Promise.all([listTaskTypes(signal), listStaffSpecialties(signal)]); return { rows, specialties }; }} />
    <div className={s.toolbar}>
      {tabs}
      <div className={s.actions}>
        <SearchBox value={query} onChange={value => { setQuery(value); pager.onChange(1); }} placeholder="Search code or name" width={190} />
        <Button disabled={!rows || busy} onClick={() => open()}>Add task type</Button>
      </div>
    </div>
    {!rows && (error ? <div role="alert" className={s.error}>{error} <Button variant="secondary" onClick={() => {
      setError(''); setAttempt(n => n + 1);
    }}>Retry</Button></div> : <p role="status">Loading task types…</p>)}
    {rows && <div className={s.tableWrap}>
      <table className={s.table} aria-label="Task types">
        <thead><tr><th>Type</th><th>Eligible specialty</th><th>SLA policy</th><th className={s.status}>Status</th><th>Action</th></tr></thead>
        <tbody>{items.map(row => {
          const active = row.status === 'ACTIVE';
          const label = active ? 'Deactivate' : 'Activate';
          return <tr key={row.taskTypeId}>
            <td><button className={s.name} type="button" onClick={() => open(row)}>{row.name}</button></td>
            <td>{row.requiredSpecialtyId === null ? 'Any specialty' : names.get(row.requiredSpecialtyId) ?? 'Unavailable'}</td>
            <td><Link className={s.policyLink} to={`/admin/sla-policies?scope=task&typeId=${encodeURIComponent(row.taskTypeId)}`}>Standalone task SLA</Link></td>
            <td className={s.status}><Badge tone={active ? 'success' : 'neutral'}>{active ? 'Active' : 'Inactive'}</Badge></td>
            <td className={s.action}><div className={s.rowActions}>
              <Button variant="secondary" aria-label={`Edit ${row.name}`} onClick={() => open(row)}>Edit</Button>
              <Button variant={active ? 'dangerGhost' : 'secondary'} aria-label={`${label} ${row.name}`} onClick={() => open(row, true)}>{label}</Button>
            </div></td>
          </tr>;
        })}</tbody>
      </table>
      {!visible?.length && <p className={s.muted}>No task types found.</p>}
    </div>}
    <Pager label="Task type" {...pager} />
    {editor && draft && <Dialog busy={busy} onClose={close} title={editor.toggle ? `${action} task type` : editor.id ? 'Edit task type' : 'Add task type'}>
      <form className={s.form} onSubmit={event => { event.preventDefault(); void save(); }}>
        {editor.toggle ? <p>{action} <strong>{draft.name}</strong>? Existing tasks will be kept.</p> : <>
          <label>Name<input required maxLength={200} disabled={busy} value={draft.name} onChange={e => change({ name: e.target.value })} /></label>
          <label>Description<textarea maxLength={1000} disabled={busy} value={draft.description ?? ''} onChange={e => change({ description: e.target.value })} /></label>
          <label>Specialty<select disabled={busy} value={draft.requiredSpecialtyId ?? ''} onChange={e => change({ requiredSpecialtyId: e.target.value || null })}>
            <option value="">Any specialty</option>
            {specialties.map(item => <option key={item.specialtyId} value={item.specialtyId}>{item.name}</option>)}
          </select></label>
          {!editor.id && <p className={s.help}>Configure an active SLA after creation to make this type available for manual tasks. Operators verify completion.</p>}
        </>}
        {error && <p role="alert" className={s.error}>{error}</p>}
        <div className={s.actions}>
          <Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button>
          <Button type="submit" disabled={busy || !draft.name.trim()}>{busy ? 'Saving…' : editor.toggle ? action : editor.id ? 'Save changes' : 'Create'}</Button>
        </div>
      </form>
    </Dialog>}
  </Card>;
}
